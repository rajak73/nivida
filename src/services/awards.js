// Post-award tracker: GeM contracts after a seller wins, from delivery to CRAC, bill and buyer payment.
// Status is derived from the dates (awarded → delivered → crac → invoiced → paid), plus an explicit "closed".
// Payment-delay help is a GeM incident / CPGRAMS grievance draft that the seller files from their own login (N10).
import { config } from '../config.js';
import { tx } from '../db.js';
import { clock, nowIso, istDateInput, fmtDate } from '../lib/dates.js';
import { toPaise, paiseToInput } from '../lib/money.js';
import { paymentDays } from '../extract/requirements.js';
import { invalid, notFound } from './errors.js';
import { audit } from './audit.js';
import { upsertDeadline } from './deadlines.js';
import { getClient, guardFreeText } from './clients.js';
import { currentDoc } from './bids.js';
import { assertCanWrite } from './plans.js';

export const AWARD_STATUS = {
  awarded: 'Awarded',
  delivered: 'Delivered',
  crac: 'CRAC received',
  invoiced: 'Invoiced',
  paid: 'Paid',
  closed: 'Closed',
};
export const FLOW = ['awarded', 'delivered', 'crac', 'invoiced', 'paid', 'closed'];

export const FILTERS = {
  all: 'All',
  delivery: 'Awaiting delivery',
  crac: 'Awaiting CRAC',
  payment: 'Awaiting payment',
  overdue: 'Payment overdue',
  paid: 'Paid',
};

const FILTER_SQL = {
  all: '1 = 1',
  delivery: "a.status != 'closed' AND a.delivered_on IS NULL",
  crac: "a.status != 'closed' AND a.delivered_on IS NOT NULL AND a.crac_date IS NULL",
  payment: "a.status != 'closed' AND a.crac_date IS NOT NULL AND a.paid_on IS NULL",
  overdue: "a.status != 'closed' AND a.paid_on IS NULL AND a.payment_due IS NOT NULL AND a.payment_due < :today",
  paid: 'a.paid_on IS NOT NULL',
};

/** Every field the contract form can send (partial forms send a subset). */
export const FORM_KEYS = [
  'contract_no',
  'contract_date',
  'buyer',
  'buyer_contact',
  'value',
  'delivery_due',
  'delivered_on',
  'crac_date',
  'invoice_no',
  'invoice_date',
  'invoice_amount',
  'payment_days',
  'paid_on',
  'paid_amount',
  'epbg_due',
  'notes',
];

const DATE_LABEL = {
  contract_date: 'Contract date',
  delivery_due: 'Delivery due date',
  delivered_on: 'Delivery date',
  crac_date: 'CRAC date',
  invoice_date: 'Invoice date',
  paid_on: 'Payment date',
  epbg_due: 'ePBG due date',
};
// Facts that have already happened cannot be in the future.
const PAST_ONLY = new Set(['contract_date', 'delivered_on', 'crac_date', 'invoice_date', 'paid_on']);

// ---------- calendar-date helpers ("YYYY-MM-DD", IST calendar) ----------

export const todayIst = () => istDateInput(clock.now());

export function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2000-01-01' && s <= '2100-12-31';
}

export const addDaysToDate = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Whole days from date a to date b (b − a). */
export const daysFrom = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** A calendar date as a deadline timestamp: the end of that IST day. */
const endOfDay = (d) => (d ? `${d}T18:29:59.000Z` : null);

// ---------- status and ageing ----------

export function deriveStatus(a) {
  if (a.paid_on) return 'paid';
  if (a.crac_date && a.invoice_no) return 'invoiced';
  if (a.crac_date) return 'crac';
  if (a.delivered_on) return 'delivered';
  return 'awarded';
}

/** The amount the buyer owes: the bill amount, else the contract value. */
export const amountDue = (a) => a.invoice_paise ?? a.value_paise ?? null;

/** Where a contract stands today: overdue days, delivery lateness, CRAC wait, short payment. */
export function ageing(a, today = todayIst()) {
  const open = a.status !== 'closed';
  const due = amountDue(a);
  const out = { open, due, outstanding: null, paymentOverdueDays: 0, deliveryLateDays: 0, cracWaitDays: 0, daysToPayment: null, paidLateDays: 0, shortPaid: 0 };
  if (open && a.crac_date && !a.paid_on) out.outstanding = due;
  if (open && !a.paid_on && a.payment_due) {
    if (a.payment_due < today) out.paymentOverdueDays = daysFrom(a.payment_due, today);
    else out.daysToPayment = daysFrom(today, a.payment_due);
  }
  if (open && !a.delivered_on && a.delivery_due && a.delivery_due < today) out.deliveryLateDays = daysFrom(a.delivery_due, today);
  if (open && a.delivered_on && !a.crac_date) out.cracWaitDays = Math.max(0, daysFrom(a.delivered_on, today));
  if (a.paid_on && a.payment_due && a.paid_on > a.payment_due) out.paidLateDays = daysFrom(a.payment_due, a.paid_on);
  if (a.paid_on && due != null && a.paid_paise != null && a.paid_paise < due) out.shortPaid = due - a.paid_paise;
  return out;
}

// ---------- reading ----------

/** Firm-scoped fetch: a contract of another firm is "not found". */
export function getAward(db, actor, id) {
  const a = db
    .prepare(
      `SELECT a.*, c.legal_name AS client_name, b.id AS bid_id, b.bid_number, b.title AS bid_title
       FROM awards a JOIN clients c ON c.id = a.client_id
       LEFT JOIN bid_clients bc ON bc.id = a.bid_client_id LEFT JOIN bids b ON b.id = bc.bid_id
       WHERE a.id = ? AND a.firm_id = ?`,
    )
    .get(Number(id), actor.firm.id);
  if (!a) throw notFound('Contract');
  return a;
}

/** A client-on-bid row of this firm, with what a new contract can take from it. */
export function bidSource(db, actor, bidClientId) {
  const bc = db
    .prepare(
      `SELECT bc.id, bc.client_id, bc.stage, bc.own_price_paise, c.legal_name AS client_name,
         b.id AS bid_id, b.bid_number, b.title, b.buyer, b.current_version
       FROM bid_clients bc JOIN bids b ON b.id = bc.bid_id JOIN clients c ON c.id = bc.client_id
       WHERE bc.id = ? AND b.firm_id = ? AND c.firm_id = ?`,
    )
    .get(Number(bidClientId), actor.firm.id, actor.firm.id);
  if (!bc) throw notFound('Bid');
  const doc = currentDoc(db, { id: bc.bid_id, current_version: bc.current_version });
  const days = doc ? paymentDays(doc.parsed) : null;
  return {
    id: bc.id,
    client_id: bc.client_id,
    client_name: bc.client_name,
    stage: bc.stage,
    bid_id: bc.bid_id,
    bid_number: bc.bid_number,
    bid_title: bc.title,
    buyer: bc.buyer,
    own_price_paise: bc.own_price_paise,
    paymentDays: days,
    paymentPage: days != null ? doc.parsed.fields?.payment_timelines?.page ?? null : null,
  };
}

function defaultDaysFor(db, actor, bidClientId) {
  if (!bidClientId) return config.defaultPaymentDays;
  try {
    return bidSource(db, actor, bidClientId).paymentDays ?? config.defaultPaymentDays;
  } catch {
    return config.defaultPaymentDays;
  }
}

/** Values for the contract form (paise back to rupees). */
export function awardToForm(a) {
  const money = (p) => (p == null ? '' : paiseToInput(p));
  return {
    contract_no: a.contract_no || '',
    contract_date: a.contract_date || '',
    buyer: a.buyer || '',
    buyer_contact: a.buyer_contact || '',
    value: money(a.value_paise),
    delivery_due: a.delivery_due || '',
    delivered_on: a.delivered_on || '',
    crac_date: a.crac_date || '',
    invoice_no: a.invoice_no || '',
    invoice_date: a.invoice_date || '',
    invoice_amount: money(a.invoice_paise),
    payment_days: a.payment_days == null ? '' : String(a.payment_days),
    paid_on: a.paid_on || '',
    paid_amount: money(a.paid_paise),
    epbg_due: a.epbg_due || '',
    notes: a.notes || '',
  };
}

export function listAwards(db, actor, { filter = 'all', clientId = null, q = '' } = {}) {
  const today = todayIst();
  const where = [`a.firm_id = :firm`, FILTER_SQL[filter] || FILTER_SQL.all];
  const params = { firm: actor.firm.id };
  if (filter === 'overdue') params.today = today;
  if (clientId) {
    where.push('a.client_id = :client');
    params.client = Number(clientId);
  }
  const term = String(q || '').trim().toLowerCase();
  if (term) {
    where.push("(lower(a.contract_no) LIKE :q OR lower(coalesce(a.buyer, '')) LIKE :q OR lower(c.legal_name) LIKE :q OR lower(coalesce(b.bid_number, '')) LIKE :q)");
    params.q = `%${term}%`;
  }
  return db
    .prepare(
      `SELECT a.*, c.legal_name AS client_name, b.id AS bid_id, b.bid_number
       FROM awards a JOIN clients c ON c.id = a.client_id
       LEFT JOIN bid_clients bc ON bc.id = a.bid_client_id LEFT JOIN bids b ON b.id = bc.bid_id
       WHERE ${where.join(' AND ')}
       ORDER BY (a.status IN ('paid', 'closed')),
         coalesce(CASE WHEN a.paid_on IS NULL THEN a.payment_due END, CASE WHEN a.delivered_on IS NULL THEN a.delivery_due END, a.contract_date),
         a.id DESC
       LIMIT 1000`,
    )
    .all(params)
    .map((a) => ({ ...a, age: ageing(a, today) }));
}

/** Firm-wide counts and amounts for the ageing tiles. */
export function awardSummary(db, actor) {
  const today = todayIst();
  const s = { delivery: 0, deliveryLate: 0, crac: 0, payment: 0, overdue: 0, outstandingPaise: 0, overduePaise: 0, unknownAmounts: 0, paid: 0 };
  for (const a of db.prepare('SELECT * FROM awards WHERE firm_id = ?').all(actor.firm.id)) {
    if (a.paid_on) s.paid++;
    if (a.status === 'closed') continue;
    const age = ageing(a, today);
    if (!a.delivered_on) {
      s.delivery++;
      if (age.deliveryLateDays) s.deliveryLate++;
    } else if (!a.crac_date) s.crac++;
    else if (!a.paid_on) {
      s.payment++;
      if (age.outstanding == null) s.unknownAmounts++;
      else s.outstandingPaise += age.outstanding;
      if (age.paymentOverdueDays) {
        s.overdue++;
        s.overduePaise += age.outstanding ?? 0;
      }
    }
  }
  return s;
}

export function awardDeadlines(db, actor, awardId) {
  return db.prepare('SELECT * FROM deadlines WHERE firm_id = ? AND award_id = ? ORDER BY due_at').all(actor.firm.id, awardId);
}

// ---------- validation ----------

function money(v, label) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const p = toPaise(s);
  if (p === null) throw invalid(`${label}: enter an amount in rupees, for example 125000 or 1,25,000.50.`);
  return p;
}

function text(v, max) {
  return String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
}

/** Validate a full set of form values. Returns the award columns (without ids/firm). */
export function cleanAward(f, { defaultDays = config.defaultPaymentDays, today = todayIst() } = {}) {
  const contractNo = text(f.contract_no, 80);
  if (contractNo.length < 3 || contractNo.length > 60) throw invalid('Enter the GeM contract number (for example GEMC-511687712345678).');
  if (!/^[A-Za-z0-9][A-Za-z0-9/_.\- ]*$/.test(contractNo)) throw invalid('Contract number: use only letters, numbers and - / _ .');
  const buyer = text(f.buyer, 200);
  if (buyer.length < 2) throw invalid('Enter the buyer (organisation and department that placed the order).');

  const d = {};
  for (const [k, label] of Object.entries(DATE_LABEL)) {
    const v = String(f[k] ?? '').trim();
    if (!v) {
      d[k] = null;
      continue;
    }
    if (!isDate(v)) throw invalid(`${label}: choose a valid date (YYYY-MM-DD).`);
    if (PAST_ONLY.has(k) && v > today) throw invalid(`${label} (${v}) cannot be in the future.`);
    d[k] = v;
  }
  if (!d.contract_date) throw invalid('Enter the contract date (as on the GeM contract).');
  const notBefore = (k, base) => {
    if (d[k] && d[base] && d[k] < d[base]) throw invalid(`${DATE_LABEL[k]} (${d[k]}) cannot be before the ${DATE_LABEL[base].toLowerCase()} (${d[base]}).`);
  };
  for (const k of ['delivery_due', 'delivered_on', 'invoice_date', 'epbg_due']) notBefore(k, 'contract_date');
  if (d.crac_date && !d.delivered_on) throw invalid('CRAC date: enter the delivery date first. The consignee issues the CRAC only after delivery.');
  notBefore('crac_date', 'delivered_on');

  const valuePaise = money(f.value, 'Contract value');
  const invoiceNo = text(f.invoice_no, 60) || null;
  const invoicePaise = money(f.invoice_amount, 'Invoice amount');
  const paidPaise = money(f.paid_amount, 'Amount received');
  if ((d.invoice_date || invoicePaise != null) && !invoiceNo) throw invalid('Enter the invoice (bill) number together with its date and amount.');
  if (d.paid_on) {
    if (!d.crac_date) throw invalid('Payment: enter the CRAC date first. A buyer pays only after the consignee issues the CRAC, so a payment cannot be recorded before it.');
    if (d.paid_on < d.crac_date) throw invalid(`Payment date (${d.paid_on}) cannot be before the CRAC date (${d.crac_date}).`);
    if (!invoiceNo) throw invalid('Payment: enter the invoice (bill) number first.');
  }
  if (paidPaise != null && !d.paid_on) throw invalid('Amount received: enter the date the payment was received.');

  const daysText = String(f.payment_days ?? '').trim();
  const days = daysText === '' ? defaultDays : Number(daysText);
  if (!Number.isInteger(days) || days < 0 || days > 365) throw invalid('Payment days: a whole number of days after CRAC, from 0 to 365.');

  const row = {
    contract_no: contractNo,
    contract_date: d.contract_date,
    buyer,
    buyer_contact: guardFreeText(text(f.buyer_contact, 200), 'Buyer contact'),
    value_paise: valuePaise,
    delivery_due: d.delivery_due,
    delivered_on: d.delivered_on,
    crac_date: d.crac_date,
    invoice_no: invoiceNo,
    invoice_date: d.invoice_date,
    invoice_paise: invoicePaise,
    payment_days: days,
    payment_due: d.crac_date ? addDaysToDate(d.crac_date, days) : null,
    paid_on: d.paid_on,
    paid_paise: paidPaise,
    epbg_due: d.epbg_due,
    notes: guardFreeText(String(f.notes ?? '').slice(0, 2000)),
  };
  row.status = deriveStatus(row);
  return row;
}

function assertUniqueNo(db, firmId, contractNo, exceptId = 0) {
  const dup = db.prepare('SELECT id FROM awards WHERE firm_id = ? AND lower(contract_no) = lower(?) AND id != ?').get(firmId, contractNo, exceptId);
  if (dup) throw invalid(`Contract ${contractNo} is already recorded.`);
}

/** Keep the contract's automatic deadlines in line with its dates; remove the ones no longer relevant. */
export function syncAwardDeadlines(db, a, clientName) {
  const closed = a.status === 'closed';
  const label = `${a.contract_no} (${clientName})`;
  const base = { firm_id: a.firm_id, award_id: a.id, client_id: a.client_id };
  upsertDeadline(db, { ...base, kind: 'delivery', title: `Delivery due: ${label}`, due_at: !closed && !a.delivered_on ? endOfDay(a.delivery_due) : null });
  upsertDeadline(db, { ...base, kind: 'payment', title: `Buyer payment due: ${label}`, due_at: !closed && !a.paid_on ? endOfDay(a.payment_due) : null });
  upsertDeadline(db, { ...base, kind: 'epbg', title: `ePBG due: ${label}`, due_at: !closed ? endOfDay(a.epbg_due) : null });
}

const COLS = ['contract_no', 'contract_date', 'buyer', 'buyer_contact', 'value_paise', 'delivery_due', 'delivered_on', 'crac_date', 'invoice_no', 'invoice_date', 'invoice_paise', 'payment_days', 'payment_due', 'paid_on', 'paid_paise', 'epbg_due', 'status', 'notes'];

// ---------- writing ----------

/** Create a contract from a won bid (f.bid_client_id) or from scratch (f.client_id). Returns the new id. */
export function createAward(db, actor, f) {
  assertCanWrite(actor.firm);
  let clientId = f.client_id;
  let bcId = null;
  let defaultDays = config.defaultPaymentDays;
  if (f.bid_client_id) {
    const src = bidSource(db, actor, f.bid_client_id);
    clientId = src.client_id;
    bcId = src.id;
    defaultDays = src.paymentDays ?? defaultDays;
  }
  if (!clientId) throw invalid('Choose the client who won this order.');
  const client = getClient(db, actor, clientId);
  const row = cleanAward(f, { defaultDays });
  return tx(db, () => {
    assertUniqueNo(db, actor.firm.id, row.contract_no);
    const now = nowIso();
    const r = db
      .prepare(`INSERT INTO awards (firm_id, client_id, bid_client_id, ${COLS.join(', ')}, created_at, updated_at) VALUES (?, ?, ?, ${COLS.map(() => '?').join(', ')}, ?, ?)`)
      .run(actor.firm.id, client.id, bcId, ...COLS.map((k) => row[k]), now, now);
    const id = Number(r.lastInsertRowid);
    syncAwardDeadlines(db, { ...row, id, firm_id: actor.firm.id, client_id: client.id }, client.legal_name);
    audit(db, actor, 'contract.create', 'award', id, { contract_no: row.contract_no, client: client.id, bid_client: bcId, status: row.status });
    return id;
  });
}

/** Update a contract. `f` may hold only some fields (quick "next step" forms); the rest keep their values. */
export function updateAward(db, actor, id, f) {
  const a = getAward(db, actor, id);
  const merged = { ...awardToForm(a) };
  for (const k of FORM_KEYS) if (Object.hasOwn(f, k)) merged[k] = f[k];
  const row = cleanAward(merged, { defaultDays: defaultDaysFor(db, actor, a.bid_client_id) });
  if (a.status === 'closed') row.status = 'closed';
  const changed = COLS.filter((k) => (row[k] ?? null) !== (a[k] ?? null));
  if (!changed.length) return { changed: [] };
  tx(db, () => {
    assertUniqueNo(db, actor.firm.id, row.contract_no, a.id);
    db.prepare(`UPDATE awards SET ${COLS.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND firm_id = ?`).run(...COLS.map((k) => row[k]), nowIso(), a.id, actor.firm.id);
    syncAwardDeadlines(db, { ...a, ...row }, a.client_name);
    audit(db, actor, 'contract.update', 'award', a.id, { changed, ...(row.status !== a.status ? { status: [a.status, row.status] } : {}) });
  });
  return { changed, status: row.status };
}

export function closeAward(db, actor, id, reason) {
  const a = getAward(db, actor, id);
  if (a.status === 'closed') return;
  const why = guardFreeText(text(reason, 300), 'Reason');
  if (!a.paid_on && !why) throw invalid('This contract is not paid yet. Say why you are closing it (for example: order cancelled by the buyer).');
  const notes = why ? [a.notes, `Closed on ${todayIst()}: ${why}`].filter(Boolean).join('\n').slice(0, 4000) : a.notes;
  tx(db, () => {
    db.prepare("UPDATE awards SET status = 'closed', notes = ?, updated_at = ? WHERE id = ? AND firm_id = ?").run(notes, nowIso(), a.id, actor.firm.id);
    syncAwardDeadlines(db, { ...a, status: 'closed' }, a.client_name);
    audit(db, actor, 'contract.close', 'award', a.id, { was: a.status, reason: why });
  });
}

export function reopenAward(db, actor, id) {
  const a = getAward(db, actor, id);
  if (a.status !== 'closed') return;
  const status = deriveStatus(a);
  tx(db, () => {
    db.prepare('UPDATE awards SET status = ?, updated_at = ? WHERE id = ? AND firm_id = ?').run(status, nowIso(), a.id, actor.firm.id);
    syncAwardDeadlines(db, { ...a, status }, a.client_name);
    audit(db, actor, 'contract.reopen', 'award', a.id, { status });
  });
}

export function deleteAward(db, actor, id) {
  const a = getAward(db, actor, id);
  tx(db, () => {
    db.prepare('DELETE FROM deadlines WHERE award_id = ? AND firm_id = ?').run(a.id, actor.firm.id);
    db.prepare('DELETE FROM awards WHERE id = ? AND firm_id = ?').run(a.id, actor.firm.id);
    audit(db, actor, 'contract.delete', 'award', a.id, { contract_no: a.contract_no, client: a.client_id });
  });
}

// ---------- payment-delay help (N10: GeM incident / CPGRAMS grievance, not a legal claim) ----------

const rsFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Plain-text rupees for portal forms: "Rs. 1,25,000.00". */
export const rs = (paise) => `Rs. ${rsFmt.format((Number(paise) || 0) / 100)}`;

/**
 * Ready-to-copy drafts for (1) a GeM incident against the buyer for non-payment and (2) a CPGRAMS grievance
 * to the buyer's ministry / department. Returns null when there is nothing to complain about yet (no CRAC).
 */
export function grievanceDrafts(a, client, today = todayIst()) {
  if (!a.crac_date || !a.payment_due) return null;
  const age = ageing(a, today);
  const amount = amountDue(a);
  const d = (s) => (s ? fmtDate(s) : 'not recorded');
  const seller = `${client.legal_name}${client.gstin ? ` (GSTIN ${client.gstin})` : ''}`;
  const pending = amount != null ? rs(amount) : 'the bill amount';
  const lateText = age.paymentOverdueDays ? `${age.paymentOverdueDays} day${age.paymentOverdueDays === 1 ? '' : 's'} after the due date` : 'not yet past the due date';
  const facts = [
    `GeM contract no.: ${a.contract_no}`,
    `Contract date: ${d(a.contract_date)}`,
    `Buyer: ${a.buyer}${a.buyer_contact ? ` (${a.buyer_contact})` : ''}`,
    a.value_paise != null ? `Contract value: ${rs(a.value_paise)}` : null,
    `Delivered on: ${d(a.delivered_on)}`,
    `CRAC issued on: ${d(a.crac_date)}`,
    a.invoice_no ? `Invoice / bill no.: ${a.invoice_no}${a.invoice_date ? ` dated ${d(a.invoice_date)}` : ''}` : null,
    amount != null ? `Amount pending: ${rs(amount)}` : null,
    `Payment due by: ${d(a.payment_due)} (${a.payment_days} days after CRAC)`,
    `Days overdue as on ${d(today)}: ${age.paymentOverdueDays}`,
  ].filter(Boolean);
  const sign = [client.contact_name, client.legal_name, client.contact_phone ? `Mobile: ${client.contact_phone}` : null, client.contact_email || null].filter(Boolean).join('\n');
  const billLine = a.invoice_no ? ` We submitted invoice / bill no. ${a.invoice_no}${a.invoice_date ? ` dated ${d(a.invoice_date)}` : ''} for ${pending}.` : '';

  const incident = {
    subject: `Payment pending for GeM contract ${a.contract_no}: ${age.paymentOverdueDays} days overdue`,
    body: [
      'To the GeM incident management / helpdesk team,',
      '',
      `We, ${seller}, are the seller on GeM contract no. ${a.contract_no} dated ${d(a.contract_date)}, placed by ${a.buyer}.`,
      '',
      `We delivered the order on ${d(a.delivered_on)} and the consignee issued the Consignee Receipt & Acceptance Certificate (CRAC) on ${d(a.crac_date)}.${billLine}`,
      '',
      `Under the contract terms, payment was due within ${a.payment_days} days of the CRAC, that is by ${d(a.payment_due)}. As on ${d(today)} the payment of ${pending} has not been received (${lateText}).`,
      '',
      'We request you to register this incident against the buyer for the delayed payment and to ask the buyer and the paying authority to release the payment as per the GeM terms and conditions.',
      '',
      'Contract details:',
      ...facts.map((x) => `- ${x}`),
      '',
      'Regards,',
      sign,
    ].join('\n'),
  };

  const cpgrams = {
    ministry: a.buyer,
    subject: `Delayed payment to a GeM seller against contract ${a.contract_no}`,
    body: [
      `This grievance is about a payment that is pending from ${a.buyer} to ${seller}, a seller on the Government e-Marketplace (GeM).`,
      '',
      `${a.buyer} placed GeM contract no. ${a.contract_no} dated ${d(a.contract_date)}${a.value_paise != null ? ` for ${rs(a.value_paise)}` : ''}. The goods / services were delivered on ${d(a.delivered_on)} and the consignee issued the CRAC (Consignee Receipt & Acceptance Certificate) on ${d(a.crac_date)}.${billLine}`,
      '',
      `Payment was due by ${d(a.payment_due)} (${a.payment_days} days after the CRAC). As on ${d(today)} the payment of ${pending} is still pending (${lateText}). We have also raised GeM incident no. __________ on __________.`,
      '',
      'We request the Ministry / Department to direct the buyer organisation to release the pending payment at the earliest.',
      '',
      ...facts.map((x) => `- ${x}`),
      '',
      sign,
    ].join('\n'),
  };
  return { incident, cpgrams, age, amount };
}

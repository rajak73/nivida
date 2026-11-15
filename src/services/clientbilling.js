// The consultant firm's own invoices to its seller clients (consulting fees), N13.
// GST: registered firm with a rate > 0 → Tax Invoice (CGST + SGST in the same state, IGST across states);
// registered firm at 0% → Bill of Supply; firm without a GSTIN → plain Invoice with no tax.
// Payment is by the firm's own UPI ID (QR + upi:// link): the money goes straight to the firm, never through us.
import { tx } from '../db.js';
import { clock, nowIso, istDateInput, financialYear } from '../lib/dates.js';
import { toPaise, lineTax } from '../lib/money.js';
import { toCsv, rupees } from '../lib/csv.js';
import { stateName, sgstLabel } from '../lib/gstin.js';
import { invalid, notFound } from './errors.js';
import { audit } from './audit.js';
import { getClient, guardFreeText, looksLikeSecret } from './clients.js';
import { assertCanWrite } from './plans.js';

export const KIND_TITLE = { tax: 'Tax Invoice', bos: 'Bill of Supply', plain: 'Invoice' };
export const STATUS_FILTERS = { all: 'All', unpaid: 'Unpaid', paid: 'Paid', void: 'Void' };
export const MAX_LINES = 20;

const todayIst = () => istDateInput(clock.now());
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2000-01-01' && s <= '2100-12-31';
}

/** Indian financial year of a calendar date: "2027-03-31" → "26-27". */
export const fyOfDate = (d) => financialYear(new Date(`${d}T12:00:00+05:30`));

/** Which document and which taxes apply to a bill from this firm to this client. */
export function taxRegime(firm, client) {
  const rateBp = Number(firm.fee_gst_rate_bp) || 0;
  if (!firm.gstin) return { kind: 'plain', rateBp: 0, interState: false, firmState: firm.state_code || null, clientState: client.state_code || null };
  const firmState = firm.state_code || String(firm.gstin).slice(0, 2);
  const clientState = client.state_code || (client.gstin ? String(client.gstin).slice(0, 2) : null);
  if (rateBp <= 0) return { kind: 'bos', rateBp: 0, interState: false, firmState, clientState };
  if (!clientState)
    throw invalid(`Set the state (or GSTIN) of ${client.legal_name} first, so the right GST is charged: CGST + SGST inside your state, IGST outside it.`);
  return { kind: 'tax', rateBp, interState: firmState !== clientState, firmState, clientState };
}

/** Per-line GST (lineTax, each rounded) and invoice totals. */
export function computeTotals(lines, regime) {
  const t = { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
  const out = lines.map((l) => {
    const tax = regime.kind === 'tax' ? lineTax(l.amount_paise, regime.rateBp, regime.interState) : { cgst: 0, sgst: 0, igst: 0 };
    t.taxable += l.amount_paise;
    t.cgst += tax.cgst;
    t.sgst += tax.sgst;
    t.igst += tax.igst;
    return { ...l, cgst_paise: tax.cgst, sgst_paise: tax.sgst, igst_paise: tax.igst };
  });
  return { lines: out, ...t, total: t.taxable + t.cgst + t.sgst + t.igst };
}

/** Bids of this firm that the client is on (for linking an invoice line to a bid). */
export function clientBids(db, actor, clientId) {
  return db
    .prepare(
      `SELECT b.id, b.bid_number, b.title FROM bid_clients bc JOIN bids b ON b.id = bc.bid_id
       WHERE bc.client_id = ? AND b.firm_id = ? ORDER BY b.created_at DESC, b.id DESC LIMIT 200`,
    )
    .all(Number(clientId), actor.firm.id);
}

/** Read lines from form arrays description[] / amount[] / bid_id[]; blank rows are skipped. */
export function parseLines(db, actor, client, f) {
  const desc = [].concat(f.description ?? []);
  const amt = [].concat(f.amount ?? []);
  const bid = [].concat(f.bid_id ?? []);
  const n = Math.max(desc.length, amt.length);
  const allowed = new Set(clientBids(db, actor, client.id).map((b) => b.id));
  const lines = [];
  for (let i = 0; i < n; i++) {
    const d = String(desc[i] ?? '').trim().replace(/\s+/g, ' ');
    const a = String(amt[i] ?? '').trim();
    const b = String(bid[i] ?? '').trim();
    if (!d && !a) continue;
    if (!d || !a) throw invalid(`Line ${i + 1}: enter both a description and an amount.`);
    if (d.length < 2 || d.length > 200) throw invalid(`Line ${i + 1}: the description should be 2 to 200 characters.`);
    const paise = toPaise(a);
    if (paise === null || paise <= 0) throw invalid(`Line ${i + 1}: enter the amount in rupees, for example 15000 or 15,000.50.`);
    const line = { description: guardFreeText(d, `Line ${i + 1}`), amount_paise: paise };
    if (b) {
      if (!allowed.has(Number(b))) throw invalid(`Line ${i + 1}: that bid is not one of ${client.legal_name}'s bids.`);
      line.bid_id = Number(b);
    }
    lines.push(line);
  }
  if (!lines.length) throw invalid('Add at least one line with a description and an amount.');
  if (lines.length > MAX_LINES) throw invalid(`An invoice can have up to ${MAX_LINES} lines.`);
  return lines;
}

/** Create an invoice. The number is allocated inside the transaction: PREFIX/FY/0001, per firm and financial year. */
export function createInvoice(db, actor, f) {
  assertCanWrite(actor.firm);
  if (!f.client_id) throw invalid('Choose the client to bill.');
  const client = getClient(db, actor, f.client_id);
  const lines = parseLines(db, actor, client, f);
  const today = todayIst();
  const date = String(f.invoice_date || '').trim() || today;
  if (!validDate(date)) throw invalid('Invoice date: choose a valid date.');
  if (date > today) throw invalid('Invoice date cannot be in the future.');
  return tx(db, () => {
    const firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(actor.firm.id);
    const regime = taxRegime(firm, client);
    const last = db.prepare('SELECT number, invoice_date FROM firm_invoices WHERE firm_id = ? ORDER BY id DESC LIMIT 1').get(firm.id);
    if (last && date < last.invoice_date) throw invalid(`Invoice date cannot be before your last invoice (${last.number}, ${last.invoice_date}). Invoice numbers must run in date order.`);
    const fy = fyOfDate(date);
    const prefix = firm.invoice_prefix || 'INV';
    let seq = last && fyOfDate(last.invoice_date) === fy ? Number(firm.invoice_seq || 0) + 1 : 1;
    const taken = db.prepare('SELECT 1 FROM firm_invoices WHERE firm_id = ? AND number = ?');
    let number = '';
    for (;;) {
      number = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;
      if (!taken.get(firm.id, number)) break;
      seq++;
    }
    const t = computeTotals(lines, regime);
    const r = db
      .prepare(
        `INSERT INTO firm_invoices (firm_id, client_id, number, invoice_date, lines, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?)`,
      )
      .run(firm.id, client.id, number, date, JSON.stringify(t.lines), t.taxable, t.cgst, t.sgst, t.igst, t.total, nowIso());
    const id = Number(r.lastInsertRowid);
    db.prepare('UPDATE firms SET invoice_seq = ? WHERE id = ?').run(seq, firm.id);
    // What was printed on the day of issue, so later profile edits do not change an issued invoice.
    const snapshot = {
      kind: regime.kind,
      rate_bp: regime.rateBp,
      inter_state: regime.interState,
      sac: firm.sac_code,
      firm: { name: firm.name, legal_name: firm.legal_name, gstin: firm.gstin, state_code: regime.firmState, address: firm.address, phone: firm.phone, email: firm.email },
      client: { legal_name: client.legal_name, gstin: client.gstin, state_code: regime.clientState },
    };
    audit(db, actor, 'invoice.create', 'invoice', id, { number, client: client.id, total_paise: t.total, snapshot });
    return id;
  });
}

export function getInvoice(db, actor, id) {
  const inv = db
    .prepare('SELECT i.*, c.legal_name AS client_name FROM firm_invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = ? AND i.firm_id = ?')
    .get(Number(id), actor.firm.id);
  if (!inv) throw notFound('Invoice');
  return { ...inv, lines: JSON.parse(inv.lines) };
}

function auditMeta(db, firmId, action, invoiceId) {
  const row = db.prepare("SELECT meta, created_at FROM audit WHERE firm_id = ? AND action = ? AND entity = 'invoice' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(firmId, action, invoiceId);
  if (!row?.meta) return null;
  try {
    return { ...JSON.parse(row.meta), at: row.created_at };
  } catch {
    return null;
  }
}

/** Everything the printed invoice needs: issue-day snapshot (fallback: current profile), labels, bid numbers. */
export function invoiceDocument(db, actor, inv) {
  const firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(actor.firm.id);
  const client = db.prepare('SELECT * FROM clients WHERE id = ? AND firm_id = ?').get(inv.client_id, actor.firm.id);
  const snap = auditMeta(db, firm.id, 'invoice.create', inv.id)?.snapshot || null;
  const kind = snap?.kind || (inv.cgst_paise + inv.sgst_paise + inv.igst_paise > 0 ? 'tax' : firm.gstin ? 'bos' : 'plain');
  const seller = snap?.firm || { name: firm.name, legal_name: firm.legal_name, gstin: firm.gstin, state_code: firm.state_code, address: firm.address, phone: firm.phone, email: firm.email };
  const buyer = snap?.client || { legal_name: client.legal_name, gstin: client.gstin, state_code: client.state_code };
  const rateBp = snap?.rate_bp ?? (inv.taxable_paise ? Math.round(((inv.cgst_paise + inv.sgst_paise + inv.igst_paise) * 10000) / inv.taxable_paise / 100) * 100 : 0);
  const interState = snap ? !!snap.inter_state : inv.igst_paise > 0;
  const bidIds = [...new Set(inv.lines.map((l) => l.bid_id).filter(Boolean))];
  const bidNos = new Map(
    bidIds.length ? db.prepare(`SELECT id, bid_number FROM bids WHERE firm_id = ? AND id IN (${bidIds.map(() => '?').join(',')})`).all(firm.id, ...bidIds).map((b) => [b.id, b.bid_number]) : [],
  );
  return {
    firm,
    kind,
    title: KIND_TITLE[kind],
    seller,
    buyer,
    sac: snap?.sac || firm.sac_code,
    rateBp,
    interState,
    sgstName: sgstLabel(seller.state_code),
    placeOfSupply: buyer.state_code ? `${stateName(buyer.state_code)} (${buyer.state_code})` : null,
    lines: inv.lines.map((l) => ({ ...l, bid_number: l.bid_id ? bidNos.get(l.bid_id) || null : null })),
    voided: inv.status === 'void' ? auditMeta(db, firm.id, 'invoice.void', inv.id) : null,
    upi: inv.status === 'unpaid' ? upiLink(firm, inv) : null,
  };
}

const twoDecimals = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;

/** upi://pay link to the firm's own UPI ID, or null when the firm has not set one. */
export function upiLink(firm, inv) {
  const vpa = String(firm.upi_vpa || '').trim();
  if (!vpa) return null;
  const name = firm.legal_name || firm.name;
  return `upi://pay?pa=${encodeURIComponent(vpa).replace(/%40/g, '@')}&pn=${encodeURIComponent(name)}&am=${twoDecimals(inv.total_paise)}&cu=INR&tn=${encodeURIComponent(inv.number)}`;
}

export function markPaid(db, actor, id, { paid_on, paid_ref }) {
  const inv = getInvoice(db, actor, id);
  if (inv.status === 'void') throw invalid('This invoice is void. A void invoice cannot be paid.');
  if (inv.status === 'paid') throw invalid('This invoice is already marked paid.');
  const date = String(paid_on || '').trim() || todayIst();
  if (!validDate(date)) throw invalid('Payment date: choose a valid date.');
  if (date > todayIst()) throw invalid('Payment date cannot be in the future.');
  if (date < inv.invoice_date) throw invalid(`Payment date cannot be before the invoice date (${inv.invoice_date}).`);
  // Not Aadhaar-masked: a UPI reference is a 12-digit number. Login secrets are still refused.
  const ref = String(paid_ref || '').trim().replace(/\s+/g, ' ').slice(0, 80) || null;
  if (looksLikeSecret(ref)) throw invalid('Payment reference: do not store passwords or OTPs here.');
  db.prepare("UPDATE firm_invoices SET status = 'paid', paid_on = ?, paid_ref = ? WHERE id = ? AND firm_id = ? AND status = 'unpaid'").run(date, ref, inv.id, actor.firm.id);
  audit(db, actor, 'invoice.paid', 'invoice', inv.id, { number: inv.number, paid_on: date, ref });
}

export function markUnpaid(db, actor, id) {
  const inv = getInvoice(db, actor, id);
  if (inv.status !== 'paid') throw invalid('Only a paid invoice can be marked unpaid.');
  db.prepare("UPDATE firm_invoices SET status = 'unpaid', paid_on = NULL, paid_ref = NULL WHERE id = ? AND firm_id = ?").run(inv.id, actor.firm.id);
  audit(db, actor, 'invoice.unpaid', 'invoice', inv.id, { number: inv.number, was_paid_on: inv.paid_on, was_ref: inv.paid_ref });
}

/** Void an unpaid invoice. It keeps its number (numbers are never reused); the reason is kept in the audit log. */
export function voidInvoice(db, actor, id, reason) {
  const inv = getInvoice(db, actor, id);
  if (inv.status === 'void') throw invalid('This invoice is already void.');
  if (inv.status === 'paid') throw invalid('This invoice is paid. Mark it unpaid first if the payment was recorded by mistake; to cancel a paid invoice, issue a credit note.');
  const why = guardFreeText(String(reason || '').trim().replace(/\s+/g, ' ').slice(0, 300), 'Reason');
  if (!why || why.length < 3) throw invalid('Say why the invoice is void (for example: wrong amount, re-issued as the next number).');
  db.prepare("UPDATE firm_invoices SET status = 'void' WHERE id = ? AND firm_id = ? AND status = 'unpaid'").run(inv.id, actor.firm.id);
  audit(db, actor, 'invoice.void', 'invoice', inv.id, { number: inv.number, reason: why });
}

export function listInvoices(db, actor, { status = 'all', clientId = null, q = '' } = {}) {
  const where = ['i.firm_id = ?'];
  const params = [actor.firm.id];
  if (status !== 'all' && Object.hasOwn(STATUS_FILTERS, status)) {
    where.push('i.status = ?');
    params.push(status);
  }
  if (clientId) {
    where.push('i.client_id = ?');
    params.push(Number(clientId));
  }
  const term = String(q || '').trim().toLowerCase();
  if (term) {
    where.push('(lower(i.number) LIKE ? OR lower(c.legal_name) LIKE ?)');
    params.push(`%${term}%`, `%${term}%`);
  }
  return db
    .prepare(`SELECT i.*, c.legal_name AS client_name, c.gstin AS client_gstin, c.state_code AS client_state FROM firm_invoices i JOIN clients c ON c.id = i.client_id WHERE ${where.join(' AND ')} ORDER BY i.invoice_date DESC, i.id DESC LIMIT 2000`)
    .all(...params)
    .map((i) => ({ ...i, lines: JSON.parse(i.lines) }));
}

export function invoiceSummary(db, actor) {
  const fy = fyOfDate(todayIst());
  const rows = db.prepare('SELECT status, total_paise, invoice_date, paid_on FROM firm_invoices WHERE firm_id = ?').all(actor.firm.id);
  const s = { unpaid: 0, unpaidPaise: 0, paidThisFyPaise: 0, billedThisFyPaise: 0, fy };
  for (const r of rows) {
    if (r.status === 'unpaid') {
      s.unpaid++;
      s.unpaidPaise += r.total_paise;
    }
    if (r.status !== 'void' && fyOfDate(r.invoice_date) === fy) s.billedThisFyPaise += r.total_paise;
    if (r.status === 'paid' && r.paid_on && fyOfDate(r.paid_on) === fy) s.paidThisFyPaise += r.total_paise;
  }
  return s;
}

/** A client's account: invoices (debits) and payments (credits) in date order, with a running balance. */
export function clientStatement(db, actor, clientId) {
  const client = getClient(db, actor, clientId);
  const invoices = db.prepare('SELECT * FROM firm_invoices WHERE firm_id = ? AND client_id = ? ORDER BY invoice_date, id').all(actor.firm.id, client.id);
  const entries = [];
  for (const i of invoices) {
    entries.push({ date: i.invoice_date, kind: i.status === 'void' ? 'void' : 'invoice', invoice: i, debit: i.status === 'void' ? 0 : i.total_paise, credit: 0, order: i.id * 2 });
    if (i.status === 'paid') entries.push({ date: i.paid_on, kind: 'payment', invoice: i, debit: 0, credit: i.total_paise, order: i.id * 2 + 1 });
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order));
  let balance = 0;
  for (const e of entries) {
    balance += e.debit - e.credit;
    e.balance = balance;
  }
  const billed = invoices.filter((i) => i.status !== 'void').reduce((s, i) => s + i.total_paise, 0);
  const received = invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.total_paise, 0);
  return { client, entries, billed, received, outstanding: billed - received, unpaidCount: invoices.filter((i) => i.status === 'unpaid').length };
}

/** CSV for the firm's accountant (one row per invoice). */
export function invoicesCsv(db, actor, { status = 'all' } = {}) {
  const rows = listInvoices(db, actor, { status }).reverse();
  const firm = db.prepare('SELECT sac_code FROM firms WHERE id = ?').get(actor.firm.id);
  return toCsv(rows, [
    { label: 'Invoice no', key: 'number' },
    { label: 'Invoice date', key: 'invoice_date' },
    { label: 'Client', key: 'client_name' },
    { label: 'Client GSTIN', value: (r) => r.client_gstin || '' },
    { label: 'Place of supply', value: (r) => (r.client_state ? `${r.client_state}-${stateName(r.client_state)}` : '') },
    { label: 'Description', value: (r) => r.lines.map((l) => l.description).join('; ') },
    { label: 'SAC', value: () => firm.sac_code },
    { label: 'Taxable value', value: (r) => rupees(r.taxable_paise) },
    { label: 'CGST', value: (r) => rupees(r.cgst_paise) },
    { label: 'SGST/UTGST', value: (r) => rupees(r.sgst_paise) },
    { label: 'IGST', value: (r) => rupees(r.igst_paise) },
    { label: 'Total', value: (r) => rupees(r.total_paise) },
    { label: 'Status', key: 'status' },
    { label: 'Paid on', value: (r) => r.paid_on || '' },
    { label: 'Payment reference', value: (r) => r.paid_ref || '' },
  ]);
}

// ---------- amount in words (Indian numbering: thousand, lakh, crore) ----------

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ');

function words(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1e3);
  const rest = n % 1e3;
  if (crore) parts.push(`${words(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  return parts.join(' ');
}

/** 1475060 → "Rupees Fourteen Thousand Seven Hundred Fifty and Sixty Paise Only". */
export function rupeesInWords(paise) {
  const p = Math.max(0, Math.trunc(Number(paise) || 0));
  const r = Math.floor(p / 100);
  const f = p % 100;
  return `Rupees ${words(r)}${f ? ` and ${two(f)} Paise` : ''} Only`;
}

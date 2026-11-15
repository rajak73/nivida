// Subscription billing: what consultant firms pay us (spec module 13 "Plans & metering", 14 "Referral", N11).
//
// How a firm's subscription works
// --------------------------------
// * Periods are IST calendar months, the same months the usage meter counts in (table usage, "YYYY-MM").
//   firms.period_start / period_end hold the paid period now running ([start, end), ISO UTC).
// * Trial -> paid. The owner chooses Starter or Pro on /billing. That issues the FIRST invoice at once:
//   the plan fee pro rata from today to the end of this month (when fewer than 7 days are left, the
//   whole next month is added). firm.plan does NOT change yet: firms.pending_plan records the choice
//   and the trial rules (trial limits, read-only after trial_ends_at) keep applying until the invoice
//   is paid. Payment sets firm.plan, the paid period and plan_status 'active'. A first invoice still
//   unpaid when the period it covers ends is voided by the daily job (the choice expires).
// * Paid -> higher plan: an UPGRADE invoice for the price difference pro rata to the period end; the
//   new plan starts when it is paid. Paid -> lower plan: no invoice; firms.next_plan applies it at the
//   next renewal.
// * Renewal (daily job, idempotent): when period_end passes, one RENEWAL invoice is issued for the
//   next month's plan fee (in advance) plus the overage of the period that ended
//   (analyses above the plan's monthly allowance x config.overagePaise; analyses made before the paid
//   period began, i.e. during the trial, are never billed). A referral credit month makes that
//   month's plan fee Rs 0 and is used up; a Rs 0 invoice is marked paid at once.
// * Unpaid renewal invoices: 7 days after issue the firm is 'past_due' (warning emails, still
//   writable); 15 days after issue it is 'suspended' (plans.writeBlockReason makes it read-only).
//   Paying reopens the account at once. While a firm is paused no plan fee is billed at a period end
//   (only overage already used); when it is reactivated, the rest of the current month is billed pro rata
//   (a RESUME invoice), so late payers do not get free months.
// * Referral: the first time a referred firm (firms.referred_by) pays an invoice with an amount, both
//   firms get +1 referral_credit_months (once: firms.referral_rewarded_at).
// * Invoice numbers: NV/<FY>/<00001>, sequential per Indian financial year, allocated inside the same
//   transaction that writes the invoice (counter in table settings). Voided invoices keep their number.
// * GST at config.gstRateBp: CGST + SGST when the firm's state equals config.operator.stateCode, else
//   IGST (also when the firm has no state). GST is charged only when the operator has a GSTIN
//   (OPERATOR_GSTIN), or in demo mode: an unregistered supplier must not collect GST, so without a GSTIN
//   the invoice is a plain invoice with no tax lines.
// * Payment: Razorpay Payment Links when RAZORPAY_KEY_ID/SECRET are set (webhook payment_link.paid marks
//   the invoice paid; signature checked with RAZORPAY_WEBHOOK_SECRET), or bank transfer / UPI to the
//   operator's account, marked paid by an admin with the date and reference.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { tx } from '../db.js';
import { clock, nowIso, istDateInput, istDayIndex, financialYear, addDays, fmtDate } from '../lib/dates.js';
import { lineTax, roundDiv, inr } from '../lib/money.js';
import { AppError, invalid, notFound } from './errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { onDaily } from './jobs.js';
import { periodOf, usageFor } from './plans.js';

export const PAID_PLANS = ['starter', 'pro'];
export const OVERDUE_DAYS = 7;
export const SUSPEND_DAYS = 15;
export const PAY_METHODS = { bank: 'Bank transfer', upi: 'UPI', other: 'Other' };
const PAID_VIA_LABEL = { razorpay: 'Razorpay', bank: 'Bank transfer', upi: 'UPI', other: 'Other', credit: 'No amount due' };
export const paidViaLabel = (v) => PAID_VIA_LABEL[v] || v || '—';

const publicOrigin = () => config.publicUrl || `http://localhost:${config.port}`;
const plan = (key) => config.plans[key] || config.plans.trial;

// ---------- periods (IST calendar months) ----------

/** Start of an IST month ("2026-12") as a Date. */
export function monthStart(period) {
  return new Date(`${period}-01T00:00:00+05:30`);
}
export function nextPeriod(period) {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
export function daysInPeriod(period) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const monthFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', year: 'numeric' });
export const monthLabel = (period) => monthFmt.format(monthStart(period));
/** IST calendar days in [from, to). */
const daysCovered = (from, to) => istDayIndex(new Date(new Date(to).getTime() - 1)) - istDayIndex(from) + 1;
const lastDay = (end) => new Date(new Date(end).getTime() - 1).toISOString();

// ---------- GST ----------

export const gstApplies = () => !!(config.operator.gstin || config.demo) && config.gstRateBp > 0;

/** Tax on a taxable amount for a firm in `firmState`. */
export function taxFor(taxablePaise, firmState) {
  if (!gstApplies()) return { cgst: 0, sgst: 0, igst: 0, rateBp: 0, interState: false };
  const op = String(config.operator.stateCode || '');
  // Place of supply: the recipient's state; for an unregistered recipient with no address state on record it is
  // the supplier's location (IGST Act s.12(2)(b)), i.e. intra-state. Confirm with your CA.
  const interState = !op ? true : firmState ? String(firmState) !== op : false;
  return { ...lineTax(taxablePaise, config.gstRateBp, interState), rateBp: config.gstRateBp, interState };
}

// ---------- reading ----------

const firmRow = (db, id) => db.prepare('SELECT * FROM firms WHERE id = ?').get(Number(id)) || null;

export function hydrateInvoice(row) {
  if (!row) return null;
  const parse = (s, d) => {
    try {
      return JSON.parse(s);
    } catch {
      return d;
    }
  };
  return { ...row, lines: parse(row.lines, []), bill_to: parse(row.bill_to, {}), supplier: parse(row.supplier, {}) };
}

export function getInvoice(db, id) {
  return hydrateInvoice(db.prepare('SELECT * FROM platform_invoices WHERE id = ?').get(Number(id)));
}

/** Firm-scoped: another firm's invoice is "not found". */
export function invoiceForFirm(db, actor, id) {
  const inv = hydrateInvoice(db.prepare('SELECT * FROM platform_invoices WHERE id = ? AND firm_id = ?').get(Number(id), actor.firm.id));
  if (!inv) throw notFound('Invoice');
  return inv;
}

export function firmInvoices(db, firmId, limit = 200) {
  return db.prepare('SELECT * FROM platform_invoices WHERE firm_id = ? ORDER BY id DESC LIMIT ?').all(firmId, limit).map(hydrateInvoice);
}

/** The unpaid first/upgrade invoice that will start firm.pending_plan, if any. */
export function pendingInvoice(db, firmId) {
  return hydrateInvoice(db.prepare("SELECT * FROM platform_invoices WHERE firm_id = ? AND status = 'unpaid' AND kind IN ('first','upgrade') ORDER BY id DESC LIMIT 1").get(firmId));
}

/** Days since an invoice was issued (IST calendar days). */
export const invoiceAge = (inv, now = clock.now()) => istDayIndex(now) - istDayIndex(inv.created_at);
export const isOverdue = (inv, now = clock.now()) => inv.status === 'unpaid' && ['renewal', 'resume'].includes(inv.kind) && inv.total_paise > 0 && invoiceAge(inv, now) >= OVERDUE_DAYS;

function ownerOf(db, firmId) {
  return db.prepare("SELECT id, name, email, phone FROM users WHERE firm_id = ? AND role = 'owner' AND active = 1 ORDER BY id LIMIT 1").get(firmId) || null;
}
const billingEmail = (db, firm) => ownerOf(db, firm.id)?.email || firm.email || null;
const actorFor = (actor, firmId) => ({ user: actor?.user || null, firm: { id: firmId } });

function notify(db, firmId, title, link) {
  db.prepare('INSERT INTO notifications (firm_id, kind, title, link, created_at) VALUES (?, ?, ?, ?, ?)').run(firmId, 'billing', title, link, nowIso());
}

// ---------- usage ----------

/** Analyses in usage month `period` counted from `since` (all of them when the paid period began before the month). */
export function billableAnalyses(db, firmId, period, since) {
  if (!since || new Date(since) <= monthStart(period)) return usageFor(db, firmId, period);
  return db.prepare('SELECT COUNT(*) n FROM usage_events WHERE firm_id = ? AND period = ? AND created_at >= ?').get(firmId, period, new Date(since).toISOString()).n;
}

/** Overage lines for the usage between `from` and `to` on the firm's current plan (one line per month with extra analyses). */
export function overageLines(db, firm, from, to) {
  const p = plan(firm.plan);
  const lines = [];
  const last = periodOf(new Date(new Date(to).getTime() - 1));
  for (let m = periodOf(from); m <= last; m = nextPeriod(m)) {
    const used = billableAnalyses(db, firm.id, m, from);
    const extra = Math.max(0, used - p.analyses);
    if (extra) lines.push({ description: `Extra bid analyses, ${monthLabel(m)} (${used} used, ${p.analyses} included in ${p.label})`, qty: extra, unit_paise: config.overagePaise, amount_paise: extra * config.overagePaise });
  }
  return lines;
}

// ---------- issuing ----------

/** Next number in the financial year of `date`. Must run inside tx() with the insert that uses it. */
function allocateNumber(db, date) {
  if (!db.isTransaction) throw new Error('invoice numbers must be allocated inside tx()');
  const fy = financialYear(date);
  const key = `platform_invoice_seq:${fy}`;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  let seq = row ? Number(row.value) : 0;
  if (!row) {
    const last = db.prepare('SELECT number FROM platform_invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1').get(`NV/${fy}/%`);
    seq = last ? Number(last.number.split('/').pop()) || 0 : 0;
  }
  seq += 1;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, String(seq));
  return `NV/${fy}/${String(seq).padStart(5, '0')}`;
}

function issueInvoice(db, firm, { kind, planKey = null, period = null, periodStart = null, periodEnd = null, lines, now = clock.now() }) {
  const ls = lines.map((l) => ({ sac: config.sacCode, qty: 1, unit_paise: l.amount_paise, ...l }));
  const taxable = ls.reduce((s, l) => s + l.amount_paise, 0);
  const t = taxFor(taxable, firm.state_code);
  const total = taxable + t.cgst + t.sgst + t.igst;
  const op = config.operator;
  const billTo = { name: firm.legal_name || firm.name, trade_name: firm.legal_name && firm.legal_name !== firm.name ? firm.name : null, gstin: firm.gstin || null, address: firm.address || null, state_code: firm.state_code || null, email: billingEmail(db, firm) };
  const supplier = { name: op.legalName || op.name, brand: 'Nivida', gstin: op.gstin || null, address: op.address || null, state_code: op.stateCode || null, email: op.email || null, phone: op.phone || null };
  const number = allocateNumber(db, now);
  const free = total === 0;
  const r = db
    .prepare(
      `INSERT INTO platform_invoices (firm_id, number, invoice_date, period, description, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise,
         status, paid_on, paid_ref, paid_via, created_at, kind, plan, period_start, period_end, lines, bill_to, supplier, gst_rate_bp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      firm.id,
      number,
      istDateInput(now),
      period,
      ls.map((l) => l.description).join('; ').slice(0, 400),
      taxable,
      t.cgst,
      t.sgst,
      t.igst,
      total,
      free ? 'paid' : 'unpaid',
      free ? istDateInput(now) : null,
      free ? 'No amount due' : null,
      free ? 'credit' : null,
      now.toISOString(),
      kind,
      planKey,
      periodStart ? new Date(periodStart).toISOString() : null,
      periodEnd ? new Date(periodEnd).toISOString() : null,
      JSON.stringify(ls),
      JSON.stringify(billTo),
      JSON.stringify(supplier),
      t.rateBp,
    );
  const id = Number(r.lastInsertRowid);
  audit(db, { firm: { id: firm.id } }, 'invoice.issue', 'platform_invoice', id, { number, kind, plan: planKey, total_paise: total });
  if (!free) {
    enqueue(db, {
      channel: 'email',
      recipient: billTo.email,
      template: 'platform_invoice',
      payload: { number, amount: inr(total), link: `${publicOrigin()}/billing/invoices/${id}` },
      firmId: firm.id,
      dedupeKey: `pinv:${id}`,
    });
  }
  return id;
}

/** Owner chooses a paid plan. Returns { kind: 'first'|'upgrade'|'scheduled'|'kept', invoiceId?, existing? }. */
export function choosePlan(db, actor, planKey) {
  if (actor?.user?.role !== 'owner') throw new AppError('Only the firm owner can change the plan.', 403);
  if (!PAID_PLANS.includes(planKey)) throw invalid('Choose Starter or Pro.');
  catchUp(db, actor.firm.id); // a period that ended before the daily job ran is closed first
  const cancelled = [];
  const out = tx(db, () => {
    const now = clock.now();
    const firm = firmRow(db, actor.firm.id);
    const want = plan(planKey);
    const pend = pendingInvoice(db, firm.id);
    const dropPending = (reason) => {
      if (!pend) return;
      voidRow(db, actor, pend, reason);
      if (pend.pay_link_id) cancelled.push(pend.pay_link_id);
    };
    const paid = PAID_PLANS.includes(firm.plan);
    if (!paid) {
      if (pend && pend.kind === 'first' && pend.plan === planKey) return { kind: 'first', invoiceId: pend.id, existing: true };
      dropPending('Replaced by a new plan choice.');
      const period = periodOf(now);
      const days = daysInPeriod(period);
      let end = monthStart(nextPeriod(period));
      const left = daysCovered(now, end);
      let fee = roundDiv(want.pricePaise * left, days);
      if (left < 7) {
        end = monthStart(nextPeriod(nextPeriod(period)));
        fee += want.pricePaise;
      }
      const note = left < days ? ` (${left} of ${days} days of ${monthLabel(period)}${left < 7 ? ` and all of ${monthLabel(nextPeriod(period))}` : ''})` : '';
      const invoiceId = issueInvoice(db, firm, {
        kind: 'first',
        planKey,
        period,
        periodStart: now,
        periodEnd: end,
        lines: [{ description: `${want.label} plan, ${fmtDate(now)} to ${fmtDate(lastDay(end))}${note}`, amount_paise: fee }],
        now,
      });
      db.prepare('UPDATE firms SET pending_plan = ?, next_plan = NULL WHERE id = ?').run(planKey, firm.id);
      audit(db, actor, 'billing.choose_plan', 'platform_invoice', invoiceId, { plan: planKey, kind: 'first' });
      return { kind: 'first', invoiceId };
    }
    const cur = plan(firm.plan);
    if (planKey === firm.plan) {
      dropPending('Plan choice withdrawn.');
      db.prepare('UPDATE firms SET pending_plan = NULL, next_plan = NULL WHERE id = ?').run(firm.id);
      audit(db, actor, 'billing.choose_plan', 'firm', firm.id, { plan: planKey, kind: 'kept' });
      return { kind: 'kept' };
    }
    if (want.pricePaise > cur.pricePaise) {
      if (pend && pend.kind === 'upgrade' && pend.plan === planKey) return { kind: 'upgrade', invoiceId: pend.id, existing: true };
      dropPending('Replaced by a new plan choice.');
      const end = new Date(firm.period_end);
      const left = daysCovered(now, end);
      const fee = roundDiv((want.pricePaise - cur.pricePaise) * left, daysInPeriod(periodOf(now)));
      const invoiceId = issueInvoice(db, firm, {
        kind: 'upgrade',
        planKey,
        period: periodOf(now),
        periodStart: now,
        periodEnd: end,
        lines: [{ description: `Upgrade ${cur.label} to ${want.label}, ${fmtDate(now)} to ${fmtDate(lastDay(end))} (${left} day${left === 1 ? '' : 's'} of the price difference)`, amount_paise: fee }],
        now,
      });
      db.prepare('UPDATE firms SET pending_plan = ?, next_plan = NULL WHERE id = ?').run(planKey, firm.id);
      audit(db, actor, 'billing.choose_plan', 'platform_invoice', invoiceId, { plan: planKey, kind: 'upgrade' });
      return { kind: 'upgrade', invoiceId };
    }
    dropPending('Replaced by a new plan choice.');
    db.prepare('UPDATE firms SET pending_plan = NULL, next_plan = ? WHERE id = ?').run(planKey, firm.id);
    audit(db, actor, 'billing.choose_plan', 'firm', firm.id, { plan: planKey, kind: 'scheduled', from: firm.period_end });
    return { kind: 'scheduled', from: firm.period_end };
  });
  for (const id of cancelled) cancelPayLink(id).catch((e) => console.error('[nivida] payment link cancel failed', e.message));
  return out;
}

// ---------- paying ----------

/** Mark an invoice paid (Razorpay webhook or admin). Idempotent: a paid invoice stays as it is. */
export function markPaid(db, invoiceId, { paidOn = istDateInput(clock.now()), ref, via, actor = null } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(paidOn))) throw invalid('Enter the payment date.');
  if (paidOn > istDateInput(clock.now())) throw invalid('The payment date cannot be in the future.');
  const reference = String(ref || '').trim().slice(0, 120);
  if (!reference) throw invalid('Enter the payment reference (UTR, UPI reference or receipt number).');
  if (!PAID_VIA_LABEL[via]) throw invalid('Choose how it was paid.');
  return tx(db, () => {
    const inv = getInvoice(db, invoiceId);
    if (!inv) throw notFound('Invoice');
    if (inv.status === 'paid') return { already: true, invoice: inv };
    if (inv.status === 'void') throw invalid('This invoice is void and cannot be marked paid.');
    const r = db.prepare("UPDATE platform_invoices SET status = 'paid', paid_on = ?, paid_ref = ?, paid_via = ? WHERE id = ? AND status = 'unpaid'").run(paidOn, reference, via, inv.id);
    if (!r.changes) return { already: true, invoice: inv };
    audit(db, actorFor(actor, inv.firm_id), 'invoice.paid', 'platform_invoice', inv.id, { number: inv.number, via, ref: reference, paid_on: paidOn });
    const firm = firmRow(db, inv.firm_id);
    if (inv.kind === 'first' && inv.plan && !PAID_PLANS.includes(firm.plan)) {
      db.prepare("UPDATE firms SET plan = ?, pending_plan = NULL, next_plan = NULL, period_start = ?, period_end = ?, lapsed_at = NULL, plan_status = CASE WHEN plan_status = 'cancelled' THEN 'active' ELSE plan_status END WHERE id = ?").run(
        inv.plan,
        inv.period_start,
        inv.period_end,
        firm.id,
      );
      audit(db, { firm: { id: firm.id } }, 'billing.plan_start', 'firm', firm.id, { plan: inv.plan, invoice: inv.number });
      notify(db, firm.id, `Your ${plan(inv.plan).label} plan is active. Thank you!`, '/billing');
    } else if (inv.kind === 'upgrade' && inv.plan && PAID_PLANS.includes(firm.plan) && firm.plan !== inv.plan) {
      db.prepare('UPDATE firms SET plan = ?, pending_plan = NULL WHERE id = ?').run(inv.plan, firm.id);
      audit(db, { firm: { id: firm.id } }, 'billing.plan_upgrade', 'firm', firm.id, { from: firm.plan, to: inv.plan, invoice: inv.number });
      notify(db, firm.id, `You are now on the ${plan(inv.plan).label} plan.`, '/billing');
    }
    rewardReferral(db, firmRow(db, firm.id));
    refreshStatus(db, firm.id);
    return { paid: true, invoice: getInvoice(db, inv.id) };
  });
}

/** Both firms get one free month the first time a referred firm pays an invoice with an amount. */
function rewardReferral(db, firm) {
  if (!firm?.referred_by || firm.referral_rewarded_at || firm.referred_by === firm.id) return false;
  // Earned only once the referred firm has paid at least one full month of the cheapest plan (not a pro-rata stub).
  const paid = db.prepare("SELECT COALESCE(SUM(taxable_paise), 0) s FROM platform_invoices WHERE firm_id = ? AND status = 'paid'").get(firm.id).s;
  if (paid < config.plans.starter.pricePaise) return false;
  const referrer = firmRow(db, firm.referred_by);
  if (!referrer) return false;
  if (!db.prepare('UPDATE firms SET referral_rewarded_at = ? WHERE id = ? AND referral_rewarded_at IS NULL').run(nowIso(), firm.id).changes) return false;
  db.prepare('UPDATE firms SET referral_credit_months = referral_credit_months + 1 WHERE id IN (?, ?)').run(firm.id, referrer.id);
  audit(db, { firm: { id: firm.id } }, 'referral.credit', 'firm', firm.id, { months: 1, as: 'referred', referrer: referrer.id });
  audit(db, { firm: { id: referrer.id } }, 'referral.credit', 'firm', referrer.id, { months: 1, as: 'referrer', referred: firm.id });
  notify(db, firm.id, 'You earned a free month for joining through a referral.', '/billing');
  notify(db, referrer.id, `${firm.name} joined through your referral: you both get a free month.`, '/billing');
  return true;
}

// ---------- voiding ----------

function voidRow(db, actor, inv, reason) {
  db.prepare("UPDATE platform_invoices SET status = 'void', voided_at = ?, void_reason = ? WHERE id = ? AND status = 'unpaid'").run(nowIso(), String(reason).slice(0, 300), inv.id);
  if (inv.kind === 'first' || inv.kind === 'upgrade') db.prepare('UPDATE firms SET pending_plan = NULL WHERE id = ? AND pending_plan = ?').run(inv.firm_id, inv.plan);
  audit(db, actorFor(actor, inv.firm_id), 'invoice.void', 'platform_invoice', inv.id, { number: inv.number, reason: String(reason).slice(0, 300) });
}

/** Void an unpaid invoice (admin). A paid invoice needs a credit note instead. */
export function voidInvoice(db, actor, invoiceId, reason) {
  const why = String(reason || '').trim();
  if (why.length < 3) throw invalid('Give a reason for voiding the invoice.');
  const inv = tx(db, () => {
    const inv = getInvoice(db, invoiceId);
    if (!inv) throw notFound('Invoice');
    if (inv.status === 'paid') throw invalid('A paid invoice cannot be voided. Issue a credit note outside Nivida instead.');
    if (inv.status === 'void') return null;
    voidRow(db, actor, inv, why);
    refreshStatus(db, inv.firm_id);
    return inv;
  });
  if (inv?.pay_link_id) cancelPayLink(inv.pay_link_id).catch((e) => console.error('[nivida] payment link cancel failed', e.message));
  return inv;
}

// ---------- status (dunning) ----------

/**
 * Recompute plan_status: admin pause > unpaid renewal invoices (7 days: past_due, 15 days: suspended) > active.
 * Trial firms stay 'active' (writeBlockReason handles trial expiry). Sends the dunning emails once per invoice.
 */
export function refreshStatus(db, firmId, now = clock.now()) {
  return tx(db, () => {
    const f = firmRow(db, firmId);
    if (!f || f.plan_status === 'cancelled') return f?.plan_status ?? null;
    let target = 'active';
    let inv = null;
    if (f.admin_suspended_at) target = 'suspended';
    else if (PAID_PLANS.includes(f.plan)) {
      inv = db.prepare("SELECT * FROM platform_invoices WHERE firm_id = ? AND status = 'unpaid' AND total_paise > 0 AND kind IN ('renewal','resume') ORDER BY created_at, id LIMIT 1").get(f.id) || null;
      const grace = f.dunning_grace_until && f.dunning_grace_until > now.toISOString();
      if (inv && !grace) {
        const age = invoiceAge(inv, now);
        target = age >= SUSPEND_DAYS ? 'suspended' : age >= OVERDUE_DAYS ? 'past_due' : 'active';
      }
    }
    if (target === f.plan_status) return target;
    db.prepare('UPDATE firms SET plan_status = ? WHERE id = ?').run(target, f.id);
    audit(db, { firm: { id: f.id } }, `billing.status_${target}`, 'firm', f.id, { from: f.plan_status, invoice: inv?.number ?? null, by: f.admin_suspended_at ? 'admin' : 'billing' });
    const to = billingEmail(db, f);
    if (inv && target !== 'active') {
      const link = `${publicOrigin()}/billing/invoices/${inv.id}`;
      const p = { firm: f.name, number: inv.number, amount: inr(inv.total_paise), issued: fmtDate(inv.created_at), pauseOn: fmtDate(addDays(inv.created_at, SUSPEND_DAYS)), link };
      if (target === 'past_due') {
        enqueue(db, { channel: 'email', recipient: to, template: 'billing_past_due', payload: p, firmId: f.id, dedupeKey: `pastdue:${inv.id}` });
        notify(db, f.id, `Invoice ${inv.number} is overdue. Pay it before ${p.pauseOn} to avoid a pause.`, `/billing/invoices/${inv.id}`);
      } else {
        enqueue(db, { channel: 'email', recipient: to, template: 'billing_suspended', payload: p, firmId: f.id, dedupeKey: `suspended:${inv.id}` });
        notify(db, f.id, `Your account is read-only until invoice ${inv.number} is paid.`, `/billing/invoices/${inv.id}`);
      }
    }
    if (target === 'active' && f.plan_status !== 'active') {
      notify(db, f.id, 'Your account is active again.', '/billing');
      if (f.plan_status === 'suspended' && f.lapsed_at && PAID_PLANS.includes(f.plan) && f.period_end && new Date(f.period_end) > now) issueResume(db, f, now);
    }
    return target;
  });
}

/** After a pause that skipped a plan fee: bill the rest of the running period pro rata. */
function issueResume(db, f, now) {
  const p = plan(f.plan);
  const end = new Date(f.period_end);
  const left = daysCovered(now, end);
  const fee = roundDiv(p.pricePaise * left, daysInPeriod(periodOf(now)));
  db.prepare('UPDATE firms SET lapsed_at = NULL WHERE id = ?').run(f.id);
  if (fee <= 0) return null;
  return issueInvoice(db, f, {
    kind: 'resume',
    planKey: f.plan,
    period: periodOf(now),
    periodStart: now,
    periodEnd: end,
    lines: [{ description: `${p.label} plan, ${fmtDate(now)} to ${fmtDate(lastDay(end))} (account reopened; ${left} day${left === 1 ? '' : 's'})`, amount_paise: fee }],
    now,
  });
}

// ---------- monthly cycle ----------

/** Issue the renewal invoice(s) for every period of this firm that has ended. Returns new invoice ids. */
export function renewFirm(db, firmId, now = clock.now()) {
  const created = [];
  for (let guard = 0; guard < 36; guard++) {
    const more = tx(db, () => {
      const f = firmRow(db, firmId);
      if (!f || !PAID_PLANS.includes(f.plan) || f.plan_status === 'cancelled' || !f.period_end || new Date(f.period_end) > now) return false;
      const boundary = new Date(f.period_end);
      const from = f.period_start ? new Date(f.period_start) : monthStart(periodOf(new Date(boundary.getTime() - 1)));
      const period = periodOf(boundary);
      const end = monthStart(nextPeriod(period));
      const nextKey = PAID_PLANS.includes(f.next_plan) ? f.next_plan : f.plan;
      const next = plan(nextKey);
      const paused = f.plan_status === 'suspended' || !!f.admin_suspended_at;
      const lines = [];
      let credit = false;
      if (!paused) {
        if (f.referral_credit_months > 0) {
          credit = true;
          lines.push({ description: `${next.label} plan, ${monthLabel(period)} (free month: referral credit)`, unit_paise: 0, amount_paise: 0 });
        } else lines.push({ description: `${next.label} plan, ${monthLabel(period)}`, amount_paise: next.pricePaise });
      }
      lines.push(...overageLines(db, f, from, boundary));
      const id = lines.length ? issueInvoice(db, f, { kind: 'renewal', planKey: nextKey, period, periodStart: boundary, periodEnd: end, lines, now }) : null;
      db.prepare('UPDATE firms SET plan = ?, next_plan = NULL, period_start = ?, period_end = ?, referral_credit_months = referral_credit_months - ?, lapsed_at = ? WHERE id = ?').run(
        nextKey,
        boundary.toISOString(),
        end.toISOString(),
        credit ? 1 : 0,
        paused ? f.lapsed_at || boundary.toISOString() : null,
        f.id,
      );
      audit(db, { firm: { id: f.id } }, 'billing.renewal', id ? 'platform_invoice' : 'firm', id ?? f.id, { period, plan: nextKey, from_plan: f.plan, credit_month: credit, paused });
      if (id) created.push(id);
      return true;
    });
    if (!more) break;
  }
  return created;
}

/** First/upgrade invoices still unpaid when the period they cover ends: the choice expires. */
function expireStaleChoices(db, now, firmId = null) {
  const rows = db
    .prepare("SELECT * FROM platform_invoices WHERE status = 'unpaid' AND kind IN ('first','upgrade') AND period_end IS NOT NULL AND period_end <= ? AND (? IS NULL OR firm_id = ?) ORDER BY id")
    .all(now.toISOString(), firmId, firmId);
  for (const inv of rows) {
    tx(db, () => {
      voidRow(db, null, inv, 'Not paid before the period it covers ended.');
      notify(db, inv.firm_id, `Invoice ${inv.number} expired unpaid. Choose a plan again when you are ready.`, '/billing');
    });
    if (inv.pay_link_id) cancelPayLink(inv.pay_link_id).catch(() => {});
  }
  return rows.length;
}

/** Bring one firm up to date now (expired choices, ended periods) without waiting for the daily job. */
export function catchUp(db, firmId, now = clock.now()) {
  expireStaleChoices(db, now, firmId);
  return renewFirm(db, firmId, now);
}

/** One email 3 days before the trial ends and one when it ends (again if an admin extends the trial). */
function trialReminders(db, now) {
  const rows = db.prepare("SELECT * FROM firms WHERE plan = 'trial' AND trial_ends_at IS NOT NULL AND trial_ends_at > ? AND admin_suspended_at IS NULL").all(addDays(now, -3).toISOString());
  const plans = PAID_PLANS.map((k) => `${plan(k).label} ${inr(plan(k).pricePaise)}/month + GST`).join(', ');
  let n = 0;
  for (const f of rows) {
    const ends = new Date(f.trial_ends_at);
    const payload = { firm: f.name, ends: fmtDate(f.trial_ends_at), plans, link: `${publicOrigin()}/billing` };
    const to = billingEmail(db, f);
    if (now < ends && now >= addDays(ends, -3)) n += enqueue(db, { channel: 'email', recipient: to, template: 'trial_ending', payload, firmId: f.id, dedupeKey: `trial-ending:${f.id}:${f.trial_ends_at}` }) ? 1 : 0;
    else if (now >= ends) n += enqueue(db, { channel: 'email', recipient: to, template: 'trial_ended', payload, firmId: f.id, dedupeKey: `trial-ended:${f.id}:${f.trial_ends_at}` }) ? 1 : 0;
  }
  return n;
}

/** The daily billing job. Idempotent: safe to run every hour. */
export function runBilling(db, now = clock.now()) {
  const out = { expired: expireStaleChoices(db, now), invoices: [], statusChecked: 0, trialEmails: 0 };
  const due = db.prepare("SELECT id FROM firms WHERE plan IN ('starter','pro') AND plan_status != 'cancelled' AND period_end IS NOT NULL AND period_end <= ? ORDER BY id").all(now.toISOString());
  for (const { id } of due) {
    try {
      out.invoices.push(...renewFirm(db, id, now));
    } catch (e) {
      console.error('[nivida] billing renewal failed for firm', id, e);
    }
  }
  const watch = db.prepare("SELECT id FROM firms WHERE plan_status IN ('past_due','suspended') OR admin_suspended_at IS NOT NULL OR id IN (SELECT firm_id FROM platform_invoices WHERE status = 'unpaid') ORDER BY id").all();
  for (const { id } of watch) {
    try {
      refreshStatus(db, id, now);
      out.statusChecked++;
    } catch (e) {
      console.error('[nivida] billing status failed for firm', id, e);
    }
  }
  out.trialEmails = trialReminders(db, now);
  if (out.invoices.length && razorpayConfigured()) {
    (async () => {
      for (const id of out.invoices) {
        try {
          await ensurePayLink(db, id);
        } catch (e) {
          console.error('[nivida] payment link failed for invoice', id, e.message);
        }
      }
    })();
  }
  return out;
}

onDaily((db) => {
  runBilling(db);
});

// ---------- admin actions on a firm (all audited) ----------

export function extendTrial(db, admin, firmId, days) {
  const n = Number.parseInt(days, 10);
  if (!(n >= 1 && n <= 180)) throw invalid('Extend the trial by 1 to 180 days.');
  return tx(db, () => {
    const f = firmRow(db, firmId);
    if (!f) throw notFound('Firm');
    if (f.plan !== 'trial') throw invalid('This firm is not on the free trial.');
    const base = Math.max(Date.parse(f.trial_ends_at || '') || 0, clock.now().getTime());
    const ends = addDays(new Date(base), n).toISOString();
    db.prepare('UPDATE firms SET trial_ends_at = ? WHERE id = ?').run(ends, f.id);
    audit(db, actorFor(admin, f.id), 'admin.trial_extend', 'firm', f.id, { days: n, from: f.trial_ends_at, to: ends });
    return ends;
  });
}

/** Set the plan at once, without an invoice (agreed arrangements). The next renewal bills the new plan. */
export function setPlanByAdmin(db, admin, firmId, planKey) {
  if (!['trial', ...PAID_PLANS].includes(planKey)) throw invalid('Choose a plan.');
  const cancelled = [];
  const out = tx(db, () => {
    const f = firmRow(db, firmId);
    if (!f) throw notFound('Firm');
    if (f.plan === planKey) throw invalid(`This firm is already on ${plan(planKey).label}.`);
    const pend = pendingInvoice(db, f.id);
    if (pend) {
      voidRow(db, admin, pend, 'Plan changed by an admin.');
      if (pend.pay_link_id) cancelled.push(pend.pay_link_id);
    }
    const now = clock.now();
    if (PAID_PLANS.includes(planKey) && !PAID_PLANS.includes(f.plan)) {
      db.prepare('UPDATE firms SET plan = ?, pending_plan = NULL, next_plan = NULL, period_start = ?, period_end = ?, lapsed_at = NULL WHERE id = ?').run(planKey, now.toISOString(), monthStart(nextPeriod(periodOf(now))).toISOString(), f.id);
    } else db.prepare('UPDATE firms SET plan = ?, pending_plan = NULL, next_plan = NULL WHERE id = ?').run(planKey, f.id);
    audit(db, actorFor(admin, f.id), 'admin.plan_change', 'firm', f.id, { from: f.plan, to: planKey });
    refreshStatus(db, f.id);
    return planKey;
  });
  for (const id of cancelled) cancelPayLink(id).catch(() => {});
  return out;
}

export function suspendByAdmin(db, admin, firmId, reason) {
  const why = String(reason || '').trim().slice(0, 300);
  if (why.length < 3) throw invalid('Give a reason for pausing this firm.');
  return tx(db, () => {
    const f = firmRow(db, firmId);
    if (!f) throw notFound('Firm');
    if (f.admin_suspended_at) throw invalid('This firm is already paused.');
    db.prepare('UPDATE firms SET admin_suspended_at = ? WHERE id = ?').run(nowIso(), f.id);
    audit(db, actorFor(admin, f.id), 'admin.suspend', 'firm', f.id, { reason: why });
    refreshStatus(db, f.id);
  });
}

/** Lift a pause. Unpaid invoices get `graceDays` before the automatic pause can apply again. */
export function reactivateByAdmin(db, admin, firmId, graceDays = 7) {
  return tx(db, () => {
    const f = firmRow(db, firmId);
    if (!f) throw notFound('Firm');
    if (!f.admin_suspended_at && f.plan_status === 'active') throw invalid('This firm is already active.');
    const grace = addDays(clock.now(), graceDays).toISOString();
    db.prepare("UPDATE firms SET admin_suspended_at = NULL, dunning_grace_until = ?, plan_status = CASE WHEN plan_status = 'cancelled' THEN 'active' ELSE plan_status END WHERE id = ?").run(grace, f.id);
    audit(db, actorFor(admin, f.id), 'admin.reactivate', 'firm', f.id, { grace_until: grace, was: f.plan_status });
    return refreshStatus(db, f.id);
  });
}

export function addReferralCredit(db, admin, firmId, months) {
  const n = Number.parseInt(months, 10);
  if (!(n >= 1 && n <= 12)) throw invalid('Add 1 to 12 free months.');
  return tx(db, () => {
    const f = firmRow(db, firmId);
    if (!f) throw notFound('Firm');
    db.prepare('UPDATE firms SET referral_credit_months = referral_credit_months + ? WHERE id = ?').run(n, f.id);
    audit(db, actorFor(admin, f.id), 'admin.credit_add', 'firm', f.id, { months: n, before: f.referral_credit_months });
  });
}

// ---------- Razorpay ----------

/** Swappable for tests (no network in the test suite). */
export const razorpayHttp = { fetch: (...args) => globalThis.fetch(...args) };
export const razorpayConfigured = () => !!(config.razorpay.keyId && config.razorpay.keySecret);
const RZP = 'https://api.razorpay.com/v1';
const rzpAuth = () => `Basic ${Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64')}`;

/** Create (once) a Razorpay Payment Link for an unpaid invoice. Returns the link, or null when Razorpay is not set up. */
export async function ensurePayLink(db, invoiceId) {
  if (!razorpayConfigured()) return null;
  const inv = getInvoice(db, invoiceId);
  if (!inv || inv.status !== 'unpaid' || inv.total_paise <= 0) return null;
  if (inv.pay_link) return inv.pay_link;
  const firm = firmRow(db, inv.firm_id);
  const owner = ownerOf(db, inv.firm_id);
  const body = {
    amount: inv.total_paise,
    currency: 'INR',
    accept_partial: false,
    reference_id: inv.number,
    description: `Nivida invoice ${inv.number}`.slice(0, 2048),
    customer: { name: (firm.legal_name || firm.name).slice(0, 100), ...(owner?.email || firm.email ? { email: owner?.email || firm.email } : {}), ...(owner?.phone || firm.phone ? { contact: `+91${owner?.phone || firm.phone}` } : {}) },
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { invoice_id: String(inv.id), invoice_number: inv.number, firm_id: String(inv.firm_id) },
  };
  if (publicOrigin().startsWith('https://')) Object.assign(body, { callback_url: `${publicOrigin()}/billing/invoices/${inv.id}`, callback_method: 'get' });
  if ((inv.kind === 'first' || inv.kind === 'upgrade') && inv.period_end) {
    const exp = Math.floor(Date.parse(inv.period_end) / 1000);
    if (exp > Math.floor(clock.now().getTime() / 1000) + 30 * 60) body.expire_by = exp;
  }
  const res = await razorpayHttp.fetch(`${RZP}/payment_links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: rzpAuth() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok || !json?.id || !/^https:\/\//.test(String(json.short_url || ''))) {
    throw new AppError(`Could not create the online payment link (${json?.error?.description || `HTTP ${res.status}`}). Pay by bank transfer or UPI, or try again later.`, 502);
  }
  const r = db.prepare("UPDATE platform_invoices SET pay_link = ?, pay_link_id = ? WHERE id = ? AND status = 'unpaid' AND pay_link IS NULL").run(json.short_url, String(json.id), inv.id);
  if (r.changes) audit(db, { firm: { id: inv.firm_id } }, 'invoice.pay_link', 'platform_invoice', inv.id, { link_id: String(json.id) });
  return getInvoice(db, inv.id).pay_link;
}

async function cancelPayLink(linkId) {
  if (!razorpayConfigured() || !linkId) return;
  await razorpayHttp.fetch(`${RZP}/payment_links/${encodeURIComponent(linkId)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: rzpAuth() }, body: '{}', signal: AbortSignal.timeout(15000) });
}

/** X-Razorpay-Signature = HMAC-SHA256 (hex) of the raw request body with the webhook secret. */
export function verifyRazorpaySignature(rawBody, signature, secret = config.razorpay.webhookSecret) {
  if (!secret || !signature) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(String(signature).trim());
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Handle one webhook delivery. Returns { status, text }; never throws for bad input. */
export function handleRazorpayWebhook(db, rawBody, headers = {}) {
  if (!config.razorpay.webhookSecret) return { status: 503, text: 'webhook not configured' };
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''));
  if (!verifyRazorpaySignature(body, headers['x-razorpay-signature'])) return { status: 400, text: 'invalid signature' };
  let evt;
  try {
    evt = JSON.parse(body.toString('utf8'));
  } catch {
    return { status: 400, text: 'invalid json' };
  }
  const event = String(evt?.event || '').slice(0, 80);
  const link = evt?.payload?.payment_link?.entity || null;
  const payment = evt?.payload?.payment?.entity || null;
  const eventId = String(headers['x-razorpay-event-id'] || '').slice(0, 120) || `${event}:${link?.id || ''}:${payment?.id || ''}`;
  return tx(db, () => {
    const fresh = db.prepare('INSERT OR IGNORE INTO webhook_events (provider, event_id, event, received_at) VALUES (?, ?, ?, ?)').run('razorpay', eventId, event, nowIso());
    if (!fresh.changes) return { status: 200, text: 'duplicate' };
    if (!event.startsWith('payment_link.') || !link?.id) return { status: 200, text: 'ignored' };
    const inv = hydrateInvoice(db.prepare('SELECT * FROM platform_invoices WHERE pay_link_id = ?').get(String(link.id)));
    if (!inv) {
      audit(db, null, 'razorpay.unmatched', null, null, { event, link: String(link.id), reference: link.reference_id || null });
      return { status: 200, text: 'unmatched' };
    }
    if (event === 'payment_link.paid') {
      const amount = Number(link.amount_paid ?? payment?.amount ?? 0);
      if (amount < inv.total_paise) {
        audit(db, { firm: { id: inv.firm_id } }, 'razorpay.short_payment', 'platform_invoice', inv.id, { amount, due: inv.total_paise });
        return { status: 200, text: 'amount mismatch' };
      }
      if (inv.status === 'void') {
        audit(db, { firm: { id: inv.firm_id } }, 'razorpay.paid_after_void', 'platform_invoice', inv.id, { payment: payment?.id || null, amount });
        return { status: 200, text: 'invoice void' };
      }
      const paidAt = payment?.created_at ? new Date(Number(payment.created_at) * 1000) : clock.now();
      const day = istDateInput(Number.isFinite(paidAt.getTime()) && paidAt <= clock.now() ? paidAt : clock.now());
      markPaid(db, inv.id, { paidOn: day, ref: payment?.id || String(link.id), via: 'razorpay' });
      return { status: 200, text: 'ok' };
    }
    if ((event === 'payment_link.expired' || event === 'payment_link.cancelled') && inv.status === 'unpaid') {
      db.prepare('UPDATE platform_invoices SET pay_link = NULL, pay_link_id = NULL WHERE id = ?').run(inv.id);
      return { status: 200, text: 'link cleared' };
    }
    return { status: 200, text: 'ignored' };
  });
}

// ---------- summaries for pages ----------

/** Everything the /billing page shows. */
export function billingOverview(db, firm) {
  const now = clock.now();
  const paid = PAID_PLANS.includes(firm.plan);
  return {
    paid,
    pending: pendingInvoice(db, firm.id),
    nextPlan: PAID_PLANS.includes(firm.next_plan) ? firm.next_plan : null,
    periodStart: paid ? firm.period_start : null,
    periodEnd: paid ? firm.period_end : null,
    overageSoFar: paid && firm.period_start ? overageLines(db, firm, firm.period_start, now) : [],
    invoices: firmInvoices(db, firm.id),
    online: razorpayConfigured(),
  };
}

/** Monthly recurring revenue from firms on a paid plan that are not paused (paise, excluding GST). */
export function mrrPaise(db) {
  return db
    .prepare("SELECT plan, COUNT(*) n FROM firms WHERE plan IN ('starter','pro') AND plan_status IN ('active','past_due') AND admin_suspended_at IS NULL GROUP BY plan")
    .all()
    .reduce((s, r) => s + plan(r.plan).pricePaise * r.n, 0);
}

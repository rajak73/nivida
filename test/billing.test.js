import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeApp, Browser, signup, fixture } from './helpers.js';
import { clock } from '../src/lib/dates.js';
import { config } from '../src/config.js';
import { roundDiv } from '../src/lib/money.js';
import { makeGstin } from '../src/lib/gstin.js';
import { hashPassword } from '../src/lib/auth.js';
import { runDailyJobs } from '../src/services/jobs.js';
import * as billing from '../src/services/billing.js';

const PASSWORD = 'correct-horse-77';
const OPERATOR = { ...config.operator };
const RAZORPAY = { ...config.razorpay };
const realFetch = billing.razorpayHttp.fetch;
const STARTER = config.plans.starter.pricePaise;
const PRO = config.plans.pro.pricePaise;

afterEach(() => {
  clock.set(null);
  Object.assign(config.operator, OPERATOR);
  Object.assign(config.razorpay, RAZORPAY);
  billing.razorpayHttp.fetch = realFetch;
});

/** A GST-registered operator in Gujarat (24). */
function registeredOperator(extra = {}) {
  Object.assign(config.operator, {
    legalName: 'Nivida Software LLP',
    address: '4th floor, Shivalik Plaza, Ahmedabad 380015',
    gstin: makeGstin('24', 'AAQFN1234K'),
    stateCode: '24',
    bankDetails: 'HDFC Bank · A/c 50200012345678 · IFSC HDFC0001234',
    upiId: 'nivida@okhdfcbank',
    ...extra,
  });
}

const firmByEmail = (db, email) => db.prepare('SELECT f.* FROM firms f JOIN users u ON u.firm_id = f.id WHERE u.email = ?').get(email);
const firmById = (db, id) => db.prepare('SELECT * FROM firms WHERE id = ?').get(id);
const invoicesOf = (db, firmId) => db.prepare('SELECT * FROM platform_invoices WHERE firm_id = ? ORDER BY id').all(firmId);

async function login(handle, email, ip = '10.0.0.5') {
  const b = new Browser(handle, ip);
  await b.get('/login');
  const res = await b.post('/login', { email, password: PASSWORD });
  assert.match(res.text, /Dashboard/, `log in as ${email}`);
  return b;
}

/** Sign up, choose Starter on the current (frozen) day and pay the first invoice by bank transfer. */
async function payingFirm(db, handle, { firm = 'Shah GeM Consultants', email = 'owner@shahgem.in', planKey = 'starter' } = {}) {
  const b = await signup(handle, { firm, email });
  const res = await b.post('/billing/choose', { plan: planKey });
  assert.match(res.text, /issued/);
  const f = firmByEmail(db, email);
  const inv = invoicesOf(db, f.id).at(-1);
  billing.markPaid(db, inv.id, { ref: `UTR-${f.id}`, via: 'bank' });
  return { b, firmId: f.id, firstInvoice: inv };
}

/** Record `n` analysed bid documents for a firm in usage month `period`, created at `at`. */
function addAnalyses(db, firmId, n, period, at) {
  for (let i = 0; i < n; i++) {
    const d = db.prepare("INSERT INTO bid_docs (sha256, parser, parsed, requirements, created_at) VALUES (?, 'test', '{}', '[]', ?)").run(`sha-${firmId}-${period}-${at}-${i}`, at);
    db.prepare('INSERT INTO usage_events (firm_id, bid_doc_id, period, created_at) VALUES (?, ?, ?, ?)').run(firmId, Number(d.lastInsertRowid), period, at);
  }
  db.prepare('INSERT INTO usage (firm_id, period, analyses) VALUES (?, ?, ?) ON CONFLICT (firm_id, period) DO UPDATE SET analyses = analyses + excluded.analyses').run(firmId, period, n);
}

test('choosing a plan issues the first invoice with the right GST split; the plan starts only when it is paid', async () => {
  registeredOperator();
  clock.set('2026-12-01T06:00:00Z'); // 11:30 IST on the 1st: a full month
  const { db, handle } = makeApp();

  // Intra-state: firm in Gujarat like the operator -> CGST + SGST.
  const guj = await signup(handle, { firm: 'Gujarat Bid Desk', email: 'g@firm.in' });
  const firmGstin = makeGstin('24', 'ABCDE1234F');
  await guj.post('/settings/firm', { name: 'Gujarat Bid Desk', legal_name: 'Gujarat Bid Desk Pvt Ltd', gstin: firmGstin, address: 'Rajkot', invoice_prefix: 'INV', fee_gst_rate_bp: '1800', sac_code: '998311' });
  let res = await guj.get('/billing');
  assert.equal(res.status, 200);
  assert.match(res.text, /Choose Starter/);
  res = await guj.post('/billing/choose', { plan: 'starter' });
  assert.match(res.text, /Invoice NV\/26-27\/00001 issued\. Your plan starts when it is paid/);
  const g = firmByEmail(db, 'g@firm.in');
  let inv = invoicesOf(db, g.id)[0];
  assert.equal(inv.kind, 'first');
  assert.equal(inv.taxable_paise, STARTER);
  assert.equal(inv.cgst_paise, 26991);
  assert.equal(inv.sgst_paise, 26991);
  assert.equal(inv.igst_paise, 0);
  assert.equal(inv.total_paise, STARTER + 2 * 26991);
  assert.equal(inv.gst_rate_bp, 1800);
  assert.equal(inv.status, 'unpaid');
  assert.equal(JSON.parse(inv.lines)[0].sac, config.sacCode);
  // The trial state still applies until payment.
  assert.equal(g.plan, 'trial');
  assert.equal(g.pending_plan, 'starter');
  // Choosing the same plan again does not issue a second invoice.
  res = await guj.post('/billing/choose', { plan: 'starter' });
  assert.match(res.text, /already issued/);
  assert.equal(invoicesOf(db, g.id).length, 1);

  // Printable invoice: operator legal name, address, GSTIN; firm name and GSTIN; GST lines; amount in words.
  res = await guj.get(`/billing/invoices/${inv.id}`);
  assert.equal(res.status, 200);
  for (const s of ['Tax invoice', 'NV/26-27/00001', 'Nivida Software LLP', 'Shivalik Plaza', config.operator.gstin, 'Gujarat Bid Desk Pvt Ltd', firmGstin, 'CGST 9%', 'SGST 9%', 'SAC 998314', 'Reverse charge: No', 'Rupees Three Thousand Five Hundred Thirty-Eight and Eighty-Two Paise only', 'nivida@okhdfcbank', 'HDFC0001234']) {
    assert.ok(res.text.includes(s), `invoice shows ${s}`);
  }
  assert.doesNotMatch(res.text, /IGST/);
  assert.match(res.text, /<svg class="qr"/, 'UPI QR for the operator');

  // Inter-state: firm in Maharashtra -> IGST.
  const mum = await signup(handle, { firm: 'Mumbai Tender Co', email: 'm@firm.in' });
  const m = firmByEmail(db, 'm@firm.in');
  db.prepare("UPDATE firms SET state_code = '27' WHERE id = ?").run(m.id);
  await mum.post('/billing/choose', { plan: 'pro' });
  inv = invoicesOf(db, m.id)[0];
  assert.equal(inv.number, 'NV/26-27/00002');
  assert.deepEqual([inv.taxable_paise, inv.cgst_paise, inv.sgst_paise, inv.igst_paise, inv.total_paise], [PRO, 0, 0, 107982, PRO + 107982]);
  res = await mum.get(`/billing/invoices/${inv.id}`);
  assert.match(res.text, /IGST 18%/);
  assert.match(res.text, /Place of supply: Maharashtra \(27\)/);

  // No state on the firm (unregistered, no address on record): place of supply = supplier's state -> CGST+SGST
  // (IGST Act s.12(2)(b); review finding S-19 — confirm with the CA).
  const nos = await signup(handle, { firm: 'Stateless Consultants', email: 's@firm.in' });
  const s = firmByEmail(db, 's@firm.in');
  await nos.post('/billing/choose', { plan: 'starter' });
  inv = invoicesOf(db, s.id)[0];
  assert.equal(inv.igst_paise, 0);
  assert.equal(inv.cgst_paise + inv.sgst_paise, 53982);

  // Another firm cannot see the invoice.
  res = await mum.get(`/billing/invoices/${invoicesOf(db, g.id)[0].id}`);
  assert.equal(res.status, 404);

  // Payment starts the plan for the period the invoice covers.
  const first = invoicesOf(db, g.id)[0];
  billing.markPaid(db, first.id, { ref: 'UTR998877', via: 'bank' });
  const after = firmById(db, g.id);
  assert.equal(after.plan, 'starter');
  assert.equal(after.plan_status, 'active');
  assert.equal(after.pending_plan, null);
  assert.equal(after.period_start, '2026-12-01T06:00:00.000Z');
  assert.equal(after.period_end, '2026-12-31T18:30:00.000Z', 'ends at midnight IST on 1 Jan');
  res = await guj.get(`/billing/invoices/${first.id}`);
  assert.match(res.text, /Paid on 1 Dec 2026 · Bank transfer · Ref\. UTR998877/);
  res = await guj.get('/billing');
  assert.match(res.text, /Your current plan/);
  assert.match(res.text, /Upgrade to Pro now/);
});

test('first invoice is pro rata; with under 7 days left it covers next month too; no GSTIN means no GST', async () => {
  // Operator without a GSTIN (not registered): no GST is charged.
  clock.set('2026-11-20T06:00:00Z'); // 20 Nov IST: 11 of 30 days left
  const { db, handle } = makeApp();
  const b = await signup(handle, { firm: 'Early Bird', email: 'e@firm.in' });
  await b.post('/billing/choose', { plan: 'starter' });
  const f = firmByEmail(db, 'e@firm.in');
  let inv = invoicesOf(db, f.id)[0];
  assert.equal(inv.taxable_paise, roundDiv(STARTER * 11, 30));
  assert.equal(inv.total_paise, inv.taxable_paise, 'no GST without an operator GSTIN');
  assert.equal(inv.gst_rate_bp, 0);
  assert.equal(inv.period_end, '2026-11-30T18:30:00.000Z');
  let res = await b.get(`/billing/invoices/${inv.id}`);
  assert.match(res.text, /<h1>Invoice<\/h1>/);
  assert.match(res.text, /not registered under GST/);

  registeredOperator();
  clock.set('2026-11-27T06:00:00Z'); // 4 days left: this month pro rata + all of December
  const late = await signup(handle, { firm: 'Late Bird', email: 'l@firm.in' });
  await late.post('/billing/choose', { plan: 'starter' });
  inv = invoicesOf(db, firmByEmail(db, 'l@firm.in').id)[0];
  assert.equal(inv.taxable_paise, roundDiv(STARTER * 4, 30) + STARTER);
  assert.equal(inv.period_end, '2026-12-31T18:30:00.000Z');
  assert.match(JSON.parse(inv.lines)[0].description, /all of Dec 2026/);

  // Staff can see billing but cannot choose a plan.
  db.prepare("INSERT INTO users (firm_id, name, email, password_hash, role, created_at) VALUES (?, 'Staff One', 'staff@firm.in', ?, 'staff', ?)").run(f.id, hashPassword(PASSWORD), clock.now().toISOString());
  const staff = await login(handle, 'staff@firm.in', '10.0.0.9');
  res = await staff.get('/billing');
  assert.match(res.text, /Ask the firm owner to choose a plan/);
  res = await staff.post('/billing/choose', { plan: 'pro' });
  assert.equal(res.status, 403);
  assert.equal(invoicesOf(db, f.id).length, 1);
});

test('invoice numbers are sequential per Indian financial year and restart on 1 April (IST)', async () => {
  registeredOperator();
  clock.set('2027-03-31T12:00:00Z'); // 17:30 IST, 31 March 2027
  const { db, handle } = makeApp();
  const numbers = [];
  for (const [i, email] of ['a@fy.in', 'b@fy.in'].entries()) {
    const b = await signup(handle, { firm: `FY Firm ${i}`, email });
    await b.post('/billing/choose', { plan: 'starter' });
    numbers.push(invoicesOf(db, firmByEmail(db, email).id)[0].number);
  }
  clock.set('2027-03-31T18:31:00Z'); // 00:01 IST, 1 April 2027: new financial year
  for (const [i, email] of ['c@fy.in', 'd@fy.in'].entries()) {
    const b = await signup(handle, { firm: `FY Firm New ${i}`, email });
    await b.post('/billing/choose', { plan: 'pro' });
    numbers.push(invoicesOf(db, firmByEmail(db, email).id)[0].number);
  }
  assert.deepEqual(numbers, ['NV/26-27/00001', 'NV/26-27/00002', 'NV/27-28/00001', 'NV/27-28/00002']);
  // A void invoice keeps its number; the next one does not reuse it.
  const d = firmByEmail(db, 'd@fy.in');
  billing.voidInvoice(db, null, invoicesOf(db, d.id)[0].id, 'issued in error');
  const b = await login(handle, 'd@fy.in', '10.0.0.8');
  await b.post('/billing/choose', { plan: 'starter' });
  assert.equal(invoicesOf(db, d.id).at(-1).number, 'NV/27-28/00003');
  assert.equal(new Set(db.prepare('SELECT number FROM platform_invoices').all().map((r) => r.number)).size, 5);
});

test('monthly job: one renewal per period (idempotent), overage billed, trial analyses never billed, missed months caught up', async () => {
  registeredOperator();
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  const { firmId } = await payingFirm(db, handle);
  addAnalyses(db, firmId, 103, '2026-12', '2026-12-10T05:00:00.000Z');

  // A firm that went paid on 10 Dec after 20 trial analyses that month: only analyses from 10 Dec count.
  clock.set('2026-12-10T06:00:00Z');
  const t = await signup(handle, { firm: 'Mid Month', email: 'mid@firm.in' });
  const mid = firmByEmail(db, 'mid@firm.in').id;
  addAnalyses(db, mid, 20, '2026-12', '2026-12-05T05:00:00.000Z');
  await t.post('/billing/choose', { plan: 'starter' });
  billing.markPaid(db, invoicesOf(db, mid)[0].id, { ref: 'UTR-mid', via: 'upi' });
  addAnalyses(db, mid, 101, '2026-12', '2026-12-12T05:00:00.000Z');

  clock.set('2027-01-01T00:30:00Z'); // 06:00 IST on 1 Jan
  runDailyJobs(db);
  runDailyJobs(db);
  let renewals = db.prepare("SELECT * FROM platform_invoices WHERE firm_id = ? AND kind = 'renewal'").all(firmId);
  assert.equal(renewals.length, 1, 'running the job twice issues one invoice');
  const r = renewals[0];
  const lines = JSON.parse(r.lines);
  assert.equal(r.period, '2027-01');
  assert.deepEqual(lines.map((l) => l.amount_paise), [STARTER, 3 * config.overagePaise]);
  assert.match(lines[1].description, /Extra bid analyses, Dec 2026 \(103 used, 100 included in Starter\)/);
  assert.equal(lines[1].qty, 3);
  assert.equal(r.taxable_paise, STARTER + 3 * 4900);
  assert.equal(r.igst_paise, 0, 'firm without a state: CGST+SGST (place of supply = supplier), not IGST');
  assert.equal(r.cgst_paise + r.sgst_paise, 2 * roundDiv((STARTER + 14700) * 1800, 20000), 'CGST+SGST on plan fee + overage');
  assert.equal(r.number, 'NV/26-27/00003');
  const f = firmById(db, firmId);
  assert.equal(f.period_start, '2026-12-31T18:30:00.000Z');
  assert.equal(f.period_end, '2027-01-31T18:30:00.000Z');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'platform_invoice' AND dedupe_key = ?").get(`pinv:${r.id}`).n, 1, 'one invoice email');

  const midRenewal = db.prepare("SELECT * FROM platform_invoices WHERE firm_id = ? AND kind = 'renewal'").get(mid);
  assert.deepEqual(JSON.parse(midRenewal.lines).map((l) => l.qty), [1, 1], 'only the 101 paid-period analyses count: 1 extra');

  clock.set('2027-01-02T00:30:00Z');
  runDailyJobs(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM platform_invoices WHERE kind = 'renewal'").get().n, 2, 'nothing new the next day');

  // The server was down through February: the job catches up one invoice per month, in order.
  billing.markPaid(db, r.id, { ref: 'UTR-jan', via: 'bank' });
  clock.set('2027-03-01T01:00:00Z');
  runDailyJobs(db);
  renewals = db.prepare("SELECT period FROM platform_invoices WHERE firm_id = ? AND kind = 'renewal' ORDER BY id").all(firmId).map((x) => x.period);
  assert.deepEqual(renewals, ['2027-01', '2027-02', '2027-03']);
  assert.equal(firmById(db, firmId).period_end, '2027-03-31T18:30:00.000Z');
});

test('upgrade starts when its pro-rata invoice is paid; downgrade applies at the next renewal', async () => {
  registeredOperator();
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  const { firmId } = await payingFirm(db, handle);
  clock.set('2026-12-16T06:00:00Z'); // 16 of 31 days left
  const b = await login(handle, 'owner@shahgem.in');
  let res = await b.post('/billing/choose', { plan: 'pro' });
  assert.match(res.text, /The upgrade starts when it is paid/);
  const up = invoicesOf(db, firmId).at(-1);
  assert.equal(up.kind, 'upgrade');
  assert.equal(up.taxable_paise, roundDiv((PRO - STARTER) * 16, 31));
  assert.equal(firmById(db, firmId).plan, 'starter', 'still Starter until paid');
  billing.markPaid(db, up.id, { ref: 'UTR-up', via: 'bank' });
  assert.equal(firmById(db, firmId).plan, 'pro');

  res = await b.post('/billing/choose', { plan: 'starter' });
  assert.match(res.text, /Nothing is charged now/);
  assert.equal(firmById(db, firmId).next_plan, 'starter');
  assert.equal(invoicesOf(db, firmId).length, 2, 'no invoice for a downgrade');
  addAnalyses(db, firmId, 240, '2026-12', '2026-12-20T05:00:00.000Z');
  clock.set('2027-01-01T00:30:00Z');
  runDailyJobs(db);
  const renewal = invoicesOf(db, firmId).at(-1);
  assert.equal(renewal.plan, 'starter');
  assert.deepEqual(JSON.parse(renewal.lines).map((l) => l.amount_paise), [STARTER], 'December was on Pro: 240 of 250 used, no overage');
  const f = firmById(db, firmId);
  assert.equal(f.plan, 'starter');
  assert.equal(f.next_plan, null);
});

test('referral: both firms get one free month once; a free month makes the plan fee ₹0 and is used up', async () => {
  registeredOperator();
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  await signup(handle, { firm: 'Referrer & Co', email: 'ref@firm.in' });
  const referrer = firmByEmail(db, 'ref@firm.in');
  const nb = new Browser(handle, '10.0.0.7');
  await nb.get(`/?ref=${referrer.referral_code}`);
  await nb.get('/signup');
  await nb.post('/signup', { firm_name: 'New Firm', name: 'Neha Joshi', email: 'new@firm.in', phone: '9876500000', password: PASSWORD, agree: '1' });
  const referred = firmByEmail(db, 'new@firm.in');
  assert.equal(referred.referred_by, referrer.id);

  await nb.post('/billing/choose', { plan: 'starter' });
  const first = invoicesOf(db, referred.id)[0];
  billing.markPaid(db, first.id, { ref: 'UTR-1', via: 'bank' });
  billing.markPaid(db, first.id, { ref: 'UTR-1', via: 'bank' }); // repeated: no effect
  assert.equal(firmById(db, referred.id).referral_credit_months, 1);
  assert.equal(firmById(db, referrer.id).referral_credit_months, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'referral.credit'").get().n, 2);

  // January renewal of the referred firm: free month.
  clock.set('2027-01-01T00:30:00Z');
  runDailyJobs(db);
  const jan = invoicesOf(db, referred.id).at(-1);
  assert.equal(jan.kind, 'renewal');
  assert.equal(jan.total_paise, 0);
  assert.equal(jan.status, 'paid', 'a ₹0 invoice needs no payment');
  assert.equal(jan.paid_via, 'credit');
  assert.match(JSON.parse(jan.lines)[0].description, /free month: referral credit/);
  assert.equal(firmById(db, referred.id).referral_credit_months, 0, 'credit used up');
  assert.equal(firmById(db, referrer.id).referral_credit_months, 1, 'referrer keeps its month (still on trial)');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE dedupe_key = ?").get(`pinv:${jan.id}`).n, 0, 'no payment email for a ₹0 invoice');

  // February: full fee again; paying it does not credit anyone again.
  clock.set('2027-02-01T00:30:00Z');
  runDailyJobs(db);
  const feb = invoicesOf(db, referred.id).at(-1);
  assert.equal(feb.taxable_paise, STARTER);
  billing.markPaid(db, feb.id, { ref: 'UTR-2', via: 'upi' });
  assert.equal(firmById(db, referred.id).referral_credit_months, 0);
  assert.equal(firmById(db, referrer.id).referral_credit_months, 1);

  // The referrer goes paid; its first renewal is free.
  const rb = await login(handle, 'ref@firm.in');
  await rb.post('/billing/choose', { plan: 'pro' });
  billing.markPaid(db, invoicesOf(db, referrer.id).at(-1).id, { ref: 'UTR-3', via: 'bank' });
  clock.set('2027-03-01T00:30:00Z');
  runDailyJobs(db);
  const mar = invoicesOf(db, referrer.id).at(-1);
  assert.equal(mar.period, '2027-03');
  assert.equal(mar.total_paise, 0);
  assert.equal(firmById(db, referrer.id).referral_credit_months, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'referral.credit'").get().n, 2, 'still credited only once');
});

test('unpaid renewal: past due at 7 days, read-only at 15 (bids and clients refused), reopened on payment, rest of a skipped month billed', async () => {
  registeredOperator();
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  const { firmId } = await payingFirm(db, handle);
  clock.set('2027-01-01T00:30:00Z');
  runDailyJobs(db);
  const jan = invoicesOf(db, firmId).at(-1);
  assert.equal(jan.status, 'unpaid');

  clock.set('2027-01-07T12:00:00Z'); // 6 days
  runDailyJobs(db);
  assert.equal(firmById(db, firmId).plan_status, 'active');

  clock.set('2027-01-08T00:30:00Z'); // 7 days after issue (IST calendar days)
  runDailyJobs(db);
  runDailyJobs(db);
  assert.equal(firmById(db, firmId).plan_status, 'past_due');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'billing_past_due'").get().n, 1, 'one reminder');
  let b = await login(handle, 'owner@shahgem.in');
  let res = await b.post('/clients/new', { legal_name: 'Still Allowed Traders' });
  assert.match(res.text, /Client added/, 'past due is a warning, not a block');
  res = await b.get('/billing');
  assert.match(res.text, /Payment overdue/);

  clock.set('2027-01-16T00:30:00Z'); // 15 days
  runDailyJobs(db);
  assert.equal(firmById(db, firmId).plan_status, 'suspended');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'billing_suspended'").get().n, 1);
  b = await login(handle, 'owner@shahgem.in', '10.0.0.6');
  const clients = db.prepare('SELECT COUNT(*) n FROM clients').get().n;
  res = await b.post('/clients/new', { legal_name: 'Blocked Traders' });
  assert.match(res.text, /account is paused because an invoice is unpaid/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clients').get().n, clients, 'no client added');
  res = await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  assert.match(res.text, /account is paused because an invoice is unpaid/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bids').get().n, 0, 'no bid added');
  res = await b.get('/billing');
  assert.match(res.text, /Paused \(read-only\)/);

  // Still paused on 1 Feb: no February plan fee is billed (nothing to bill), the month is marked as skipped.
  clock.set('2027-02-01T00:30:00Z');
  runDailyJobs(db);
  assert.equal(invoicesOf(db, firmId).length, 2, 'no new invoice while paused');
  assert.equal(firmById(db, firmId).lapsed_at, '2027-01-31T18:30:00.000Z');

  // Paying the overdue invoice on 10 Feb reopens the account and bills 10–28 Feb pro rata.
  clock.set('2027-02-10T06:00:00Z');
  billing.markPaid(db, jan.id, { ref: 'UTR-late', via: 'bank' });
  const f = firmById(db, firmId);
  assert.equal(f.plan_status, 'active');
  assert.equal(f.lapsed_at, null);
  const resume = invoicesOf(db, firmId).at(-1);
  assert.equal(resume.kind, 'resume');
  assert.equal(resume.taxable_paise, roundDiv(STARTER * 19, 28));
  b = await login(handle, 'owner@shahgem.in', '10.0.0.7');
  res = await b.post('/clients/new', { legal_name: 'Back In Business Traders' });
  assert.match(res.text, /Client added/);
});

test('Razorpay: payment link through the adapter; webhook signature valid, invalid and replayed', async () => {
  registeredOperator();
  Object.assign(config.razorpay, { keyId: 'rzp_test_KEY123', keySecret: 'key-secret-456', webhookSecret: 'whsec-789' });
  const calls = [];
  billing.razorpayHttp.fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/payment_links')) return new Response(JSON.stringify({ id: 'plink_Test001', short_url: 'https://rzp.io/i/Test001', status: 'created' }), { status: 200 });
    return new Response('{}', { status: 200 });
  };
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  const b = await signup(handle);
  let res = await b.post('/billing/choose', { plan: 'starter' });
  const firm = firmByEmail(db, 'owner@shahgem.in');
  const inv = invoicesOf(db, firm.id)[0];
  assert.equal(inv.pay_link, 'https://rzp.io/i/Test001');
  assert.equal(inv.pay_link_id, 'plink_Test001');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.razorpay.com/v1/payment_links');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers.Authorization, `Basic ${Buffer.from('rzp_test_KEY123:key-secret-456').toString('base64')}`);
  const sent = JSON.parse(calls[0].opts.body);
  assert.equal(sent.amount, inv.total_paise);
  assert.equal(sent.currency, 'INR');
  assert.equal(sent.reference_id, inv.number);
  assert.equal(sent.expire_by, Date.parse(inv.period_end) / 1000, 'a first-month link expires with its period');
  assert.match(res.text, /Pay online ₹3,538\.82/);
  // Asking again reuses the link.
  await billing.ensurePayLink(db, inv.id);
  assert.equal(calls.length, 1);

  const payload = (eventPaymentId = 'pay_Abc123') =>
    JSON.stringify({
      entity: 'event',
      event: 'payment_link.paid',
      payload: {
        payment_link: { entity: { id: 'plink_Test001', amount: inv.total_paise, amount_paid: inv.total_paise, status: 'paid', reference_id: inv.number } },
        payment: { entity: { id: eventPaymentId, amount: inv.total_paise, status: 'captured', created_at: Math.floor(clock.now().getTime() / 1000) } },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    });
  const sign = (body, secret = 'whsec-789') => createHmac('sha256', secret).update(body).digest('hex');
  const hook = new Browser(handle, '52.66.10.1');
  const deliver = (body, sig, eventId) =>
    hook.request('POST', '/webhooks/razorpay', { body: Buffer.from(body), headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, ...(eventId ? { 'x-razorpay-event-id': eventId } : {}) } });
  const body = payload();

  // Invalid: wrong secret, garbage, tampered body.
  res = await deliver(body, sign(body, 'not-the-secret'), 'evt_1');
  assert.equal(res.status, 400);
  res = await deliver(body, 'deadbeef', 'evt_1');
  assert.equal(res.status, 400);
  res = await deliver(body.replace(`"amount_paid":${inv.total_paise}`, '"amount_paid":1'), sign(body), 'evt_1');
  assert.equal(res.status, 400);
  assert.equal(invoicesOf(db, firm.id)[0].status, 'unpaid');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM webhook_events').get().n, 0, 'rejected deliveries are not recorded');

  // Valid.
  res = await deliver(body, sign(body), 'evt_1');
  assert.equal(res.status, 200);
  assert.equal(res.text, 'ok');
  let paid = invoicesOf(db, firm.id)[0];
  assert.equal(paid.status, 'paid');
  assert.equal(paid.paid_via, 'razorpay');
  assert.equal(paid.paid_ref, 'pay_Abc123');
  assert.equal(paid.paid_on, '2026-12-01');
  assert.equal(firmById(db, firm.id).plan, 'starter');

  // Replayed: same event id, and the same payment under a new event id.
  res = await deliver(body, sign(body), 'evt_1');
  assert.equal(res.status, 200);
  assert.equal(res.text, 'duplicate');
  res = await deliver(body, sign(body), 'evt_2');
  assert.equal(res.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'invoice.paid'").get().n, 1, 'marked paid exactly once');
  paid = invoicesOf(db, firm.id)[0];
  assert.equal(paid.paid_ref, 'pay_Abc123');

  // Unknown links and other events are acknowledged without effect.
  const other = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_Unknown', amount_paid: 100 } } } });
  res = await deliver(other, sign(other), 'evt_3');
  assert.equal(res.text, 'unmatched');

  // Without a webhook secret the endpoint refuses everything.
  config.razorpay.webhookSecret = '';
  res = await deliver(body, sign(body), 'evt_9');
  assert.equal(res.status, 503);
});

test('trial: one email 3 days before and one at expiry; read-only after; an unpaid plan choice expires with its period', async () => {
  registeredOperator();
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  await signup(handle);
  const f = firmByEmail(db, 'owner@shahgem.in');
  assert.equal(f.trial_ends_at, '2026-12-31T06:00:00.000Z');
  clock.set('2026-12-27T12:00:00Z');
  runDailyJobs(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template LIKE 'trial_%'").get().n, 0, 'nothing 3.75 days before');
  clock.set('2026-12-28T07:00:00Z');
  runDailyJobs(db);
  runDailyJobs(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'trial_ending'").get().n, 1);
  const msg = db.prepare("SELECT * FROM outbox WHERE template = 'trial_ending'").get();
  assert.equal(msg.recipient, 'owner@shahgem.in');
  assert.match(JSON.parse(msg.payload).link, /\/billing$/);
  clock.set('2026-12-31T07:00:00Z');
  runDailyJobs(db);
  runDailyJobs(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'trial_ended'").get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'trial_ending'").get().n, 1);

  const b = await login(handle, 'owner@shahgem.in');
  let res = await b.post('/clients/new', { legal_name: 'After Trial Traders' });
  assert.match(res.text, /free trial has ended/);
  // Choosing a plan alone does not reopen the account: the invoice must be paid.
  await b.post('/billing/choose', { plan: 'starter' });
  res = await b.post('/clients/new', { legal_name: 'After Trial Traders' });
  assert.match(res.text, /free trial has ended/);
  const inv = invoicesOf(db, f.id)[0];
  assert.equal(inv.period_end, '2027-01-31T18:30:00.000Z', 'chosen on 31 Dec: 1 day + all of January');

  // Not paid by the end of January: the choice expires, the invoice is void.
  clock.set('2027-02-01T00:30:00Z');
  runDailyJobs(db);
  assert.equal(invoicesOf(db, f.id)[0].status, 'void');
  assert.equal(firmById(db, f.id).pending_plan, null);
  assert.equal(firmById(db, f.id).plan, 'trial');
  assert.throws(() => billing.markPaid(db, inv.id, { ref: 'late', via: 'bank' }), /void/);
});

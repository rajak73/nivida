import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, fixture } from './helpers.js';
import { clock, fmtDate } from '../src/lib/dates.js';
import { makeGstin } from '../src/lib/gstin.js';

// Frozen "today": 14 Nov 2026, 12:00 IST. day(n) is a calendar date n days from it.
const NOW = '2026-11-14T06:30:00.000Z';
const day = (n) => new Date(Date.parse('2026-11-14T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const endOfDay = (d) => `${d}T18:29:59.000Z`;
const BUYER = 'Western Railway, Ministry of Railways';

afterEach(() => clock.set(null));

async function setup({ firm, email } = {}) {
  clock.set(NOW);
  const { db, handle } = makeApp();
  const b = await signup(handle, { firm, email });
  const res = await b.post('/clients/new', { legal_name: 'Patel Steel Works', gstin: makeGstin('24', 'ABCDE1234F'), contact_name: 'Mehul Patel', contact_phone: '9822222222' });
  assert.match(res.text, /Client added/);
  const clientId = db.prepare('SELECT id FROM clients ORDER BY id DESC').get().id;
  return { db, handle, b, clientId };
}

async function addContract(b, db, fields) {
  const res = await b.post('/contracts/new', fields);
  assert.match(res.text, /Contract added/, res.text.match(/notice error[^<]*<|role="alert">[^<]*/)?.[0] || '');
  return db.prepare('SELECT * FROM awards ORDER BY id DESC').get();
}

test('a contract from a won bid takes the client, buyer, bid number and the bid’s own payment days', async () => {
  const { db, handle, b, clientId } = await setup();
  let res = await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-furniture-multiitem.pdf') } });
  assert.match(res.text, /Bid read/);
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.post(`/bids/${bid.id}/clients`, { 'client_ids[]': [String(clientId)] });
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  await b.post(`/bids/${bid.id}/clients/${bc.id}/stage`, { stage: 'won' });
  res = await b.get(`/bids/${bid.id}/clients/${bc.id}`);
  assert.ok(res.text.includes(`/contracts/new?bid_client=${bc.id}`), 'won bid links to a new contract');

  res = await b.get(`/contracts/new?bid_client=${bc.id}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /GEM\/2026\/B\/7124695/, 'bid number shown');
  assert.match(res.text, /Patel Steel Works/, 'client shown');
  assert.ok(bid.buyer && res.text.includes(`name="buyer" value="${bid.buyer}"`), 'buyer prefilled from the bid');
  assert.match(res.text, /name="payment_days" value="45"/, 'payment days from the bid ("within 45 days of CRAC")');
  assert.match(res.text, /45 days, as stated in the bid/);
  assert.match(res.text, new RegExp(`name="bid_client_id" value="${bc.id}"`));

  res = await b.post('/contracts/new', { bid_client_id: bc.id, contract_no: 'GEMC-511687712345678', contract_date: day(-20), buyer: bid.buyer, value: '2,50,000', delivery_due: day(10), payment_days: '' });
  assert.match(res.text, /Contract added/);
  const a = db.prepare('SELECT * FROM awards').get();
  assert.equal(a.client_id, clientId);
  assert.equal(a.bid_client_id, bc.id);
  assert.equal(a.payment_days, 45, 'empty payment days falls back to the bid’s own days');
  assert.equal(a.value_paise, 25_000_000);
  assert.equal(a.status, 'awarded');
  assert.match(res.text, /GEM\/2026\/B\/7124695/, 'contract page links the bid');

  // A second contract for the same bid shows a warning on the form.
  res = await b.get(`/contracts/new?bid_client=${bc.id}`);
  assert.match(res.text, /Already recorded for this bid/);

  // From scratch: the default payment days come from config (10, GeM GTC).
  await addContract(b, db, { client_id: clientId, contract_no: 'GEMC-2', contract_date: day(-5), buyer: BUYER });
  assert.equal(db.prepare("SELECT payment_days FROM awards WHERE contract_no = 'GEMC-2'").get().payment_days, 10);
  res = await b.post('/contracts/new', { client_id: clientId, contract_no: 'gemc-2', contract_date: day(-5), buyer: BUYER });
  assert.equal(res.status, 400);
  assert.match(res.text, /already recorded/, 'contract numbers are unique per firm');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'contract.create'").get().n, 2);

  // Another firm cannot use this firm's bid or client.
  const other = await signup(handle, { firm: 'Other Firm', email: 'other@firm.in' });
  res = await other.get(`/contracts/new?bid_client=${bc.id}`);
  assert.equal(res.status, 404);
  res = await other.post('/contracts/new', { bid_client_id: bc.id, contract_no: 'GEMC-X', contract_date: day(-1), buyer: BUYER });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM awards').get().n, 2, 'no contract created from another firm’s bid');
});

test('dates are validated: no payment before CRAC, no CRAC before delivery, no future facts', async () => {
  const { db, b, clientId } = await setup();
  const base = { client_id: clientId, contract_no: 'GEMC-100', contract_date: day(-30), buyer: BUYER };
  const cases = [
    [{ delivered_on: day(1) }, /Delivery date \(.+\) cannot be in the future/],
    [{ crac_date: day(-5) }, /enter the delivery date first/],
    [{ delivered_on: day(-10), crac_date: day(-12) }, /CRAC date \(.+\) cannot be before the delivery date/],
    [{ delivered_on: day(-10), invoice_no: 'B-1', paid_on: day(-2) }, /Payment: enter the CRAC date first/],
    [{ delivered_on: day(-10), crac_date: day(-8), invoice_no: 'B-1', paid_on: day(-9) }, /Payment date \(.+\) cannot be before the CRAC date/],
    [{ delivered_on: day(-10), crac_date: day(-8), paid_on: day(-2) }, /invoice \(bill\) number first/],
    [{ delivered_on: day(-40) }, /Delivery date \(.+\) cannot be before the contract date/],
    [{ contract_date: '2026-02-30' }, /Contract date: choose a valid date/],
    [{ contract_date: '' }, /Enter the contract date/],
    [{ payment_days: '400' }, /Payment days/],
    [{ value: 'twelve lakh' }, /Contract value: enter an amount/],
    [{ paid_amount: '100' }, /enter the date the payment was received/],
    [{ invoice_amount: '100' }, /invoice \(bill\) number together/],
    [{ contract_no: 'x' }, /GeM contract number/],
    [{ notes: 'GeM password: Abc@12345' }, /do not store portal passwords/],
  ];
  for (const [extra, re] of cases) {
    const res = await b.post('/contracts/new', { ...base, ...extra });
    assert.equal(res.status, 400, `rejected: ${JSON.stringify(extra)}`);
    assert.match(res.text, re, `message for ${JSON.stringify(extra)}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM awards').get().n, 0);

  // The quick "next step" forms are validated against the stored dates too.
  const a = await addContract(b, db, base);
  let res = await b.post(`/contracts/${a.id}/update`, { paid_on: day(-1) });
  assert.match(res.text, /enter the CRAC date first/);
  res = await b.post(`/contracts/${a.id}/update`, { crac_date: day(-1) });
  assert.match(res.text, /enter the delivery date first/);
  assert.equal(db.prepare('SELECT status FROM awards WHERE id = ?').get(a.id).status, 'awarded', 'nothing changed');
  // The full edit form re-shows the values with the error.
  res = await b.post(`/contracts/${a.id}/edit`, { ...base, delivered_on: day(-3), crac_date: day(-4) });
  assert.equal(res.status, 400);
  assert.match(res.text, /cannot be before the delivery date/);
  assert.ok(res.text.includes(`value="${day(-3)}"`), 'entered values are kept');
});

test('status flow and deadlines: delivery, payment and ePBG reminders follow the dates and go when no longer relevant', async () => {
  const { db, b, clientId } = await setup();
  const a = await addContract(b, db, { client_id: clientId, contract_no: 'GEMC-300', contract_date: day(-10), buyer: BUYER, value: '1,18,000', delivery_due: day(5), epbg_due: day(4), payment_days: '30' });
  const dl = () => Object.fromEntries(db.prepare('SELECT kind, due_at FROM deadlines WHERE award_id = ?').all(a.id).map((r) => [r.kind, r.due_at]));
  const status = () => ({ ...db.prepare('SELECT status, payment_due FROM awards WHERE id = ?').get(a.id) });
  assert.deepEqual(dl(), { delivery: endOfDay(day(5)), epbg: endOfDay(day(4)) });
  const dlRow = db.prepare("SELECT * FROM deadlines WHERE award_id = ? AND kind = 'delivery'").get(a.id);
  assert.equal(dlRow.client_id, clientId);
  assert.match(dlRow.title, /Delivery due: GEMC-300 \(Patel Steel Works\)/);
  let res = await b.get('/deadlines');
  assert.ok(res.text.includes(`/contracts/${a.id}`), 'deadline links to the contract');

  res = await b.post(`/contracts/${a.id}/update`, { delivered_on: day(-1) });
  assert.match(res.text, /Status: Delivered/);
  assert.deepEqual(dl(), { epbg: endOfDay(day(4)) }, 'delivery reminder removed once delivered');

  res = await b.post(`/contracts/${a.id}/update`, { crac_date: day(0) });
  assert.deepEqual(status(), { status: 'crac', payment_due: day(30) }, 'payment due = CRAC + payment days');
  assert.equal(dl().payment, endOfDay(day(30)));

  res = await b.post(`/contracts/${a.id}/update`, { invoice_no: 'PSW/26-27/118', invoice_date: day(0), invoice_amount: '118000' });
  assert.equal(status().status, 'invoiced');

  // Changing the payment days moves the due date and the reminder.
  res = await b.post(`/contracts/${a.id}/update`, { payment_days: '10' });
  assert.equal(status().payment_due, day(10));
  assert.equal(dl().payment, endOfDay(day(10)));

  res = await b.post(`/contracts/${a.id}/update`, { paid_on: day(0) });
  assert.match(res.text, /Status: Paid/);
  assert.deepEqual(dl(), { epbg: endOfDay(day(4)) }, 'payment reminder removed once paid');

  // Clearing the payment brings the reminder back.
  await b.post(`/contracts/${a.id}/update`, { paid_on: '' });
  assert.equal(status().status, 'invoiced');
  assert.equal(dl().payment, endOfDay(day(10)));
  await b.post(`/contracts/${a.id}/update`, { paid_on: day(0) });

  res = await b.post(`/contracts/${a.id}/close`, {});
  assert.match(res.text, /Contract closed/);
  assert.equal(status().status, 'closed');
  assert.deepEqual(dl(), {}, 'a closed contract has no reminders');

  res = await b.post(`/contracts/${a.id}/reopen`);
  assert.equal(status().status, 'paid');
  res = await b.get(`/contracts/${a.id}/grievance`);
  assert.match(res.text, /paid on .+ There is nothing to raise/);
  assert.doesNotMatch(res.text, /draft-text/);
  assert.deepEqual(dl(), { epbg: endOfDay(day(4)) });

  // Closing an unpaid contract needs a reason, which goes into the notes.
  const u = await addContract(b, db, { client_id: clientId, contract_no: 'GEMC-301', contract_date: day(-3), buyer: BUYER, delivery_due: day(9) });
  res = await b.post(`/contracts/${u.id}/close`, { reason: '' });
  assert.match(res.text, /not paid yet/);
  res = await b.post(`/contracts/${u.id}/close`, { reason: 'Order cancelled by the buyer' });
  assert.match(db.prepare('SELECT notes FROM awards WHERE id = ?').get(u.id).notes, /Closed on .+: Order cancelled by the buyer/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deadlines WHERE award_id = ?').get(u.id).n, 0);
  res = await b.get(`/contracts/${u.id}`);
  assert.equal((res.text.match(/class="skipped"/g) || []).length, 4, 'steps never reached are shown as skipped, not done');
  assert.match(res.text, /class="current" aria-current="step"><span class="flow-name">Closed/);

  res = await b.post(`/contracts/${a.id}/delete`);
  assert.match(res.text, /Contract deleted/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM awards WHERE id = ?').get(a.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deadlines WHERE award_id = ?').get(a.id).n, 0);
  const actions = db.prepare("SELECT DISTINCT action FROM audit WHERE action LIKE 'contract.%'").all().map((r) => r.action).sort();
  assert.deepEqual(actions, ['contract.close', 'contract.create', 'contract.delete', 'contract.reopen', 'contract.update']);
});

test('ageing: filters, days overdue and outstanding totals', async () => {
  const { db, b, clientId } = await setup();
  const base = { client_id: clientId, buyer: BUYER };
  const overdue = await addContract(b, db, { ...base, contract_no: 'GEMC-A-OVERDUE', contract_date: day(-60), delivered_on: day(-35), crac_date: day(-30), invoice_no: 'B-1', invoice_date: day(-30), invoice_amount: '50,000', payment_days: '10' });
  await addContract(b, db, { ...base, contract_no: 'GEMC-B-DELIVERY', contract_date: day(-3), delivery_due: day(-1) });
  await addContract(b, db, { ...base, contract_no: 'GEMC-C-CRAC', contract_date: day(-20), delivered_on: day(-6) });
  await addContract(b, db, { ...base, contract_no: 'GEMC-D-DUE', contract_date: day(-20), delivered_on: day(-4), crac_date: day(-2), value: '20000', payment_days: '10' });
  await addContract(b, db, { ...base, contract_no: 'GEMC-E-PAID', contract_date: day(-50), delivered_on: day(-40), crac_date: day(-39), invoice_no: 'B-9', invoice_amount: '9000', payment_days: '10', paid_on: day(-20) });
  const names = (text) => ['A-OVERDUE', 'B-DELIVERY', 'C-CRAC', 'D-DUE', 'E-PAID'].filter((n) => text.includes(`GEMC-${n}`));

  let res = await b.get('/contracts?f=overdue');
  assert.deepEqual(names(res.text), ['A-OVERDUE']);
  assert.match(res.text, /20 days overdue/);
  res = await b.get('/contracts?f=delivery');
  assert.deepEqual(names(res.text), ['B-DELIVERY']);
  assert.match(res.text, /Delivery 1 day late/);
  res = await b.get('/contracts?f=crac');
  assert.deepEqual(names(res.text), ['C-CRAC']);
  assert.match(res.text, /delivered 6 days ago/);
  res = await b.get('/contracts?f=payment');
  assert.deepEqual(names(res.text), ['A-OVERDUE', 'D-DUE']);
  assert.match(res.text, /Outstanding in this list: <strong>₹70,000<\/strong>/);
  res = await b.get('/contracts?f=paid');
  assert.deepEqual(names(res.text), ['E-PAID']);
  assert.match(res.text, /9 days late/, 'paid 19 days after CRAC on 10-day terms');
  res = await b.get('/contracts');
  assert.deepEqual(names(res.text), ['A-OVERDUE', 'B-DELIVERY', 'C-CRAC', 'D-DUE', 'E-PAID']);
  assert.match(res.text, /stat-value">₹70,000<\/span><span class="stat-label">Outstanding from buyers/);
  assert.match(res.text, /stat-value">₹50,000<\/span><span class="stat-label">Overdue amount/);
  res = await b.get('/contracts?q=delivery');
  assert.deepEqual(names(res.text), ['B-DELIVERY'], 'search');

  res = await b.get('/dashboard');
  assert.match(res.text, /stat-value">1<\/span><span class="stat-label">Buyer payments overdue/, 'dashboard agrees');

  res = await b.get(`/contracts/${overdue.id}`);
  assert.match(res.text, /Payment is 20 days overdue/);
  assert.ok(res.text.includes(`/contracts/${overdue.id}/grievance`));

  // Time passes: the overdue count grows, and D falls overdue after its due date.
  clock.advanceDays(9);
  res = await b.get('/contracts?f=overdue');
  assert.deepEqual(names(res.text), ['A-OVERDUE', 'D-DUE']);
  assert.match(res.text, /29 days overdue/);
  assert.match(res.text, /1 day overdue/);
});

test('payment-delay help: a GeM incident and a CPGRAMS draft with the contract facts, never a legal claim', async () => {
  const { db, b, clientId } = await setup();
  const a = await addContract(b, db, {
    client_id: clientId,
    contract_no: 'GEMC-511687799887766',
    contract_date: day(-60),
    buyer: BUYER,
    buyer_contact: 'Sr. DMM, Mumbai Central, 022-2300 0000',
    value: '1,18,000',
    delivered_on: day(-35),
    crac_date: day(-30),
    invoice_no: 'PSW/26-27/0042',
    invoice_date: day(-29),
    invoice_amount: '1,18,000',
    payment_days: '10',
  });
  const res = await b.get(`/contracts/${a.id}/grievance`);
  assert.equal(res.status, 200);
  const t = res.text;
  for (const s of [
    'GEMC-511687799887766',
    BUYER,
    'Sr. DMM, Mumbai Central',
    'PSW/26-27/0042',
    'Rs. 1,18,000.00',
    fmtDate(day(-60)),
    fmtDate(day(-35)),
    fmtDate(day(-30)),
    fmtDate(day(-20)),
    'Days overdue as on',
    '20 days overdue',
    'Patel Steel Works',
    makeGstin('24', 'ABCDE1234F'),
    'Mehul Patel',
  ])
    assert.ok(t.includes(s), `draft includes ${s}`);
  assert.match(t, /GeM incident/);
  assert.match(t, /CPGRAMS/);
  assert.match(t, /pgportal\.gov\.in/);
  assert.match(t, /not a legal claim/);
  assert.match(t, /their own GeM login/);
  assert.match(t, /data-copy="/, 'copy buttons');
  assert.doesNotMatch(t, /legal notice/i);
  assert.doesNotMatch(t, /MSEFC|Facilitation Council/i);
  assert.doesNotMatch(t, /\bODR\b|online dispute/i);
  assert.doesNotMatch(t, /Samadhaan|MSMED|compound interest/i);

  // Before CRAC there is nothing to raise yet.
  const early = await addContract(b, db, { client_id: clientId, contract_no: 'GEMC-EARLY', contract_date: day(-3), buyer: BUYER });
  const res2 = await b.get(`/contracts/${early.id}/grievance`);
  assert.match(res2.text, /Record the CRAC date first/);
  assert.doesNotMatch(res2.text, /draft-text/);
});

test('firm isolation: another firm cannot see or change a contract', async () => {
  const { db, handle, b, clientId } = await setup();
  const a = await addContract(b, db, { client_id: clientId, contract_no: 'GEMC-SECRET-1', contract_date: day(-10), buyer: BUYER, delivery_due: day(3) });
  const other = await signup(handle, { firm: 'Firm B', email: 'b@firm.in' });
  for (const url of [`/contracts/${a.id}`, `/contracts/${a.id}/edit`, `/contracts/${a.id}/grievance`]) {
    const res = await other.get(url);
    assert.equal(res.status, 404, `${url} is hidden from another firm`);
  }
  let res = await other.get('/contracts');
  assert.doesNotMatch(res.text, /GEMC-SECRET-1/);
  await other.post(`/contracts/${a.id}/update`, { delivered_on: day(0) });
  await other.post(`/contracts/${a.id}/edit`, { contract_no: 'HACKED', contract_date: day(-1), buyer: 'x y' });
  await other.post(`/contracts/${a.id}/close`, { reason: 'gone' });
  await other.post(`/contracts/${a.id}/delete`);
  const after = db.prepare('SELECT * FROM awards WHERE id = ?').get(a.id);
  assert.equal(after.contract_no, 'GEMC-SECRET-1');
  assert.equal(after.delivered_on, null);
  assert.equal(after.status, 'awarded');
  // Nor create a contract for this firm's client.
  res = await other.post('/contracts/new', { client_id: clientId, contract_no: 'GEMC-B-1', contract_date: day(-1), buyer: BUYER });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM awards').get().n, 1);
  // Deadlines of firm A do not show for firm B.
  res = await other.get('/deadlines');
  assert.doesNotMatch(res.text, /GEMC-SECRET-1/);
});

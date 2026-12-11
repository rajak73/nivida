import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup } from './helpers.js';
import { clock } from '../src/lib/dates.js';
import { makeGstin } from '../src/lib/gstin.js';
import { rupeesInWords, upiLink } from '../src/services/clientbilling.js';

const NOW = '2026-11-14T06:30:00.000Z'; // 14 Nov 2026, 12:00 IST (FY 26-27)
const FIRM_GSTIN = makeGstin('24', 'AAAFS1234K'); // Gujarat
const GUJ = makeGstin('24', 'ABCDE1234F');
const MAH = makeGstin('27', 'PQRST6789L');

afterEach(() => clock.set(null));

const PROFILE = {
  name: 'Shah GeM Consultants',
  legal_name: 'Shah GeM Consultants LLP',
  gstin: FIRM_GSTIN,
  address: '12 Race Course Road, Rajkot 360001',
  phone: '9876543210',
  email: 'accounts@shahgem.in',
  upi_vpa: '',
  invoice_prefix: 'INV',
  fee_gst_rate_bp: '1800',
  sac_code: '998311',
};

async function profile(b, overrides = {}) {
  const res = await b.post('/settings/firm', { ...PROFILE, ...overrides });
  assert.match(res.text, /Firm profile saved/, res.text.match(/role="alert">[^<]*/)?.[0]);
}

async function client(b, db, fields) {
  const res = await b.post('/clients/new', fields);
  assert.match(res.text, /Client added/);
  return db.prepare('SELECT id FROM clients ORDER BY id DESC').get().id;
}

async function setup({ now = NOW, overrides = {}, email = 'owner@shahgem.in', firm = 'Shah GeM Consultants' } = {}) {
  clock.set(now);
  const { db, handle } = makeApp();
  const b = await signup(handle, { firm, email });
  await profile(b, { name: firm, ...overrides });
  const guj = await client(b, db, { legal_name: 'Patel Steel Works', gstin: GUJ });
  const mah = await client(b, db, { legal_name: 'Deshmukh Office Supplies', gstin: MAH });
  return { db, handle, b, guj, mah };
}

async function invoice(b, db, clientId, lines = [['Bid preparation fee', '10000.50'], ['Document vault upkeep (Nov)', '2,500']], extra = {}) {
  const res = await b.post('/invoices/new', { client_id: clientId, 'description[]': lines.map((l) => l[0]), 'amount[]': lines.map((l) => l[1]), 'bid_id[]': lines.map((l) => l[2] || ''), ...extra });
  assert.match(res.text, /Invoice .+ created/, res.text.match(/role="alert">[^<]*/)?.[0]);
  return { res, inv: db.prepare('SELECT * FROM firm_invoices ORDER BY id DESC').get() };
}

test('GST maths: CGST + SGST inside the state, IGST across states, and the issued invoice does not change later', async () => {
  const { db, b, guj, mah } = await setup();

  // Same state (Gujarat → Gujarat): CGST 9% + SGST 9% per line, each rounded.
  const { res, inv } = await invoice(b, db, guj);
  assert.equal(inv.number, 'INV/26-27/0001');
  assert.equal(inv.invoice_date, '2026-11-14');
  assert.equal(inv.taxable_paise, 1_250_050);
  assert.equal(inv.cgst_paise, 90_005 + 22_500);
  assert.equal(inv.sgst_paise, 90_005 + 22_500);
  assert.equal(inv.igst_paise, 0);
  assert.equal(inv.total_paise, 1_475_060);
  assert.deepEqual(JSON.parse(inv.lines).map((l) => [l.description, l.amount_paise, l.cgst_paise]), [
    ['Bid preparation fee', 1_000_050, 90_005],
    ['Document vault upkeep (Nov)', 250_000, 22_500],
  ]);
  let t = res.text;
  assert.match(t, /<h1 class="inv-title">Tax Invoice<\/h1>/);
  for (const s of ['INV/26-27/0001', 'Shah GeM Consultants LLP', '12 Race Course Road', FIRM_GSTIN, GUJ, 'Patel Steel Works', '998311', 'CGST @ 9%', 'SGST @ 9%', '₹14,750.60', 'Gujarat (24)'])
    assert.ok(t.includes(s), `invoice shows ${s}`);
  assert.match(t, /Rupees Fourteen Thousand Seven Hundred Fifty and Sixty Paise Only/);
  assert.doesNotMatch(t, /IGST @/);
  assert.doesNotMatch(t, /Nivida/, 'the printed invoice carries only the firm brand');

  // Other state (Gujarat → Maharashtra): IGST 18%.
  const { res: r2, inv: i2 } = await invoice(b, db, mah);
  assert.equal(i2.number, 'INV/26-27/0002');
  assert.equal(i2.igst_paise, 180_009 + 45_000);
  assert.equal(i2.cgst_paise + i2.sgst_paise, 0);
  assert.equal(i2.total_paise, 1_250_050 + 225_009);
  assert.match(r2.text, /IGST @ 18%/);
  assert.match(r2.text, /Maharashtra \(27\)/);
  assert.doesNotMatch(r2.text, /CGST @/);

  // GST rate 0% with a GSTIN → Bill of Supply, no tax.
  await profile(b, { fee_gst_rate_bp: '0' });
  const { res: r3, inv: i3 } = await invoice(b, db, guj, [['Advisory fee', '5000']]);
  assert.equal(i3.total_paise, 500_000);
  assert.equal(i3.cgst_paise + i3.sgst_paise + i3.igst_paise, 0);
  assert.match(r3.text, /<h1 class="inv-title">Bill of Supply<\/h1>/);
  assert.ok(r3.text.includes(FIRM_GSTIN), 'a bill of supply still shows the supplier GSTIN');

  // The first invoice is printed as issued, even after the profile changed.
  t = (await b.get(`/invoices/${inv.id}`)).text;
  assert.match(t, /<h1 class="inv-title">Tax Invoice<\/h1>/);
  assert.match(t, /CGST @ 9%/);

  // A registered firm cannot bill a client whose state is unknown (CGST/SGST vs IGST would be a guess).
  await profile(b);
  const nostate = await client(b, db, { legal_name: 'Unknown State Traders' });
  let res4 = await b.get(`/invoices/new?client=${nostate}`);
  assert.match(res4.text, /Set the state \(or GSTIN\) of Unknown State Traders/);
  res4 = await b.post('/invoices/new', { client_id: nostate, 'description[]': ['Fee'], 'amount[]': ['1000'], 'bid_id[]': [''] });
  assert.equal(res4.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM firm_invoices').get().n, 3);

  // Line validation keeps what was typed.
  res4 = await b.post('/invoices/new', { client_id: guj, 'description[]': ['Fee', ''], 'amount[]': ['', '200'], 'bid_id[]': ['', ''] });
  assert.equal(res4.status, 400);
  assert.match(res4.text, /Line 1: enter both a description and an amount/);
  res4 = await b.post('/invoices/new', { client_id: guj, 'description[]': ['Fee'], 'amount[]': ['-5'], 'bid_id[]': [''] });
  assert.match(res4.text, /Line 1: enter the amount in rupees/);
  res4 = await b.post('/invoices/new', { client_id: guj, 'description[]': [''], 'amount[]': [''], 'bid_id[]': [''] });
  assert.match(res4.text, /Add at least one line/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'invoice.create'").get().n, 3);
});

test('a firm without a GSTIN issues a plain "Invoice" with no tax and no GSTIN printed', async () => {
  clock.set(NOW);
  const { db, handle } = makeApp();
  const b = await signup(handle, { firm: 'Mehta Tender Services', email: 'mehta@tender.in' });
  await profile(b, { name: 'Mehta Tender Services', legal_name: 'Rahul Mehta', gstin: '', state_code: '24' });
  const guj = await client(b, db, { legal_name: 'Patel Steel Works', gstin: GUJ });
  let res = await b.get(`/invoices/new?client=${guj}`);
  assert.match(res.text, /your firm has no GSTIN/);
  const { res: r, inv } = await invoice(b, db, guj, [['Bid fee', '7,500']]);
  assert.equal(inv.taxable_paise, 750_000);
  assert.equal(inv.total_paise, 750_000);
  assert.equal(inv.cgst_paise + inv.sgst_paise + inv.igst_paise, 0);
  assert.match(r.text, /<h1 class="inv-title">Invoice<\/h1>/);
  assert.doesNotMatch(r.text, /Tax Invoice|Bill of Supply|CGST|IGST/);
  assert.equal((r.text.match(/GSTIN:/g) || []).length, 1, 'only the client GSTIN is printed');
  assert.match(r.text, /not registered under GST/);
  assert.match(r.text, /Rupees Seven Thousand Five Hundred Only/);
});

test('numbering: sequential per firm and per Indian financial year (IST), voids keep their number', async () => {
  const { db, handle, b, guj } = await setup({ now: '2027-03-30T06:30:00.000Z' });
  const num = async (extra) => (await invoice(b, db, guj, [['Fee', '1000']], extra)).inv.number;
  assert.equal(await num(), 'INV/26-27/0001');
  assert.equal(await num(), 'INV/26-27/0002');
  clock.set('2027-03-31T18:00:00.000Z'); // 23:30 IST, 31 March: still FY 2026-27
  assert.equal(await num(), 'INV/26-27/0003');
  clock.set('2027-03-31T19:00:00.000Z'); // 00:30 IST, 1 April: FY 2027-28 starts
  const first = await invoice(b, db, guj, [['Fee', '1000']]);
  assert.equal(first.inv.number, 'INV/27-28/0001');
  assert.equal(first.inv.invoice_date, '2027-04-01');

  // A void invoice keeps its number; the next one does not reuse it.
  let res = await b.post(`/invoices/${first.inv.id}/void`, { reason: 'Wrong client' });
  assert.match(res.text, /is void/);
  assert.equal(await num(), 'INV/27-28/0002');

  // Dates cannot go backwards (numbers must run in date order) or into the future.
  res = await b.post('/invoices/new', { client_id: guj, invoice_date: '2027-03-31', 'description[]': ['Fee'], 'amount[]': ['1000'], 'bid_id[]': [''] });
  assert.equal(res.status, 400);
  assert.match(res.text, /cannot be before your last invoice/);
  res = await b.post('/invoices/new', { client_id: guj, invoice_date: '2027-04-02', 'description[]': ['Fee'], 'amount[]': ['1000'], 'bid_id[]': [''] });
  assert.match(res.text, /cannot be in the future/);

  // A new prefix carries on the year's sequence.
  await profile(b, { invoice_prefix: 'SGC' });
  assert.equal(await num(), 'SGC/27-28/0003');
  assert.equal(db.prepare('SELECT invoice_seq FROM firms WHERE id = 1').get().invoice_seq, 3);

  // Numbers are per firm: another firm starts at 0001.
  const other = await signup(handle, { firm: 'Other Firm', email: 'other@firm.in' });
  await profile(other, { name: 'Other Firm', gstin: makeGstin('24', 'ZZZZZ9999Z') });
  const oc = await client(other, db, { legal_name: 'Other Seller', gstin: makeGstin('24', 'QWERT1234Y') });
  const o = await invoice(other, db, oc, [['Fee', '1000']]);
  assert.equal(o.inv.number, 'INV/27-28/0001');
  const nums = db.prepare('SELECT firm_id, number FROM firm_invoices').all();
  assert.equal(new Set(nums.map((n) => `${n.firm_id}:${n.number}`)).size, nums.length);
});

test('UPI QR to the firm’s own UPI ID, only when the firm set one and only while unpaid', async () => {
  const { db, b, guj } = await setup();
  const { inv } = await invoice(b, db, guj);
  let t = (await b.get(`/invoices/${inv.id}`)).text;
  assert.doesNotMatch(t, /<svg class="qr"/);
  assert.doesNotMatch(t, /upi:\/\//);
  assert.match(t, /Add your UPI ID/);

  await profile(b, { upi_vpa: 'shahgem@okhdfcbank' });
  t = (await b.get(`/invoices/${inv.id}`)).text;
  assert.match(t, /<svg class="qr"[^>]*aria-label="UPI QR code to pay invoice INV\/26-27\/0001"/);
  assert.ok(t.includes('upi://pay?pa=shahgem@okhdfcbank&amp;pn=Shah%20GeM%20Consultants%20LLP&amp;am=14750.60&amp;cu=INR&amp;tn=INV%2F26-27%2F0001'), 'upi:// link');
  assert.match(t, /UPI ID: <strong>shahgem@okhdfcbank<\/strong>/);
  assert.equal(
    upiLink({ upi_vpa: 'shahgem@okhdfcbank', name: 'Shah', legal_name: 'Shah GeM Consultants LLP' }, { total_paise: 100005, number: 'INV/26-27/0009' }),
    'upi://pay?pa=shahgem@okhdfcbank&pn=Shah%20GeM%20Consultants%20LLP&am=1000.05&cu=INR&tn=INV%2F26-27%2F0009',
  );
  assert.doesNotMatch(t, /Nivida/);

  await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-14', paid_ref: '432198765432' });
  t = (await b.get(`/invoices/${inv.id}`)).text;
  assert.doesNotMatch(t, /<svg class="qr"/, 'no QR on a paid invoice');
  assert.match(t, /PAID on 14 Nov 2026 · Ref\. 432198765432/, 'a 12-digit UPI reference is kept as is');
});

test('mark paid, mark unpaid and void, with clear errors', async () => {
  const { db, b, guj } = await setup();
  const { inv } = await invoice(b, db, guj);
  const row = () => ({ ...db.prepare('SELECT status, paid_on, paid_ref, number FROM firm_invoices WHERE id = ?').get(inv.id) });
  let res = await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-15' });
  assert.match(res.text, /cannot be in the future/);
  res = await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-13' });
  assert.match(res.text, /cannot be before the invoice date/);
  res = await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-14', paid_ref: 'OTP 482913' });
  assert.match(res.text, /do not store passwords or OTPs/);
  assert.equal(row().status, 'unpaid');

  res = await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-14', paid_ref: 'NEFT HDFCN52026111412345' });
  assert.match(res.text, /marked paid/);
  assert.deepEqual(row(), { status: 'paid', paid_on: '2026-11-14', paid_ref: 'NEFT HDFCN52026111412345', number: 'INV/26-27/0001' });
  res = await b.post(`/invoices/${inv.id}/void`, { reason: 'Wrong amount' });
  assert.match(res.text, /is paid\. Mark it unpaid first/);
  res = await b.post(`/invoices/${inv.id}/unpaid`);
  assert.match(res.text, /marked unpaid/);
  assert.deepEqual(row(), { status: 'unpaid', paid_on: null, paid_ref: null, number: 'INV/26-27/0001' });

  res = await b.post(`/invoices/${inv.id}/void`, { reason: '' });
  assert.match(res.text, /Say why the invoice is void/);
  res = await b.post(`/invoices/${inv.id}/void`, { reason: 'Wrong amount, re-issued as 0002' });
  assert.match(res.text, /is void\. It keeps its number/);
  assert.equal(row().status, 'void');
  assert.equal(row().number, 'INV/26-27/0001');
  assert.match(res.text, /VOID — Wrong amount, re-issued as 0002/);
  res = await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-14' });
  assert.match(res.text, /void invoice cannot be paid/);

  let list = await b.get('/invoices?status=void');
  assert.match(list.text, /INV\/26-27\/0001/);
  list = await b.get('/invoices?status=unpaid');
  assert.doesNotMatch(list.text, /INV\/26-27\/0001/);
  const actions = db.prepare("SELECT action FROM audit WHERE action LIKE 'invoice.%' ORDER BY id").all().map((r) => r.action);
  assert.deepEqual(actions, ['invoice.create', 'invoice.paid', 'invoice.unpaid', 'invoice.void']);
});

test('lines can link to a bid of that client only, and the client statement adds up', async () => {
  const { db, b, guj, mah } = await setup();
  const now = new Date().toISOString();
  const bidId = Number(db.prepare("INSERT INTO bids (firm_id, bid_number, title, status, current_version, created_at, updated_at) VALUES (1, 'GEM/2026/B/1111111', 'Office chairs', 'open', 1, ?, ?)").run(now, now).lastInsertRowid);
  db.prepare("INSERT INTO bid_clients (bid_id, client_id, stage, created_at, updated_at) VALUES (?, ?, 'won', ?, ?)").run(bidId, guj, now, now);
  let res = await b.get(`/invoices/new?client=${guj}`);
  assert.match(res.text, /GEM\/2026\/B\/1111111/, 'the client’s bids are offered');
  res = await b.post('/invoices/new', { client_id: mah, 'description[]': ['Success fee'], 'amount[]': ['10000'], 'bid_id[]': [String(bidId)] });
  assert.equal(res.status, 400);
  assert.match(res.text, /not one of Deshmukh Office Supplies/);

  const a = await invoice(b, db, guj, [['Success fee on order', '20000', String(bidId)]]);
  assert.match(a.res.text, /Bid GEM\/2026\/B\/1111111/);
  assert.equal(JSON.parse(a.inv.lines)[0].bid_id, bidId);
  const c = await invoice(b, db, guj, [['Monthly retainer', '5000']]);
  const v = await invoice(b, db, guj, [['Duplicate', '999']]);
  await b.post(`/invoices/${a.inv.id}/paid`, { paid_on: '2026-11-14', paid_ref: 'UPI 432198765432' });
  await b.post(`/invoices/${v.inv.id}/void`, { reason: 'Duplicate' });
  await invoice(b, db, mah, [['Other client', '1000']]);

  res = await b.get(`/clients/${guj}/statement`);
  assert.equal(res.status, 200);
  const t = res.text;
  assert.match(t, /Statement of account/);
  assert.match(t, /Patel Steel Works/);
  assert.doesNotMatch(t, /Deshmukh/);
  assert.match(t, /Payment received for <a href="\/invoices\/\d+">INV\/26-27\/0001<\/a> · Ref\. UPI 432198765432/);
  assert.match(t, /void, ₹1,178.82 not counted/);
  assert.match(t, /Total billed<\/th><td class="num">₹29,500<\/td>/);
  assert.match(t, /Total received<\/th><td class="num">₹23,600<\/td>/);
  assert.match(t, /Outstanding<\/th><td class="num">₹5,900<\/td>/);
  assert.equal(c.inv.total_paise, 590_000);
  assert.doesNotMatch(t, /Nivida/);
});

test('CSV export for the accountant, and other firms see nothing', async () => {
  const { db, handle, b, guj, mah } = await setup();
  const { inv } = await invoice(b, db, guj);
  await invoice(b, db, mah, [['Fee', '1000']]);
  await b.post(`/invoices/${inv.id}/paid`, { paid_on: '2026-11-14', paid_ref: '=HYPERLINK("x")' });

  let res = await b.get('/invoices.csv');
  assert.equal(res.status, 200);
  assert.match(res.headers['Content-Type'], /text\/csv/);
  assert.match(res.headers['Content-Disposition'], /attachment; filename="invoices-2026-11-14\.csv"/);
  const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], 'Invoice no,Invoice date,Client,Client GSTIN,Place of supply,Description,SAC,Taxable value,CGST,SGST/UTGST,IGST,Total,Status,Paid on,Payment reference');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], `INV/26-27/0001,2026-11-14,Patel Steel Works,${GUJ},24-Gujarat,Bid preparation fee; Document vault upkeep (Nov),998311,12500.5,1125.05,1125.05,0,14750.6,paid,2026-11-14,"'=HYPERLINK(""x"")"`);
  assert.equal(lines[2], `INV/26-27/0002,2026-11-14,Deshmukh Office Supplies,${MAH},27-Maharashtra,Fee,998311,1000,0,0,180,1180,unpaid,,`);
  res = await b.get('/invoices.csv?status=unpaid');
  assert.equal(res.text.trim().split('\r\n').length, 2);

  // Firm isolation.
  const other = await signup(handle, { firm: 'Firm B', email: 'b@firm.in' });
  for (const url of [`/invoices/${inv.id}`, `/clients/${guj}/statement`, `/invoices/new?client=${guj}`]) {
    const r = await other.get(url);
    assert.equal(r.status, 404, `${url} is hidden from another firm`);
  }
  res = await other.get('/invoices');
  assert.doesNotMatch(res.text, /INV\/26-27\/000/);
  res = await other.get('/invoices.csv');
  assert.equal(res.text.trim().split('\r\n').length, 1, 'only the header');
  await other.post(`/invoices/${inv.id}/unpaid`);
  await other.post(`/invoices/${inv.id}/void`, { reason: 'not mine' });
  assert.equal(db.prepare('SELECT status FROM firm_invoices WHERE id = ?').get(inv.id).status, 'paid');
  await other.post('/invoices/new', { client_id: guj, 'description[]': ['x fee'], 'amount[]': ['10'], 'bid_id[]': [''] });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM firm_invoices').get().n, 2);
});

test('amounts in words use the Indian system', () => {
  assert.equal(rupeesInWords(0), 'Rupees Zero Only');
  assert.equal(rupeesInWords(100), 'Rupees One Only');
  assert.equal(rupeesInWords(1_18_000_00), 'Rupees One Lakh Eighteen Thousand Only');
  assert.equal(rupeesInWords(12_34_56_789_05), 'Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Five Paise Only');
  assert.equal(rupeesInWords(1_000_00_00_000_00), 'Rupees One Thousand Crore Only');
});

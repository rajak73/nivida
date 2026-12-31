// The three switches (client list, contracts, invoices) are off by default. With them off, a bid needs only
// a free-text label: sign-up to checklist, corrigendum compare and the deadline list work with no client record.
import './env-trial.js';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, fixture } from './helpers.js';
import { config, featureOn, productionConfigProblems } from '../src/config.js';
import { clock } from '../src/lib/dates.js';
import { gemBid } from './pdfgen.js';

const saved = { ...config.features };
afterEach(() => {
  Object.assign(config.features, saved);
  clock.set(null);
});

const pdf = (data, name = 'bid.pdf') => ({ file: { name, type: 'application/pdf', data } });
const count = (db, table) => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;

test('the three switches are off by default, and contracts or invoices need the client list', () => {
  assert.deepEqual(config.features, { contracts: false, invoices: false, clientList: false, noteFirmDetails: false });
  assert.equal(featureOn('clientList'), false);
  assert.equal(featureOn('contracts'), false);
  assert.equal(featureOn('invoices'), false);
  // Contracts and invoices are kept per client: on their own they stay off, and the start-up check says why.
  config.features.contracts = true;
  assert.equal(featureOn('contracts'), false);
  assert.ok(productionConfigProblems(config).some((p) => /FEATURE_CONTRACTS is on but FEATURE_CLIENT_LIST is off/.test(p)));
  config.features.clientList = true;
  assert.equal(featureOn('contracts'), true);
  assert.equal(featureOn('invoices'), false);
});

test('a new account goes from sign-up to a checklist without typing any client detail', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);

  // The dashboard and the menu do not mention the switched-off parts.
  let res = await b.get('/dashboard');
  assert.equal(res.status, 200);
  assert.match(res.text, /Upload a bid you have already filed/);
  for (const path of ['/clients', '/contracts', '/invoices']) assert.ok(!res.text.includes(`href="${path}`), `no link to ${path} on the dashboard`);
  assert.doesNotMatch(res.text, /Add your first seller client|Unpaid client invoices|Buyer payments overdue|Expiring documents/);

  // The upload screen asks for the PDF and, optionally, a label. Nothing about a client.
  res = await b.get('/bids/new');
  assert.match(res.text, /Label for this bid \(optional\)/);

  res = await b.upload('/bids/new', {}, pdf(fixture('gem-2026-goods-oem.pdf')));
  assert.match(res.text, /Bid read\. Here is its checklist\. Every line starts at Check\./);
  const bid = db.prepare('SELECT * FROM bids').get();
  assert.equal(bid.client_label, null);
  assert.match(res.text, /Checklist for Client A/);
  assert.doesNotMatch(res.text, /Clients on this bid|Check all clients|Add a seller client/);

  // Every line is at Check, has its form, and cites a page.
  const lines = res.text.split('<li class="check-item ').slice(1);
  assert.ok(lines.length >= 5, `the checklist has lines (${lines.length})`);
  for (const l of lines) {
    assert.ok(l.startsWith('m-check"'), 'a line starts at Check');
    assert.match(l, /class="cite/, 'a line cites its page');
    assert.match(l, /name="mark" value="go"/);
    assert.match(l, /name="mark" value="no_go"/);
  }
  for (const title of ['Eligibility', 'Turnover', 'Past experience', 'EMD', 'Documents to upload', 'Buyer’s special terms']) assert.ok(res.text.includes(`${title} <span class="muted">(`), `section ${title}`);

  // No client record of any kind was made.
  for (const t of ['clients', 'bid_clients', 'consents', 'documents']) assert.equal(count(db, t), 0, `${t} stays empty`);

  // The bid list shows the label.
  res = await b.get('/bids');
  assert.match(res.text, /Client A/);
  assert.match(res.text, /Not marked yet/);
  assert.match(res.text, /Label and marks/);
});

test('lines are marked Go or No-go by the user, and the label is free text', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', { label: 'Chair bid for Client B' }, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();
  assert.equal(bid.client_label, 'Chair bid for Client B');

  let res = await b.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'go', note: 'CA certificate seen' });
  assert.match(res.text, /Mark saved/);
  res = await b.post(`/bids/${bid.id}/marks`, { req_key: 'emd', mark: 'no_go', note: '' });
  assert.match(res.text, /Checklist for Chair bid for Client B/);
  assert.match(res.text, /<li class="check-item m-go" id="line-turnover">/);
  assert.match(res.text, /<li class="check-item m-no_go" id="line-emd">/);
  assert.match(res.text, /CA certificate seen/);
  assert.match(res.text, /1 Go · \d+ Check · 1 No-go/);

  // A mark that is not one of the three, or on a line that is not there, is refused.
  res = await b.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'maybe' });
  assert.match(res.text, /Choose Go, Check or No-go/);
  res = await b.post(`/bids/${bid.id}/marks`, { req_key: 'no-such-line', mark: 'go' });
  assert.match(res.text, /not on the current version/);
  assert.equal(count(db, 'bid_marks'), 2);

  // The label can be changed, and cleared back to the default.
  res = await b.post(`/bids/${bid.id}/label`, { label: 'Client C' });
  assert.match(res.text, /Checklist for Client C/);
  res = await b.post(`/bids/${bid.id}/label`, { label: '' });
  assert.match(res.text, /Checklist for Client A/);

  res = await b.get('/bids');
  assert.match(res.text, /1 Go/);
  assert.match(res.text, /1 No-go/);

  // Another firm cannot mark this bid.
  const other = await signup(handle, { firm: 'Other Firm', email: 'other@firm.in' });
  res = await other.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'no_go' });
  assert.equal(db.prepare("SELECT mark FROM bid_marks WHERE req_key = 'turnover'").get().mark, 'go');
});

test('corrigendum compare and the deadline list work with no client record', async () => {
  clock.set('2099-01-05T06:00:00Z');
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();
  assert.equal(bid.bid_number, 'GEM/2099/B/1000001');

  // The bid's dates are on the deadline list.
  let res = await b.get('/deadlines');
  assert.equal(res.status, 200);
  assert.match(res.text, /GEM\/2099\/B\/1000001/);
  assert.doesNotMatch(res.text, /kind=doc_expiry|kind=payment/, 'no tabs for the switched-off parts');
  const before = db.prepare("SELECT due_at FROM deadlines WHERE bid_id = ? AND kind = 'bid_end'").get(bid.id).due_at;

  await b.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'go' });
  await b.post(`/bids/${bid.id}/marks`, { req_key: 'emd', mark: 'go' });

  // The amended bid: a later closing date and a higher turnover.
  res = await b.upload(`/bids/${bid.id}/versions`, {}, pdf(gemBid({ end: '27-01-2099 15:00:00', open: '27-01-2099 15:30:00', turnover: '25 Lakh (s)' }), 'corrigendum.pdf'));
  assert.match(res.text, /What changed/);
  assert.match(res.text, /Your marks on lines that changed went back to Check/);
  assert.match(res.text, /27-01-2099/);
  assert.doesNotMatch(res.text, /Every client/);

  const after = db.prepare("SELECT due_at FROM deadlines WHERE bid_id = ? AND kind = 'bid_end'").get(bid.id).due_at;
  assert.notEqual(after, before, 'the closing date on the deadline list moved');
  assert.match(after, /^2099-01-27/);

  // The mark on the changed line went back to Check and says why; the unchanged line kept its mark.
  res = await b.get(`/bids/${bid.id}`);
  assert.match(res.text, /<li class="check-item m-check" id="line-turnover">/);
  assert.match(res.text, /Your earlier mark \(Go\) was cleared: this line changed in the newer files\./);
  assert.match(res.text, /<li class="check-item m-go" id="line-emd">/);
  assert.equal(count(db, 'clients'), 0);
  assert.equal(count(db, 'bid_clients'), 0);
});

test('switched-off pages answer "not found", and switching a part on brings it back with its data', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();

  for (const path of ['/clients', '/clients/new', '/contracts', '/invoices', '/invoices.csv', '/prices', '/documents/1/file']) {
    const res = await b.get(path);
    assert.equal(res.status, 404, `${path} is switched off`);
  }
  // A write to a switched-off part changes nothing.
  await b.post('/clients/new', { legal_name: 'Should Not Be Stored', contact_phone: '9812345678' });
  await b.post(`/bids/${bid.id}/check-all`);
  assert.equal(count(db, 'clients'), 0);
  assert.equal(count(db, 'bid_clients'), 0);

  // The client list comes back when its switch is turned on; contracts and invoices stay off until theirs is.
  config.features.clientList = true;
  let res = await b.get('/clients');
  assert.equal(res.status, 200);
  res = await b.get('/dashboard');
  assert.ok(res.text.includes('href="/clients"'));
  assert.ok(!res.text.includes('href="/contracts"'));
  assert.ok(!res.text.includes('href="/invoices"'));
  assert.equal((await b.get('/contracts')).status, 404);
  assert.equal((await b.get('/invoices')).status, 404);
  res = await b.get(`/bids/${bid.id}`);
  assert.match(res.text, /Clients on this bid/);

  config.features.contracts = true;
  config.features.invoices = true;
  assert.equal((await b.get('/contracts')).status, 200);
  assert.equal((await b.get('/invoices')).status, 200);

  // Switching back off hides the pages again and deletes nothing: the bid, its label and its marks are still there.
  await b.post('/clients/new', { legal_name: 'Kept Client Works', contact_phone: '9812345678' });
  assert.equal(count(db, 'clients'), 1);
  Object.assign(config.features, { contracts: false, invoices: false, clientList: false });
  assert.equal((await b.get('/clients')).status, 404);
  assert.equal(count(db, 'clients'), 1, 'stored data is kept while a part is off');
  res = await b.get(`/bids/${bid.id}`);
  assert.match(res.text, /Checklist for Client A/);
});

test('saving the firm profile with the invoice fields hidden keeps their stored values', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  db.prepare("UPDATE firms SET upi_vpa = 'firm@okbank', invoice_prefix = 'SGC', brand_note = 'Old line', address = 'Old address'").run();
  let res = await b.get('/settings');
  assert.match(res.text, /Firm name \(shown on client notes\)/);
  assert.match(res.text, /Phone \(shown on client notes\)/);
  assert.doesNotMatch(res.text, /UPI ID|Invoice number prefix|SAC code|GSTIN/);
  res = await b.post('/settings/firm', { name: 'Shah GeM Consultants', phone: '9876500000', email: 'desk@shahgem.in' });
  assert.match(res.text, /Firm profile saved/);
  const firm = db.prepare('SELECT * FROM firms').get();
  assert.equal(firm.upi_vpa, 'firm@okbank');
  assert.equal(firm.invoice_prefix, 'SGC');
  assert.equal(firm.brand_note, 'Old line');
  assert.equal(firm.address, 'Old address');
  assert.match(firm.phone, /9876500000$/);
});

test('with the switches off, no page a firm can reach links to a switched-off or broken page', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, pdf(fixture('gem-2026-goods-oem.pdf')));
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const second = db.prepare("SELECT id FROM bids WHERE bid_number = 'GEM/2099/B/1000001'").get().id;
  await b.upload(`/bids/${second}/versions`, {}, pdf(gemBid({ turnover: '25 Lakh (s)' })));
  await b.post(`/bids/${second}/marks`, { req_key: 'emd', mark: 'go' });

  const SKIP = /^\/(logout|static\/|favicon)|\/source$|\.csv$|\/export$|^\/lang\//;
  const seen = new Set();
  const queue = ['/dashboard', '/bids', '/deadlines', '/billing', '/settings', '/settings?tab=team', '/settings?tab=me', '/settings?tab=refer', '/notifications'];
  const bad = [];
  while (queue.length && seen.size < 300) {
    const path = queue.shift().split('#')[0];
    if (seen.has(path) || SKIP.test(path)) continue;
    seen.add(path);
    const res = await b.get(path);
    if (res.status >= 400 || /Something went wrong/.test(res.text)) bad.push(`${path} -> ${res.status}`);
    for (const m of res.text.matchAll(/href="(\/[^"]*)"/g)) queue.push(m[1].replace(/&amp;/g, '&'));
  }
  assert.deepEqual(bad, []);
  assert.ok(seen.size > 12, `crawled ${seen.size} pages`);
  assert.deepEqual([...seen].filter((p) => /^\/(clients|contracts|invoices|prices|documents)\b/.test(p)), [], 'nothing links to a switched-off part');
});

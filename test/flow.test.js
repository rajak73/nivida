import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, Browser, signup, giveConsent, fixture } from './helpers.js';
import { makeGstin } from '../src/lib/gstin.js';
import { clock } from '../src/lib/dates.js';
import { categoryMatch } from '../src/services/bids.js';

test('a consultant signs up, adds a seller, gets consent, fills the vault, uploads a bid and checks the client', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  let res = await b.get('/dashboard');
  assert.equal(res.status, 200);
  assert.match(res.text, /Get set up/);

  // Add a seller client (small manufacturer with Udyam).
  res = await b.post('/clients/new', {
    legal_name: 'Shree Ganesh Furniture Works',
    gstin: makeGstin('24', 'ABCDE1234F'),
    udyam_no: 'UDYAM-GJ-01-0123456',
    mse_class: 'small',
    biz_type: 'manufacturer',
    contact_phone: '9812345678',
    incorporated_on: '2015-04-01',
    lang: 'gu',
  });
  assert.match(res.text, /Client added/);
  const clientId = Number(res.headers?.Location?.match(/\d+/)?.[0] || db.prepare('SELECT id FROM clients').get().id);
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  assert.equal(client.pan_masked, '******234F', 'PAN keeps only the last 4 characters');
  assert.equal(client.is_oem, 1);

  // Documents are refused until the seller consents.
  res = await b.upload(`/clients/${clientId}/documents`, { doc_type: 'iso_9001', title: 'ISO 9001', expires_on: '2027-12-31' }, {});
  assert.match(res.text, /not given consent/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM documents').get().n, 0);

  const { manage } = await giveConsent(db, handle, b, clientId, { vault: '1', price_memory: '1' });
  assert.ok(manage, 'seller gets a manage link');
  const c = db.prepare("SELECT granted FROM consents WHERE client_id = ? AND purpose = 'vault' AND withdrawn_at IS NULL").get(clientId);
  assert.equal(c.granted, 1);

  // Fill the vault.
  const pdf = fixture('gem-2024-consultancy.pdf');
  for (const [doc_type, title, expires_on] of [
    ['udyam_certificate', 'Udyam certificate', ''],
    ['ca_turnover_certificate', 'CA turnover certificate FY23-26', ''],
    ['oem_turnover_certificate', 'OEM turnover', ''],
    ['iso_9001', 'ISO 9001:2015', '2025-01-31'],
    ['experience_certificate', 'Completion certificate — CPWD', ''],
  ]) {
    res = await b.upload(`/clients/${clientId}/documents`, { doc_type, title, expires_on }, doc_type === 'iso_9001' ? { file: { name: 'iso.pdf', type: 'application/pdf', data: pdf } } : {});
    assert.match(res.text, /Document added/, `adds ${doc_type}`);
  }
  res = await b.post(`/clients/${clientId}/turnover`, { 'fy[]': ['2025-26', '2024-25', '2023-24', '2022-23'], 'amount[]': ['20000000', '18000000', '15000000', ''] });
  assert.match(res.text, /Turnover saved/);

  // Upload a real GeM bid (goods, OEM authorisation, ISO, BIS, EMD).
  res = await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-goods-oem.pdf') } });
  assert.match(res.text, /Bid read/, res.text.slice(0, 300));
  const bid = db.prepare('SELECT * FROM bids').get();
  assert.equal(bid.bid_number, 'GEM/2026/B/7348943');
  assert.ok(bid.bid_end_at);
  assert.match(res.text, /ISO 9001 certificate/);
  assert.match(res.text, /p\.10 · ATC 10/);
  assert.equal(db.prepare('SELECT analyses FROM usage').get().analyses, 1, 'one analysis metered');

  // Check every client.
  res = await b.post(`/bids/${bid.id}/check-all`);
  assert.match(res.text, /Checked 1 client/);
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  const check = JSON.parse(bc.check_result);
  const byKey = Object.fromEntries(check.items.map((i) => [i.key, i]));
  assert.equal(byKey['doc:iso_9001'].status, 'expired', 'ISO expired before bid end');
  assert.equal(byKey['doc:oem_authorization'].status, 'na', 'OEM does not need its own authorisation');
  assert.equal(byKey.emd.status, 'exempt', 'small manufacturer with Udyam is EMD-exempt');
  assert.equal(bc.verdict, 'no_go');

  // Client page, override, report in Gujarati.
  res = await b.get(`/bids/${bid.id}/clients/${bc.id}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Expired on 2025-01-31/);
  res = await b.post(`/bids/${bid.id}/clients/${bc.id}/override`, { req_key: 'doc:iso_9001', status: 'met', note: 'renewal uploaded on portal' });
  const after = JSON.parse(db.prepare('SELECT check_result FROM bid_clients').get().check_result);
  assert.equal(after.items.find((i) => i.key === 'doc:iso_9001').status, 'met');
  res = await b.get(`/bids/${bid.id}/clients/${bc.id}/report`);
  assert.equal(res.status, 200);
  assert.match(res.text, /બિડ તૈયારી રિપોર્ટ/, 'report in the client language (Gujarati)');
  assert.match(res.text, /Shah GeM Consultants/, 'report carries the consultant firm name');
  assert.doesNotMatch(res.text, /Nivida/, 'report is white-label');

  // Uploading the same bid again does not meter a second analysis.
  res = await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-goods-oem.pdf') } });
  assert.match(res.text, /already have this exact bid/);
  assert.equal(db.prepare('SELECT analyses FROM usage').get().analyses, 1);

  // Deadlines exist for the bid.
  const kinds = db.prepare('SELECT kind FROM deadlines WHERE bid_id = ?').all(bid.id).map((r) => r.kind);
  assert.ok(kinds.includes('bid_end'));

  // Seller withdraws vault consent from their own link: files are deleted.
  const seller = new Browser(handle, '10.9.9.8');
  await seller.get(`/consent/manage/${manage}`);
  res = await seller.post(`/consent/manage/${manage}/withdraw`, { purpose: 'vault' });
  assert.match(res.text, /Consent withdrawn/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM documents WHERE deleted_at IS NULL').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM files WHERE firm_id IS NOT NULL').get().n, 0);
});

test('firms cannot see each other’s clients, documents or bids', async () => {
  const { db, handle } = makeApp();
  const a = await signup(handle, { firm: 'Firm A', email: 'a@firm.in' });
  const bFirm = await signup(handle, { firm: 'Firm B', email: 'b@firm.in' });
  await a.post('/clients/new', { legal_name: 'Seller of A', contact_phone: '9811111111' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, a, clientId);
  await a.upload(`/clients/${clientId}/documents`, { doc_type: 'gst_certificate', title: 'GST' }, { file: { name: 'g.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  const docId = db.prepare('SELECT id FROM documents').get().id;
  await a.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  const bidId = db.prepare('SELECT id FROM bids').get().id;

  for (const url of [`/clients/${clientId}`, `/documents/${docId}/file`, `/bids/${bidId}`, `/bids/${bidId}/source`, `/clients/${clientId}/export`]) {
    const res = await bFirm.get(url);
    assert.equal(res.status, 404, `${url} is hidden from another firm`);
  }
  const res = await bFirm.post(`/documents/${docId}/delete`);
  assert.notEqual(db.prepare('SELECT deleted_at FROM documents WHERE id = ?').get(docId).deleted_at ? 1 : 0, 1, 'cannot delete');
  assert.ok(res.status === 200 || res.status === 404);
});

test('security: CSRF, origin check, portal passwords refused, Aadhaar masked', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  // Missing CSRF token
  let res = await b.request('POST', '/clients/new', { body: Buffer.from('legal_name=X'), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:3000' } });
  assert.equal(res.status, 403);
  // Cross-site origin
  res = await b.request('POST', '/clients/new', { body: Buffer.from(`_csrf=${b.csrf}&legal_name=X`), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
  // Notes with a GeM password are refused
  res = await b.post('/clients/new', { legal_name: 'Seller Two', notes: 'GeM password: Abc@12345' });
  assert.match(res.text, /do not store portal passwords/);
  // Aadhaar numbers are masked
  res = await b.post('/clients/new', { legal_name: 'Seller Three', notes: 'Proprietor Aadhaar 2345 6789 0123' });
  assert.match(db.prepare("SELECT notes FROM clients WHERE legal_name = 'Seller Three'").get().notes, /XXXX XXXX 0123/);
  // Security headers
  res = await b.get('/dashboard');
  assert.match(res.headers['Content-Security-Policy'], /default-src 'self'/);
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
});

test('importing documents by CSV re-checks the bids the client is on', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Patel Steel Works', contact_phone: '9822222222' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId);
  await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-goods-oem.pdf') } });
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.post(`/bids/${bid.id}/check-all`);
  const iso = () => JSON.parse(db.prepare('SELECT check_result FROM bid_clients').get().check_result).items.find((i) => i.key === 'doc:iso_9001').status;
  assert.equal(iso(), 'missing');
  const csv = 'client_gstin,client_name,doc_type,title,ref_no,issued_on,expires_on\n,Patel Steel Works,iso_9001,ISO 9001:2015,,2025-01-01,2030-12-31\n';
  await b.upload('/clients/import', {}, { file: { name: 'docs.csv', type: 'text/csv', data: Buffer.from(csv) } });
  assert.equal(iso(), 'met');
});

test('the same-bid conflict warning starts when two clients are being prepared, not on "Check all clients"', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  for (const legal_name of ['Patel Steel Works', 'Shah Traders']) await b.post('/clients/new', { legal_name });
  await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  const bid = db.prepare('SELECT * FROM bids').get();
  let res = await b.post(`/bids/${bid.id}/check-all`);
  assert.doesNotMatch(res.text, /They compete with each other/);
  for (const { id } of db.prepare('SELECT id FROM bid_clients').all()) await b.post(`/bids/${bid.id}/clients/${id}/stage`, { stage: 'preparing' });
  res = await b.get(`/bids/${bid.id}`);
  assert.match(res.text, /2 of your clients are on this bid/);
});

test('client categories: a bid offers to check the clients that match, a client lists the open bids that match', async () => {
  assert.deepEqual(categoryMatch('Office chairs, AMC of computers', 'Office Chair (V3)'), ['office', 'chair']);
  clock.set('2024-11-25T06:00:00.000Z'); // the consultancy bid is still open
  try {
    const { db, handle } = makeApp();
    const b = await signup(handle);
    await b.post('/clients/new', { legal_name: 'Mehta Advisory', categories: 'management consultancy, DPR preparation' });
    await b.post('/clients/new', { legal_name: 'Shah Manpower', categories: 'manpower outsourcing' });
    await b.post('/clients/new', { legal_name: 'Patel Steel Works' });
    await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
    const bid = db.prepare('SELECT * FROM bids').get();
    const [mehta, shah] = ['Mehta Advisory', 'Shah Manpower'].map((n) => db.prepare('SELECT id FROM clients WHERE legal_name = ?').get(n).id);

    let res = await b.get(`/clients/${mehta}?tab=bids`);
    assert.match(res.text, /Open bids matching this client/);
    assert.ok(res.text.includes(bid.bid_number));
    assert.doesNotMatch((await b.get(`/clients/${shah}?tab=bids`)).text, /Open bids matching/, 'manpower does not match consultancy');

    res = await b.get(`/bids/${bid.id}`);
    assert.match(res.text, /Check matching clients \(1\)/);
    assert.match(res.text, /Mehta Advisory \(management, consultancy, dpr, preparation\)/);
    const ids = [...res.text.matchAll(/<input type="hidden" name="client_ids\[\]" value="(\d+)">/g)].map((m) => Number(m[1]));
    assert.deepEqual(ids, [mehta]);
    await b.post(`/bids/${bid.id}/clients`, { 'client_ids[]': ids });
    assert.deepEqual(db.prepare('SELECT client_id FROM bid_clients').all().map((r) => r.client_id), [mehta]);
    assert.doesNotMatch((await b.get(`/clients/${mehta}?tab=bids`)).text, /Open bids matching/, 'already on the bid');
  } finally {
    clock.set(null);
  }
});

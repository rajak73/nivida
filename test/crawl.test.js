import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, Browser, signup, giveConsent, fixture } from './helpers.js';
import { createAdmin } from '../src/services/accounts.js';
import { makeGstin } from '../src/lib/gstin.js';

const SKIP = /^\/(logout|static\/|favicon)|\/file$|\/source$|\.csv$|\/export$|^\/lang\//;

async function crawl(b, start, max = 400) {
  const seen = new Set();
  const queue = [...start];
  const errors = [];
  while (queue.length && seen.size < max) {
    const url = queue.shift();
    const path = url.split('#')[0];
    if (seen.has(path) || SKIP.test(path)) continue;
    seen.add(path);
    const res = await b.get(path);
    if (res.status >= 500 || /Something went wrong/.test(res.text)) errors.push(`${path} -> ${res.status}`);
    for (const m of res.text.matchAll(/href="(\/[^"]*)"/g)) {
      const href = m[1].replace(/&amp;/g, '&');
      if (!seen.has(href.split('#')[0]) && !SKIP.test(href)) queue.push(href);
    }
  }
  return { seen, errors };
}

test('every page a firm can reach renders without a server error', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/settings/firm', { name: 'Shah GeM Consultants', legal_name: 'Shah GeM Consultants LLP', gstin: makeGstin('24', 'AAQFS1234K'), state_code: '24', upi_vpa: 'shahgem@okhdfcbank', invoice_prefix: 'SGC', fee_gst_rate_bp: '1800', sac_code: '998311' });
  await b.post('/clients/new', { legal_name: 'Shree Ganesh Furniture Works', gstin: makeGstin('24', 'ABCPG1234F'), udyam_no: 'UDYAM-GJ-01-0012345', mse_class: 'small', biz_type: 'manufacturer', contact_phone: '9825011111', lang: 'hi' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1', whatsapp: '1', price_memory: '1' });
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'iso_9001', title: 'ISO 9001', expires_on: '2027-03-31' }, { file: { name: 'iso.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  await b.post(`/clients/${clientId}/turnover`, { 'fy[]': ['2025-26', '2024-25', '2023-24'], 'amount[]': ['9000000', '8000000', '7000000'] });
  await b.post(`/clients/${clientId}/experience`, { buyer: 'CPWD', start_date: '2023-04-01', end_date: '2026-03-31', value: '1500000' });
  for (const f of ['gem-2026-goods-oem.pdf', 'gem-2026-furniture-multiitem.pdf']) await b.upload('/bids/new', {}, { file: { name: f, type: 'application/pdf', data: fixture(f) } });
  const bidIds = db.prepare('SELECT id FROM bids').all().map((r) => r.id);
  for (const id of bidIds) await b.post(`/bids/${id}/check-all`);
  await b.upload(`/bids/${bidIds[0]}/attachments`, { label: 'Buyer ATC' }, { file: { name: 'atc.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  const bc = db.prepare('SELECT id, bid_id FROM bid_clients').get();
  await b.post(`/bids/${bc.bid_id}/clients/${bc.id}/stage`, { stage: 'won' });
  await b.post(`/bids/${bc.bid_id}/clients/${bc.id}/result`, { rank: '1', l1: '100000', own: '100000' });
  await b.get(`/contracts/new?bid_client=${bc.id}`);
  const before = db.prepare('SELECT COUNT(*) n FROM awards').get().n;
  // Create a contract and an invoice through whatever form fields the pages expose.
  const cform = b.last.text.match(/<form method="post" action="(\/contracts[^"]*)"/);
  if (cform) await b.post(cform[1], { bid_client_id: String(bc.id), client_id: String(clientId), contract_no: 'GEMC-511687712345678', contract_date: '2026-10-01', buyer: 'Indian Army', value: '250000', delivery_due: '2026-10-30' });
  assert.ok(db.prepare('SELECT COUNT(*) n FROM awards').get().n >= before);
  await b.get(`/invoices/new?client=${clientId}`);
  const iform = b.last.text.match(/<form method="post" action="(\/invoices[^"]*)"/);
  assert.ok(iform, 'invoice form found');
  await b.post(iform[1], { client_id: String(clientId), invoice_date: new Date().toISOString().slice(0, 10), 'description[]': ['Bid preparation fee'], 'amount[]': ['5000'] });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM firm_invoices').get().n, 1, 'invoice created');

  const { seen, errors } = await crawl(b, ['/dashboard', '/bids', '/clients', '/deadlines', '/contracts', '/invoices', '/billing', '/settings', '/settings?tab=team', '/settings?tab=me', '/settings?tab=refer', '/notifications', '/prices', `/clients/${clientId}?tab=documents`, `/clients/${clientId}?tab=track`, `/clients/${clientId}?tab=bids`, `/clients/${clientId}/statement`]);
  console.log("CRAWL", seen.size, "pages; awards", db.prepare("SELECT COUNT(*) n FROM awards").get().n, "invoices", db.prepare("SELECT COUNT(*) n FROM firm_invoices").get().n, [...seen].filter((s) => /contracts\/\d|invoices\/\d/.test(s)).join(" "));
  assert.deepEqual(errors, [], `server errors:\n${errors.join('\n')}`);
  assert.ok(seen.size > 30, `crawled ${seen.size} pages`);
});

test('every admin page renders, and public pages work logged out', async () => {
  const { db, handle } = makeApp();
  const firm = await signup(handle);
  await firm.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  const bidId = db.prepare('SELECT id FROM bids').get().id;
  await firm.post(`/bids/${bidId}/feedback`, { kind: 'missed', note: 'ATC 4 asks for an NSIC certificate' });
  createAdmin(db, 'ops@nivida.test', 'admin-pass-123456');
  const admin = new Browser(handle, '10.0.0.9');
  await admin.get('/login');
  const res = await admin.post('/login', { email: 'ops@nivida.test', password: 'admin-pass-123456' });
  assert.match(res.text, /Overview|Firms/);
  const { errors } = await crawl(admin, ['/admin', '/admin/firms', '/admin/invoices', '/admin/feedback', '/admin/outbox', '/admin/audit']);
  assert.deepEqual(errors, [], `admin errors:\n${errors.join('\n')}`);

  const anon = new Browser(handle, '10.0.0.10');
  for (const p of ['/', '/pricing', '/terms', '/privacy', '/grievance', '/login', '/signup', '/forgot', '/robots.txt', '/healthz']) {
    const r = await anon.get(p);
    assert.equal(r.status, 200, p);
  }
  assert.equal((await anon.get('/dashboard', { follow: false })).status, 303, 'login required');
  assert.equal((await anon.get('/nope')).status, 404);
});

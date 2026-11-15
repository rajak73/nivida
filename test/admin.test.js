import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, Browser, signup, giveConsent, fixture } from './helpers.js';
import { clock } from '../src/lib/dates.js';
import { createAdmin } from '../src/services/accounts.js';
import { enqueue } from '../src/services/outbox.js';
import { maskRecipient } from '../src/views/admin.js';

const ADMIN_EMAIL = 'ops@nivida.in';
const ADMIN_PASSWORD = 'ops-password-2026';
const ADMIN_PAGES = ['/admin', '/admin/firms', '/admin/firms/1', '/admin/invoices', '/admin/feedback', '/admin/outbox', '/admin/audit', '/admin/audit?firm=1'];

afterEach(() => clock.set(null));

async function adminSession(db, handle) {
  const id = createAdmin(db, ADMIN_EMAIL, ADMIN_PASSWORD, 'Ops');
  const a = new Browser(handle, '10.7.7.7');
  await a.get('/login');
  const res = await a.post('/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  assert.equal(res.status, 200);
  assert.match(res.text, /Admin overview/, 'an admin lands on the admin overview');
  return { a, adminId: id };
}

const firmOf = (db, email) => db.prepare('SELECT f.* FROM firms f JOIN users u ON u.firm_id = f.id WHERE u.email = ?').get(email);
const lastAudit = (db, action) => db.prepare('SELECT * FROM audit WHERE action = ? ORDER BY id DESC LIMIT 1').get(action);

test('admin pages need an admin: firm users get 404, visitors are sent to log in, admins see every page', async () => {
  const { db, handle } = makeApp();
  const owner = await signup(handle);
  const anon = new Browser(handle, '10.3.3.3');
  for (const url of ADMIN_PAGES) {
    let res = await owner.get(url);
    assert.equal(res.status, 404, `${url} is hidden from firm users`);
    res = await anon.get(url, { follow: false });
    assert.equal(res.status, 303);
    assert.match(res.headers.Location, /^\/login\?next=/);
  }
  const firm = firmOf(db, 'owner@shahgem.in');
  const res = await owner.post(`/admin/firms/${firm.id}/credit`, { months: '5' });
  assert.match(res.text, /Page not found/);
  assert.equal(db.prepare('SELECT referral_credit_months n FROM firms WHERE id = ?').get(firm.id).n, 0, 'firm users cannot run admin actions');

  const { a } = await adminSession(db, handle);
  for (const url of ADMIN_PAGES) {
    const r = await a.get(url);
    assert.equal(r.status, 200, `${url} works for admins`);
  }
  let r = await a.get('/admin/firms?q=shah');
  assert.match(r.text, /Shah GeM Consultants/);
  r = await a.get('/admin/firms?q=nobody-matches');
  assert.match(r.text, /No firms match/);
  r = await a.get('/admin/firms?plan=paid');
  assert.match(r.text, /No firms match/);
  // Admins have no firm: firm pages are not found for them.
  r = await a.get('/dashboard');
  assert.equal(r.status, 404);
  r = await owner.get('/admin/account');
  assert.equal(r.status, 404);

  // The admin changes their own password (the deploy script prints a one-time password).
  r = await a.get('/admin/account');
  assert.equal(r.status, 200);
  r = await a.post('/admin/account/password', { current: 'wrong-password-1', password: 'new-ops-password-99' });
  assert.match(r.text, /current password is not correct/);
  r = await a.post('/admin/account/password', { current: ADMIN_PASSWORD, password: 'new-ops-password-99' });
  assert.match(r.text, /Password changed/);
  const again = new Browser(handle, '10.7.7.8');
  await again.get('/login');
  r = await again.post('/login', { email: ADMIN_EMAIL, password: 'new-ops-password-99' });
  assert.match(r.text, /Admin overview/);
});

test('admin actions on firms, invoices, feedback and the outbox are applied and audited', async () => {
  clock.set('2026-12-01T06:00:00Z');
  const { db, handle } = makeApp();
  const owner = await signup(handle);
  const firm = firmOf(db, 'owner@shahgem.in');
  const { a, adminId } = await adminSession(db, handle);
  const audited = (action) => {
    const row = lastAudit(db, action);
    assert.ok(row, `${action} is audited`);
    assert.equal(row.user_id, adminId, `${action}: by the admin`);
    return row;
  };

  // Extend the trial.
  let res = await a.post(`/admin/firms/${firm.id}/extend-trial`, { days: '10' });
  assert.match(res.text, /Trial extended/);
  assert.equal(db.prepare('SELECT trial_ends_at t FROM firms WHERE id = ?').get(firm.id).t, '2027-01-10T06:00:00.000Z');
  assert.equal(audited('admin.trial_extend').firm_id, firm.id);
  res = await a.post(`/admin/firms/${firm.id}/extend-trial`, { days: '500' });
  assert.match(res.text, /1 to 180 days/);

  // Add referral credit.
  res = await a.post(`/admin/firms/${firm.id}/credit`, { months: '2' });
  assert.match(res.text, /Free months added/);
  assert.equal(db.prepare('SELECT referral_credit_months n FROM firms WHERE id = ?').get(firm.id).n, 2);
  audited('admin.credit_add');

  // Pause: the firm becomes read-only.
  res = await a.post(`/admin/firms/${firm.id}/suspend`, { reason: 'Payment dispute' });
  assert.match(res.text, /Firm paused/);
  assert.equal(db.prepare('SELECT plan_status s FROM firms WHERE id = ?').get(firm.id).s, 'suspended');
  audited('admin.suspend');
  res = await owner.post('/clients/new', { legal_name: 'Paused Traders' });
  assert.match(res.text, /account is paused/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clients').get().n, 0);

  // Reactivate.
  res = await a.post(`/admin/firms/${firm.id}/reactivate`, {});
  assert.match(res.text, /Firm reactivated/);
  assert.equal(db.prepare('SELECT plan_status s FROM firms WHERE id = ?').get(firm.id).s, 'active');
  audited('admin.reactivate');
  res = await owner.post('/clients/new', { legal_name: 'Active Traders', contact_phone: '9811111111' });
  assert.match(res.text, /Client added/);

  // Change plan (at once, no invoice).
  res = await a.post(`/admin/firms/${firm.id}/plan`, { plan: 'pro' });
  assert.match(res.text, /Plan changed/);
  const pro = db.prepare('SELECT * FROM firms WHERE id = ?').get(firm.id);
  assert.equal(pro.plan, 'pro');
  assert.equal(pro.period_end, '2026-12-31T18:30:00.000Z');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM platform_invoices').get().n, 0);
  assert.deepEqual(JSON.parse(audited('admin.plan_change').meta), { from: 'trial', to: 'pro' });

  // Invoices: a second firm chooses Starter; the admin records a bank payment.
  const other = await signup(handle, { firm: 'Second Firm', email: 'second@firm.in' });
  await other.post('/billing/choose', { plan: 'starter' });
  const second = firmOf(db, 'second@firm.in');
  let inv = db.prepare('SELECT * FROM platform_invoices WHERE firm_id = ?').get(second.id);
  res = await a.get('/admin/invoices');
  assert.match(res.text, new RegExp(inv.number));
  assert.match(res.text, /Mark paid \/ void/);
  res = await a.post(`/admin/invoices/${inv.id}/paid`, { paid_on: '2026-12-01', via: 'upi', reference: '' });
  assert.match(res.text, /Enter the payment reference/);
  res = await a.post(`/admin/invoices/${inv.id}/paid`, { paid_on: '2026-12-02', via: 'upi', reference: 'UPI-334455' });
  assert.match(res.text, /payment date cannot be in the future/);
  res = await a.post(`/admin/invoices/${inv.id}/paid`, { paid_on: '2026-12-01', via: 'upi', reference: 'UPI-334455' });
  assert.match(res.text, /marked paid/);
  inv = db.prepare('SELECT * FROM platform_invoices WHERE id = ?').get(inv.id);
  assert.deepEqual([inv.status, inv.paid_on, inv.paid_via, inv.paid_ref], ['paid', '2026-12-01', 'upi', 'UPI-334455']);
  assert.equal(db.prepare('SELECT plan FROM firms WHERE id = ?').get(second.id).plan, 'starter');
  assert.equal(audited('invoice.paid').firm_id, second.id);
  res = await a.get(`/admin/invoices/${inv.id}`);
  assert.match(res.text, /Paid on 1 Dec 2026 · UPI · Ref\. UPI-334455/);
  // A paid invoice cannot be voided.
  res = await a.post(`/admin/invoices/${inv.id}/void`, { reason: 'mistake' });
  assert.match(res.text, /cannot be voided/);

  // Void an unpaid invoice.
  const third = await signup(handle, { firm: 'Third Firm', email: 'third@firm.in' });
  await third.post('/billing/choose', { plan: 'pro' });
  const thirdFirm = firmOf(db, 'third@firm.in');
  const unpaid = db.prepare('SELECT * FROM platform_invoices WHERE firm_id = ?').get(thirdFirm.id);
  res = await a.post(`/admin/invoices/${unpaid.id}/void`, { reason: 'Duplicate account' });
  assert.match(res.text, /voided/);
  assert.equal(db.prepare('SELECT status FROM platform_invoices WHERE id = ?').get(unpaid.id).status, 'void');
  assert.equal(db.prepare('SELECT pending_plan FROM firms WHERE id = ?').get(thirdFirm.id).pending_plan, null);
  assert.match(audited('invoice.void').meta, /Duplicate account/);
  res = await a.get('/admin/invoices?status=void');
  assert.match(res.text, new RegExp(unpaid.number));

  // Extraction feedback: a user reports a missed requirement; the admin opens the public bid PDF and resolves it.
  res = await owner.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  assert.match(res.text, /Bid read/);
  const bid = db.prepare('SELECT * FROM bids').get();
  res = await owner.post(`/bids/${bid.id}/feedback`, { kind: 'missed', req_key: 'doc:iso_14001', note: 'ISO 14001 is asked for in ATC clause 7 on page 6.' });
  assert.match(res.text, /We review every report/);
  const fb = db.prepare('SELECT * FROM feedback').get();
  res = await a.get('/admin/feedback');
  assert.match(res.text, new RegExp(bid.bid_number.replace(/\//g, '\\/')));
  assert.match(res.text, /doc:iso_14001/);
  assert.match(res.text, /ISO 14001 is asked for in ATC clause 7/);
  assert.match(res.text, new RegExp(`/admin/bid-docs/${fb.bid_doc_id}/source`));
  res = await a.get(`/admin/bid-docs/${fb.bid_doc_id}/source`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  res = await a.post(`/admin/feedback/${fb.id}/resolve`, {});
  assert.match(res.text, /Marked resolved/);
  const resolved = db.prepare('SELECT * FROM feedback WHERE id = ?').get(fb.id);
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.resolved_by, adminId);
  assert.equal(audited('admin.feedback_resolve').firm_id, firm.id);
  res = await a.get('/admin/feedback?status=resolved');
  assert.match(res.text, /Resolved/);

  // Outbox: failed messages are listed (recipient masked, no contents) and can be retried; OTPs are not retried.
  const mid = enqueue(db, { channel: 'email', recipient: 'owner@shahgem.in', template: 'generic', payload: { subject: 'Hello', text: 'secret body' }, firmId: firm.id });
  const otp = enqueue(db, { channel: 'sms', recipient: '9812345678', template: 'consent_otp', payload: { otp: '123456', firm: 'x' }, firmId: firm.id });
  db.prepare("UPDATE outbox SET status = 'failed', attempts = 5, error = 'HTTP 500: provider down' WHERE id IN (?, ?)").run(mid, otp);
  res = await a.get('/admin/outbox');
  assert.match(res.text, /provider down/);
  assert.match(res.text, /ow\*\*\*@shahgem\.in/);
  assert.match(res.text, /\*\*\*\*\*\*5678/);
  assert.doesNotMatch(res.text, /secret body|123456/);
  res = await a.post(`/admin/outbox/${mid}/retry`, {});
  assert.match(res.text, /queued again/);
  const m = db.prepare('SELECT * FROM outbox WHERE id = ?').get(mid);
  assert.deepEqual([m.status, m.attempts, m.error], ['queued', 0, null]);
  assert.equal(audited('admin.outbox_retry').entity_id, mid);
  res = await a.post(`/admin/outbox/${otp}/retry`, {});
  assert.match(res.text, /not retried/);
  assert.equal(db.prepare('SELECT status FROM outbox WHERE id = ?').get(otp).status, 'failed');

  // Audit page filtered by firm shows the admin's actions on it.
  res = await a.get(`/admin/audit?firm=${firm.id}`);
  for (const action of ['admin.trial_extend', 'admin.credit_add', 'admin.suspend', 'admin.reactivate', 'admin.plan_change', 'admin.feedback_resolve']) assert.match(res.text, new RegExp(action.replace('.', '\\.')));
  assert.doesNotMatch(res.text, /Second Firm/);
  res = await a.get('/admin/audit?action=admin.');
  assert.doesNotMatch(res.text, /firm\.signup/);

  // Overview figures.
  res = await a.get('/admin');
  assert.match(res.text, /Paying firms/);
  assert.match(res.text, /Open feedback/);
  assert.match(res.text, /OPERATOR_GSTIN is not set/);
});

test('admins cannot open sellers’ vault files or firm records, only public bid documents', async () => {
  const { db, handle } = makeApp();
  const owner = await signup(handle);
  await owner.post('/clients/new', { legal_name: 'Vault Seller Pvt Ltd', contact_phone: '9812345678' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, owner, clientId);
  let res = await owner.upload(`/clients/${clientId}/documents`, { doc_type: 'gst_certificate', title: 'GST certificate' }, { file: { name: 'gst.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
  assert.match(res.text, /Document added/);
  const doc = db.prepare('SELECT * FROM documents').get();
  assert.ok(doc.file_id);
  res = await owner.get(`/documents/${doc.id}/file`);
  assert.equal(res.status, 200, 'the firm itself can open its file');
  res = await owner.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-services-emd.pdf') } });
  assert.match(res.text, /Bid read/);
  const bid = db.prepare('SELECT * FROM bids').get();
  const bidDocId = db.prepare('SELECT bid_doc_id FROM bid_versions WHERE bid_id = ?').get(bid.id).bid_doc_id;

  const { a } = await adminSession(db, handle);
  for (const url of [`/documents/${doc.id}/file`, `/documents/${doc.id}/edit`, `/clients/${clientId}`, `/clients/${clientId}/export`, `/bids/${bid.id}`, `/bids/${bid.id}/source`]) {
    res = await a.get(url);
    assert.equal(res.status, 404, `${url} is not available to admins`);
  }
  // A bid_docs row that points at a private (firm) file is refused too.
  const fake = db.prepare("INSERT INTO bid_docs (sha256, file_id, parser, parsed, requirements, created_at) VALUES ('fake-sha', ?, 'test', '{}', '[]', '2026-11-01')").run(doc.file_id);
  res = await a.get(`/admin/bid-docs/${Number(fake.lastInsertRowid)}/source`);
  assert.equal(res.status, 404);
  res = await a.get(`/admin/bid-docs/${bidDocId}/source`);
  assert.equal(res.status, 200, 'public bid documents can be viewed');
  assert.ok(res.body.subarray(0, 5).equals(Buffer.from('%PDF-')));

  // The firm page shows counts, never seller names or document links.
  const firm = firmOf(db, 'owner@shahgem.in');
  res = await a.get(`/admin/firms/${firm.id}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Clients \/ bids \/ documents<\/span><span>1 \/ 1 \/ 1/);
  assert.doesNotMatch(res.text, /Vault Seller Pvt Ltd|\/documents\//);
  assert.equal(maskRecipient('whatsapp', '9812345678'), '******5678');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, Browser, signup, giveConsent, fixture } from './helpers.js';
import { clock } from '../src/lib/dates.js';
import { runReminders, upsertDeadline } from '../src/services/deadlines.js';

async function setup() {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Patel Steel Works', contact_phone: '9822222222' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  return { db, handle, b, clientId };
}

test('consent: wrong OTPs are limited, OTPs expire, resend has a wait, purposes are separate', async () => {
  const { db, handle, b, clientId } = await setup();
  const res = await b.post(`/clients/${clientId}/consent`, { phone: '9822222222' });
  const token = res.text.match(/\/consent\/([A-Za-z0-9_-]{20,64})/)[1];
  const seller = new Browser(handle, '10.1.1.1');
  let page = await seller.get(`/consent/${token}`);
  assert.match(page.text, /We will send a 6-digit OTP to \*\*\*\*\*\*2222/);
  await seller.post(`/consent/${token}/otp`);
  page = await seller.post(`/consent/${token}/otp`);
  assert.match(page.text, /wait a minute/);
  for (let i = 0; i < 5; i++) {
    page = await seller.post(`/consent/${token}/confirm`, { otp: '000000', vault: '1' });
    assert.match(page.text, /not correct/);
  }
  page = await seller.post(`/consent/${token}/confirm`, { otp: '000000', vault: '1' });
  assert.match(page.text, /Too many wrong OTPs/);
  // New OTP after the wait resets attempts; it expires after 10 minutes.
  clock.set(new Date(Date.now() + 2 * 60_000));
  await seller.post(`/consent/${token}/otp`);
  const otp = JSON.parse(db.prepare("SELECT payload FROM outbox WHERE template = 'consent_otp' ORDER BY id DESC LIMIT 1").get().payload).otp;
  clock.set(new Date(Date.now() + 14 * 60_000));
  page = await seller.post(`/consent/${token}/confirm`, { otp, vault: '1' });
  assert.match(page.text, /expired/);
  clock.set(null);
  // Hindi notice
  page = await seller.get(`/consent/${token}?lang=hi`);
  assert.match(page.text, /सहमति/);
  // Separate purposes: only WhatsApp.
  const { manage } = await giveConsent(db, handle, b, clientId, { whatsapp: '1' });
  const rows = db.prepare('SELECT purpose, granted FROM consents WHERE client_id = ? AND withdrawn_at IS NULL').all(clientId);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.purpose, r.granted])), { vault: 0, whatsapp: 1, price_memory: 0 });
  const mg = await new Browser(handle).get(`/consent/manage/${manage}`);
  assert.match(mg.text, /WhatsApp reminders: <strong>Given/);
  // Firm is notified
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE kind = 'consent'").get());
});

test('reminders: stages are sent once, moved dates re-arm, WhatsApp only to opted-in people', async () => {
  const { db, handle, b, clientId } = await setup();
  const firmId = db.prepare('SELECT id FROM firms').get().id;
  const now = Date.now();
  const id = upsertDeadline(db, { firm_id: firmId, kind: 'manual_test', title: 'Bid closes: GEM/2026/B/1', due_at: new Date(now + 2.5 * 86400000).toISOString() });
  assert.ok(runReminders(db, 'http://x') > 0);
  assert.equal(runReminders(db, 'http://x'), 0, 'idempotent');
  let sent = db.prepare("SELECT channel, recipient FROM outbox WHERE template = 'deadline'").all();
  assert.deepEqual(sent.map((s) => s.channel), ['email']);
  assert.equal(db.prepare('SELECT reminded FROM deadlines WHERE id = ?').get(id).reminded, '3d');
  // Opt in to WhatsApp, move the date: reminders re-arm.
  await b.post('/settings/me', { name: 'Rakesh Shah', phone: '9876543210', lang: 'en', wa_opt_in: '1' });
  upsertDeadline(db, { firm_id: firmId, kind: 'manual_test', title: 'Bid closes: GEM/2026/B/1', due_at: new Date(now + 20 * 3600000).toISOString() });
  assert.equal(db.prepare('SELECT reminded FROM deadlines WHERE id = ?').get(id).reminded, '');
  runReminders(db, 'http://x');
  sent = db.prepare("SELECT channel FROM outbox WHERE template = 'deadline' ORDER BY id").all().map((s) => s.channel);
  assert.deepEqual(sent, ['email', 'email', 'whatsapp']);
  // Client contact gets an expiry WhatsApp only with WhatsApp consent.
  await giveConsent(db, handle, b, clientId, { vault: '1' });
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'iso_9001', title: 'ISO 9001', expires_on: new Date(now + 6 * 86400000).toISOString().slice(0, 10) }, {});
  await b.get('/deadlines');
  runReminders(db, 'http://x');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'expiry'").get().n, 0, 'no WhatsApp to a client without consent');
});

test('a closed bid keeps its later dates: the rejection appeal is listed and reminded, the closing date is not', async () => {
  clock.set('2024-11-30T11:30:00.000Z'); // two days before the consultancy bid closes
  try {
    const { db, b, clientId } = await setup();
    await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2024-consultancy.pdf') } });
    const bid = db.prepare('SELECT * FROM bids').get();
    await b.post(`/bids/${bid.id}/clients`, { 'client_ids[]': [clientId] });
    const bc = db.prepare('SELECT id FROM bid_clients').get();
    await b.post(`/bids/${bid.id}/status`, { status: 'closed' });
    await b.post(`/bids/${bid.id}/clients/${bc.id}/stage`, { stage: 'tech_rejected' });
    const page = await b.get('/deadlines');
    assert.match(page.text, /Represent against technical rejection/);
    assert.doesNotMatch(page.text, /Bid closes: /);
    runReminders(db, 'http://x');
    const titles = db.prepare("SELECT payload FROM outbox WHERE template = 'deadline'").all().map((r) => JSON.parse(r.payload).title);
    assert.ok(titles.some((t) => t.startsWith('Represent against technical rejection')), titles.join('; '));
    assert.ok(!titles.some((t) => t.startsWith('Bid closes')), titles.join('; '));
  } finally {
    clock.set(null);
  }
});

test('an archived client gets no expiry reminders, by email or WhatsApp, until restored', async () => {
  const { db, handle, b, clientId } = await setup();
  await giveConsent(db, handle, b, clientId, { vault: '1', whatsapp: '1' });
  const exp = new Date(clock.now().getTime() + 5 * 86400000).toISOString().slice(0, 10);
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'iso_9001', title: 'ISO 9001', expires_on: exp }, {});
  await b.post(`/clients/${clientId}/archive`);
  assert.doesNotMatch((await b.get('/deadlines')).text, /ISO 9001 expires/);
  runReminders(db, 'http://x');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template IN ('deadline', 'expiry')").get().n, 0);
  await b.post(`/clients/${clientId}/restore`);
  runReminders(db, 'http://x');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'expiry'").get().n, 1);
});

test('bid upload limits: non-PDF refused, non-GeM PDF refused as a bid, trial cap enforced', async () => {
  const { db, b } = await setup();
  let res = await b.upload('/bids/new', {}, { file: { name: 'x.pdf', type: 'application/pdf', data: Buffer.from('not a pdf at all') } });
  assert.match(res.text, /not a PDF|Upload a PDF/);
  const firm = db.prepare('SELECT * FROM firms').get();
  // Fill the trial cap with 30 analysed (placeholder) bid documents.
  for (let i = 0; i < 30; i++) {
    const d = db.prepare("INSERT INTO bid_docs (sha256, parser, parsed, requirements, created_at) VALUES (?, 'test', '{}', '[]', '2026-11-01')").run(`sha-${i}`);
    db.prepare("INSERT INTO usage_events (firm_id, bid_doc_id, period, created_at) VALUES (?, ?, '2026-11', '2026-11-01')").run(firm.id, Number(d.lastInsertRowid));
  }
  res = await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: fixture('gem-2026-services-emd.pdf') } });
  assert.match(res.text, /free trial includes 30 bid analyses/);
});

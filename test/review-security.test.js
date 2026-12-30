// Security review repros (docs/review-1-security.md). Each test asserts the SAFE behaviour and is marked
// `todo` while the bug is open: today it reports "not ok ... # TODO" (bug confirmed) without failing the
// suite. When a fix lands the test starts passing; then drop the `todo` flag so it guards the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { makeApp, Browser, signup, giveConsent, fixture } from './helpers.js';
import { makeGstin } from '../src/lib/gstin.js';
import { clock } from '../src/lib/dates.js';
import { requirementsForBid, checkOne } from '../src/services/bids.js';
import { evaluate } from '../src/services/checks.js';
import { syncExpiryDeadlines, runReminders } from '../src/services/deadlines.js';
import * as billing from '../src/services/billing.js';

// ---------- tiny PDF writer (Helvetica text lines) ----------
function makePdf(pageContents) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const kids = [];
  for (const content of pageContents) {
    const data = deflateSync(Buffer.from(content, 'latin1'));
    objs.push({ head: `<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, data });
    const c = objs.length;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${c} 0 R >>`);
    kids.push(objs.length);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')];
  let off = parts[0].length;
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(off);
    const bufs = typeof o === 'string' ? [Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`)] : [Buffer.from(`${i + 1} 0 obj\n${o.head}`), o.data, Buffer.from('\nendstream\nendobj\n')];
    for (const b of bufs) {
      parts.push(b);
      off += b.length;
    }
  });
  parts.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${off}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const textPage = (lines) => `BT /F1 10 Tf\n${lines.map((l, i) => `1 0 0 1 40 ${800 - i * 14} Tm (${l.replace(/[\\()]/g, (c) => `\\${c}`)}) Tj`).join('\n')}\nET`;
/** A page with no text at all (what a scanned attachment looks like to the reader). */
const blankPage = () => '0 0 0 rg 40 40 500 700 re f';

const pdfFile = (data, name = 'x.pdf') => ({ file: { name, type: 'application/pdf', data } });

/**
 * A manufacturer seller with everything the goods/OEM fixture bid asks for in its vault, checked against it.
 * Verdict is "check" only because the bid's buyer attachments have not been read yet.
 */
async function goodsBidWithFullVault() {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', {
    legal_name: 'Shree Ganesh Furniture Works',
    gstin: makeGstin('24', 'ABCDE1234F'),
    udyam_no: 'UDYAM-GJ-01-0123456',
    mse_class: 'small',
    biz_type: 'manufacturer',
    contact_phone: '9812345678',
    incorporated_on: '2010-04-01',
  });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  const { manage } = await giveConsent(db, handle, b, clientId, { vault: '1', whatsapp: '1' });
  await b.upload('/bids/new', {}, pdfFile(fixture('gem-2026-goods-oem.pdf'), 'bid.pdf'));
  const bid = db.prepare('SELECT * FROM bids').get();
  const types = new Set();
  for (const r of requirementsForBid(db, bid)) if ((r.docTypes || []).length && ['docs', 'turnover', 'experience'].includes(r.check?.type)) types.add(r.docTypes[0]);
  types.add('ca_turnover_certificate');
  for (const t of types) await b.upload(`/clients/${clientId}/documents`, { doc_type: t, title: t }, {});
  await b.post(`/clients/${clientId}/turnover`, { 'fy[]': ['2025-26', '2024-25', '2023-24'], 'amount[]': ['900000000', '900000000', '900000000'] });
  await b.post(`/clients/${clientId}/experience`, { buyer: 'CPWD Ahmedabad', govt: '1', start_date: '2015-04-01', end_date: '2026-03-31' });
  await b.post(`/bids/${bid.id}/check-all`);
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  return { db, handle, b, clientId, bid, bc, manage };
}

// ---------- S-01: an unreadable / partial attachment upload flips Check to Go ----------
test('S-01 uploading a scanned (text-less) attachment must not turn "Check" into "Go"', async () => {
  const { db, b, bid, bc } = await goodsBidWithFullVault();
  const before = JSON.parse(bc.check_result);
  assert.equal(before.verdict, 'check', 'precondition: only the unread buyer attachments keep this at Check');
  assert.deepEqual(before.items.filter((i) => i.status === 'review').map((i) => i.key), ['attachments']);
  // The bid lists two buyer files (Specification Document, BOQ Detail Document). Upload ONE that has no text.
  await b.upload(`/bids/${bid.id}/attachments`, { label: 'Specification Document' }, pdfFile(makePdf([blankPage()]), 'scan.pdf'));
  const after = db.prepare('SELECT verdict FROM bid_clients WHERE id = ?').get(bc.id).verdict;
  assert.notEqual(after, 'go', 'a scan that could not be read (and a second file never uploaded) must keep the client at Check');
});

// ---------- S-02: stale Go after the seller withdraws vault consent ----------
test('S-02 withdrawing vault consent (documents deleted) must re-check the client on open bids', async () => {
  const { db, handle, bid, bc, manage } = await goodsBidWithFullVault();
  assert.notEqual(bc.verdict, 'no_go', 'precondition');
  const seller = new Browser(handle, '10.9.9.7');
  await seller.get(`/consent/manage/${manage}`);
  await seller.post(`/consent/manage/${manage}/withdraw`, { purpose: 'vault' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM documents WHERE deleted_at IS NULL').get().n, 0, 'documents are gone');
  const stored = db.prepare('SELECT verdict FROM bid_clients WHERE id = ?').get(bc.id).verdict;
  const fresh = checkOne(db, db.prepare('SELECT * FROM bids WHERE id = ?').get(bid.id), bc).verdict;
  assert.equal(fresh, 'no_go');
  assert.equal(stored, fresh, `bid page still shows "${stored}" for a client whose vault is now empty`);
});

// ---------- S-03: location / quantity criteria are "met" by any document of the type ----------
test('S-03 an office in the wrong state must not satisfy a "geographical presence" requirement', () => {
  const req = {
    key: 'doc:office_proof',
    group: 'documents',
    title: 'Office / service centre in the required location',
    check: { type: 'docs', states: 'Gujarat' },
    docTypes: ['office_proof'],
    mandatory: true,
    cites: [],
  };
  const out = evaluate([req], {
    client: { mse_class: 'none', biz_type: 'service', office_states: '27', state_code: '27' }, // Maharashtra only
    documents: [{ id: 1, doc_type: 'office_proof', title: 'Mumbai office rent agreement', expires_on: null }],
  }, { bidEnd: '2026-12-01T11:30:00.000Z' });
  assert.notEqual(out.items[0].status, 'met', 'a Mumbai office proof is marked "met" for a Gujarat-presence bid');
  assert.notEqual(out.verdict, 'go');
});

// ---------- S-04: unmetered analyses through a bid with no bid number ----------
test('S-04 every distinct bid analysed must be metered (no free analyses via "versions" of a number-less bid)', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  // A minimal PDF that the reader accepts as a GeM bid ("Bid End Date/Time") but has no GEM/... number.
  const shell = makePdf([textPage(['Bid Details', 'Bid End Date/Time 30-12-2026 17:00:00'])]);
  let res = await b.upload('/bids/new', {}, pdfFile(shell, 'shell.pdf'));
  const bid = db.prepare('SELECT * FROM bids').get();
  if (!bid) {
    // Safe behaviour: a "bid" without a GEM/… number is refused, so it can never be a free container for versions.
    assert.match(res.text, /could not find the bid number/);
    return;
  }
  assert.equal(bid.bid_number, null);
  for (const f of ['gem-2026-goods-oem.pdf', 'gem-2026-services-emd.pdf', 'gem-2026-furniture-multiitem.pdf', 'gem-2024-consultancy.pdf']) {
    res = await b.upload(`/bids/${bid.id}/versions`, {}, pdfFile(fixture(f), f));
  }
  const versions = db.prepare('SELECT COUNT(*) n FROM bid_versions WHERE bid_id = ?').get(bid.id).n;
  const metered = db.prepare('SELECT COUNT(*) n FROM usage_events WHERE firm_id = ?').get(bid.firm_id).n;
  assert.ok(versions === 1 || metered >= versions, `${versions - 1} real, different GeM bids were analysed as "versions" while only ${metered} analysis was metered`);
});

// ---------- S-05: plan client limit bypass through archive / restore ----------
test('S-05 restoring archived clients must respect the plan client limit', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const make = async (n, tag) => {
    for (let i = 0; i < n; i++) await b.post('/clients/new', { legal_name: `Seller ${tag}${i}` });
  };
  await make(10, 'A');
  const first = db.prepare('SELECT id FROM clients').all().map((r) => r.id);
  for (const id of first) await b.post(`/clients/${id}/archive`);
  await make(10, 'B');
  for (const id of first) await b.post(`/clients/${id}/restore`);
  const active = db.prepare('SELECT COUNT(*) n FROM clients WHERE archived_at IS NULL').get().n;
  assert.ok(active <= 10, `trial allows 10 active clients; ${active} are active`);
});

// ---------- S-06: read-only (expired / suspended) firms can still write ----------
test('S-06 a read-only firm (trial ended) cannot replace vault files or send consent OTP links', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Seller One', contact_phone: '9811111111' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId);
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'gst_certificate', title: 'GST' }, {});
  const docId = db.prepare('SELECT id FROM documents').get().id;
  db.prepare("UPDATE firms SET trial_ends_at = '2000-01-01T00:00:00.000Z'").run();
  const res = await b.get('/dashboard');
  assert.match(res.text, /free trial has ended/, 'precondition: the firm is read-only');
  await b.upload(`/documents/${docId}/edit`, { doc_type: 'gst_certificate', title: 'GST' }, pdfFile(fixture('gem-2024-consultancy.pdf'), 'gst.pdf'));
  const filed = db.prepare('SELECT file_id FROM documents WHERE id = ?').get(docId).file_id;
  const links = db.prepare('SELECT COUNT(*) n FROM consent_requests').get().n;
  await b.post(`/clients/${clientId}/consent`, { phone: '9822222222' });
  const newLinks = db.prepare('SELECT COUNT(*) n FROM consent_requests').get().n - links;
  assert.deepEqual({ fileUploaded: !!filed, consentLinksCreated: newLinks }, { fileUploaded: false, consentLinksCreated: 0 }, 'a read-only firm still uploads vault files and creates consent (SMS OTP) links');
});

// ---------- S-07: WhatsApp reminders go to a number that never opted in ----------
test('S-07 seller WhatsApp reminders go only to the phone that gave the WhatsApp consent', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Seller One', contact_phone: '9812345678' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1', whatsapp: '1' }); // OTP confirmed on 9812345678
  await b.post(`/clients/${clientId}/edit`, { legal_name: 'Seller One', contact_phone: '9000000001' }); // someone else
  const now = clock.now();
  const exp = new Date(now.getTime() + 6 * 86400000).toISOString().slice(0, 10);
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'iso_9001', title: 'ISO 9001', expires_on: exp }, {});
  const firmId = db.prepare('SELECT firm_id FROM clients').get().firm_id;
  syncExpiryDeadlines(db, firmId);
  runReminders(db);
  const to = db.prepare("SELECT recipient FROM outbox WHERE channel = 'whatsapp' AND template = 'expiry'").all().map((r) => r.recipient);
  assert.ok(to.length, 'precondition: an expiry WhatsApp was queued');
  assert.deepEqual(to, ['9812345678'], `WhatsApp queued to ${to.join(', ')} although only 9812345678 consented`);
});

// ---------- S-08: reminders keep coming for documents deleted by a consent withdrawal ----------
test('S-08 withdrawing vault consent removes the deleted documents’ expiry reminders', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Seller One', contact_phone: '9812345678' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  const { manage } = await giveConsent(db, handle, b, clientId, { vault: '1' });
  const exp = new Date(clock.now().getTime() + 5 * 86400000).toISOString().slice(0, 10);
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'iso_9001', title: 'ISO 9001', expires_on: exp }, {});
  const seller = new Browser(handle, '10.9.9.6');
  await seller.get(`/consent/manage/${manage}`);
  await seller.post(`/consent/manage/${manage}/withdraw`, { purpose: 'vault' });
  runReminders(db);
  const n = db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'deadline' AND payload LIKE '%ISO 9001%'").get().n;
  assert.equal(n, 0, `${n} reminder(s) queued about a document the seller had deleted`);
});

// ---------- S-09: CSV document import never imports anything ----------
test('S-09 CSV import adds the documents in the file', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const gstin = makeGstin('24', 'ABCDE1234F');
  await b.post('/clients/new', { legal_name: 'Seller One', gstin });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId);
  const csv = `client_gstin,client_name,doc_type,title,ref_no,issued_on,expires_on\r\n${gstin},,iso_9001,ISO 9001,Q-1,2025-01-01,2028-01-01\r\n`;
  const res = await b.upload('/clients/import', {}, { file: { name: 'docs.csv', type: 'text/csv', data: Buffer.from(csv) } });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM documents').get().n, 1, `nothing imported; page says: ${(res.text.match(/class="notice[^>]*>([^<]+)/) || [])[1]}`);
});

// ---------- S-10: referral credit for a few hundred rupees ----------
test('S-10 a referral month is not earned by paying a tiny pro-rata first invoice', async () => {
  const { db, handle } = makeApp();
  clock.set('2026-11-24T06:00:00.000Z'); // 7 IST days left in November
  try {
    const a = await signup(handle, { firm: 'Referrer', email: 'a@ref.in' });
    const code = db.prepare('SELECT referral_code FROM firms').get().referral_code;
    const owner = new Browser(handle, '10.0.0.2');
    await owner.get(`/?ref=${code}`);
    await owner.get('/signup');
    await owner.post('/signup', { firm_name: 'Sock puppet 1', name: 'Puppet', email: 'p1@ref.in', password: 'correct-horse-77', agree: '1' });
    await owner.post('/billing/choose', { plan: 'starter' });
    const inv = db.prepare("SELECT * FROM platform_invoices WHERE kind = 'first'").get();
    billing.markPaid(db, inv.id, { ref: 'UTR1', via: 'upi' });
    const credit = db.prepare("SELECT referral_credit_months FROM firms WHERE name = 'Referrer'").get().referral_credit_months;
    void a;
    assert.equal(credit, 0, `referrer earned ${credit} free month (worth up to Rs ${(5999).toLocaleString('en-IN')} on Pro) for a Rs ${(inv.total_paise / 100).toFixed(2)} payment`);
  } finally {
    clock.set(null);
  }
});

// ---------- S-11: the firm can confirm "seller consent" on its own phone ----------
test('S-11 the consent OTP cannot be sent to the consultant’s own phone', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle); // owner phone 9876543210
  await b.post('/clients/new', { legal_name: 'Seller One' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  const res = await b.post(`/clients/${clientId}/consent`, { phone: '9876543210' });
  const link = (res.text.match(/\/consent\/([A-Za-z0-9_-]{20,64})/) || [])[1];
  assert.equal(link, undefined, 'a consent link whose OTP goes to the firm owner’s own mobile was created');
});

// ---------- S-12: password change keeps other sessions alive ----------
test('S-12 changing the password logs out the user’s other sessions', async () => {
  const { handle } = makeApp();
  const first = await signup(handle, { email: 'x@firm.in' });
  const second = new Browser(handle, '10.0.0.3');
  await second.get('/login');
  await second.post('/login', { email: 'x@firm.in', password: 'correct-horse-77' });
  assert.equal((await second.get('/dashboard')).status, 200);
  await first.post('/settings/password', { current: 'correct-horse-77', password: 'another-horse-88' });
  const res = await second.get('/dashboard', { follow: false });
  assert.equal(res.status, 303, 'the other (possibly stolen) session still works after a password change');
});

// ---------- S-13: invite emails are unlimited ----------
test('S-13 an owner cannot send unlimited invite emails (spam relay through the operator’s mail domain)', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle, { firm: 'URGENT: your GeM account is blocked, call 0000000000' });
  for (let i = 0; i < 40; i++) await b.post('/settings/team/invite', { email: `victim${i}@example.org` });
  const n = db.prepare("SELECT COUNT(*) n FROM outbox WHERE template = 'invite'").get().n;
  assert.ok(n <= 25, `${n} invite emails queued with an attacker-chosen firm name`);
});

// ---------- S-15: a human "met" override silently survives a corrigendum that changes the requirement ----------
test('S-15 a corrigendum that raises a threshold invalidates the earlier "met" override on it', async () => {
  const { buildRequirements } = await import('../src/extract/requirements.js');
  const { bidDoc, addVersion } = await import('../src/services/bids.js');
  const { loadActor } = await import('../src/services/accounts.js');
  const { db, b, clientId, bid, bc } = await goodsBidWithFullVault();
  // The seller's turnover is below the bid's minimum; the consultant overrides "met" (e.g. audited figures pending).
  await b.post(`/clients/${clientId}/turnover`, { 'fy[]': ['2025-26', '2024-25', '2023-24'], 'amount[]': ['100000', '100000', '100000'] });
  await b.post(`/bids/${bid.id}/clients/${bc.id}/override`, { req_key: 'turnover', status: 'met', note: 'CA confirms 1.2x the minimum' });
  const v1 = JSON.parse(db.prepare('SELECT check_result FROM bid_clients WHERE id = ?').get(bc.id).check_result);
  const min1 = requirementsForBid(db, bid).find((r) => r.key === 'turnover').check.minPaise;
  // Corrigendum: same bid, minimum turnover x100 (built exactly like an uploaded amended PDF would be).
  const cur = db.prepare('SELECT bd.* FROM bid_docs bd JOIN bid_versions v ON v.bid_doc_id = bd.id WHERE v.bid_id = ?').get(bid.id);
  const parsed = JSON.parse(cur.parsed);
  parsed.fields.bidder_turnover.value = String((min1 / 100) * 100);
  const reqs = buildRequirements(parsed);
  const id = Number(db.prepare("INSERT INTO bid_docs (sha256, file_id, kind, bid_number, pages, parser, parsed, requirements, ai_status, created_at) VALUES ('corrigendum-1', ?, 'bid', ?, ?, ?, ?, ?, 'skipped', ?)").run(cur.file_id, cur.bid_number, cur.pages, cur.parser, JSON.stringify(parsed), JSON.stringify(reqs), new Date().toISOString()).lastInsertRowid);
  const actor = loadActor(db, db.prepare("SELECT id FROM users WHERE role = 'owner'").get().id);
  addVersion(db, actor, db.prepare('SELECT * FROM bids WHERE id = ?').get(bid.id), bidDoc(db, id));
  const v2 = JSON.parse(db.prepare('SELECT check_result FROM bid_clients WHERE id = ?').get(bc.id).check_result);
  const item = v2.items.find((i) => i.key === 'turnover');
  assert.equal(v1.items.find((i) => i.key === 'turnover').status, 'met', 'precondition');
  assert.notEqual(item.status, 'met', `after the minimum went from Rs ${(min1 / 100).toLocaleString('en-IN')} to Rs ${min1.toLocaleString('en-IN')} the item still says: ${item.reason}`);
});

test('a corrigendum is sent on WhatsApp to users who opted in, with the bid_changed template', async () => {
  const { buildRequirements } = await import('../src/extract/requirements.js');
  const { bidDoc, addVersion } = await import('../src/services/bids.js');
  const { loadActor } = await import('../src/services/accounts.js');
  const { render } = await import('../src/services/outbox.js');
  const { db, b, bid } = await goodsBidWithFullVault();
  const upload = (n) => {
    const cur = db.prepare('SELECT bd.* FROM bid_docs bd JOIN bid_versions v ON v.bid_doc_id = bd.id WHERE v.bid_id = ? ORDER BY v.version_no DESC').get(bid.id);
    const parsed = JSON.parse(cur.parsed);
    parsed.fields.bidder_turnover.value = String(1000 * n);
    const id = Number(db.prepare("INSERT INTO bid_docs (sha256, file_id, kind, bid_number, pages, parser, parsed, requirements, ai_status, created_at) VALUES (?, ?, 'bid', ?, ?, ?, ?, ?, 'skipped', ?)").run(`corrigendum-wa-${n}`, cur.file_id, cur.bid_number, cur.pages, cur.parser, JSON.stringify(parsed), JSON.stringify(buildRequirements(parsed)), new Date().toISOString()).lastInsertRowid);
    const actor = loadActor(db, db.prepare("SELECT id FROM users WHERE role = 'owner'").get().id);
    addVersion(db, actor, db.prepare('SELECT * FROM bids WHERE id = ?').get(bid.id), bidDoc(db, id));
  };
  const sent = () => db.prepare("SELECT channel, recipient, payload FROM outbox WHERE template = 'corrigendum' ORDER BY id").all();
  upload(1);
  assert.deepEqual(sent().map((s) => s.channel), ['email'], 'no WhatsApp without an opt-in');
  await b.post('/settings/me', { name: 'Rakesh Shah', phone: '9876543210', lang: 'en', wa_opt_in: '1' });
  upload(2);
  const rows = sent();
  assert.deepEqual(rows.map((s) => s.channel), ['email', 'email', 'whatsapp']);
  assert.equal(rows[2].recipient, '9876543210');
  const wa = render('corrigendum', JSON.parse(rows[2].payload)).wa;
  assert.equal(wa.name, 'bid_changed');
  assert.equal(wa.params[0], bid.bid_number);
  assert.match(wa.params[1], /changed/);
});

// ---------- S-16: password / Aadhaar guards miss several free-text fields ----------
test('S-16 portal passwords are refused (and Aadhaar masked) in override notes, result notes, deadline titles and feedback', async () => {
  const { db, b, bid, bc } = await goodsBidWithFullVault();
  const secret = 'GeM password: Abc@12345, Aadhaar 2345 6789 0123';
  await b.post(`/bids/${bid.id}/clients/${bc.id}/override`, { req_key: 'emd', status: 'na', note: secret });
  await b.post(`/bids/${bid.id}/clients/${bc.id}/result`, { rank: '2', note: secret });
  await b.post('/deadlines', { title: secret, due_at: '2030-01-01T10:00' });
  await b.post(`/bids/${bid.id}/feedback`, { kind: 'other', note: secret }); // shown to platform admins at /admin/feedback
  const stored = [
    db.prepare('SELECT note FROM check_overrides').get()?.note,
    db.prepare('SELECT result_note FROM bid_clients').get()?.result_note,
    db.prepare("SELECT title FROM deadlines WHERE kind = 'manual'").get()?.title,
    db.prepare('SELECT note FROM feedback').get()?.note,
  ].filter((x) => x && /Abc@12345|2345 6789 0123/.test(x));
  assert.deepEqual(stored, [], 'portal password / full Aadhaar stored verbatim');
});

// ---------- S-17: validity is checked on the UTC date of the bid end, not the IST date ----------
test('S-17 a document that expires the day before an early-morning (IST) bid end is "expired", not "met"', () => {
  const req = { key: 'doc:iso_9001', group: 'documents', title: 'ISO 9001', check: { type: 'docs' }, docTypes: ['iso_9001'], mandatory: true, cites: [] };
  // Bid ends 15 Dec 2026 00:30 IST = 14 Dec 2026 19:00 UTC. The certificate is valid up to 14 Dec 2026.
  const out = evaluate([req], { client: { mse_class: 'none', biz_type: 'service' }, documents: [{ id: 1, doc_type: 'iso_9001', title: 'ISO', expires_on: '2026-12-14' }] }, { bidEnd: '2026-12-14T19:00:00.000Z' });
  assert.equal(out.items[0].status, 'expired', `status ${out.items[0].status}, verdict ${out.verdict}`);
});

// ---------- S-18: the paid AI pass runs on every uploaded attachment, and its result is thrown away ----------
test('S-18 the AI pass is not paid for on attachments whose results are never used', async () => {
  const { config } = await import('../src/config.js');
  const { setAiClient, processAiQueue } = await import('../src/extract/ai.js');
  const calls = [];
  setAiClient({ beta: { messages: { async create(req) {
    calls.push(req.messages[0].content);
    return { stop_reason: 'end_turn', model: 'fake', usage: {}, content: [{ type: 'text', text: JSON.stringify({ requirements: [{ clause: 'A1', type: 'iso_27001', what: 'ISO 27001', mandatory: true, quote: 'ISO 27001' }] }) }] };
  } } } });
  const old = { ...config.ai };
  config.ai.enabled = true;
  try {
    const { db, handle } = makeApp();
    const b = await signup(handle);
    await b.upload('/bids/new', {}, pdfFile(fixture('gem-2026-goods-oem.pdf'), 'bid.pdf'));
    const bid = db.prepare('SELECT * FROM bids').get();
    await b.upload(`/bids/${bid.id}/attachments`, { label: 'Buyer ATC' }, pdfFile(makePdf([textPage(['1. The bidder must upload a valid ISO 27001 certificate along with the bid.', '2. Seller shall submit a list of past clients with the offer.'])]), 'atc.pdf'));
    await processAiQueue(db);
    await processAiQueue(db);
    const attachmentCalls = calls.filter((c) => /ISO 27001 certificate along with the bid/.test(c)).length;
    const used = requirementsForBid(db, bid).some((r) => r.key === 'doc:iso_27001' && (r.source === 'ai' || r.aiConfirmed));
    assert.ok(attachmentCalls === 0 || used, `${attachmentCalls} paid AI call(s) on the attachment; result used in the checklist: ${used}`);
  } finally {
    Object.assign(config.ai, old);
    setAiClient(null);
  }
});

// ---------- S-19: platform GST for a firm with no state on record ----------
test('S-19 an unregistered firm with no state on record is billed CGST+SGST (place of supply = supplier), not IGST', async () => {
  const { config } = await import('../src/config.js');
  const op = { ...config.operator };
  Object.assign(config.operator, { legalName: 'Nivida Software LLP', address: 'Ahmedabad', gstin: makeGstin('24', 'AAQFN1234K'), stateCode: '24' });
  try {
    const { db, handle } = makeApp();
    const b = await signup(handle);
    await b.post('/billing/choose', { plan: 'starter' });
    const inv = db.prepare('SELECT * FROM platform_invoices').get();
    assert.equal(db.prepare('SELECT state_code, gstin FROM firms').get().state_code, null, 'precondition: no state, no GSTIN (B2C)');
    assert.equal(inv.igst_paise, 0, `IGST ${inv.igst_paise} paise charged to an unregistered firm without an address state`);
  } finally {
    Object.assign(config.operator, op);
  }
});

// ---------- S-20: anonymous multipart bodies are parsed before any auth / CSRF check ----------
test('S-20 an anonymous multipart POST is refused before its body is parsed', async () => {
  const { handle } = makeApp();
  const res = await handle({ method: 'POST', url: '/bids/new', headers: { host: 'localhost:3000', 'content-type': 'multipart/form-data; boundary=x' }, body: Buffer.from('this is not multipart at all'), ip: '10.1.1.1' });
  const said = decodeURIComponent((res.cookies || []).join(';'));
  assert.ok(!/multipart/i.test(said), `anonymous request answered with "${(said.match(/"text":"([^"]+)/) || [])[1]}" (status ${res.status}): the body was parsed before the 401/403`);
});

// ---------- S-21: DPDP erasure of a client with invoices keeps a live consent ----------
test('S-21 after "erase all data", the old consent cannot be reused to store new documents', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Seller One', contact_phone: '9812345678' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1' });
  await b.post('/invoices/new', { client_id: String(clientId), 'description[]': ['Bid preparation fee'], 'amount[]': ['5000'] });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM firm_invoices').get().n, 1, 'precondition: an invoice exists, so the client row is kept');
  await b.post(`/clients/${clientId}/erase`);
  const kept = db.prepare('SELECT phone, ip, user_agent FROM consents WHERE client_id = ? AND granted = 1 AND withdrawn_at IS NULL').all(clientId);
  await b.post(`/clients/${clientId}/restore`);
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'gst_certificate', title: 'GST' }, pdfFile(fixture('gem-2024-consultancy.pdf'), 'gst.pdf'));
  const docs = db.prepare('SELECT COUNT(*) n FROM documents WHERE client_id = ?').get(clientId).n;
  assert.deepEqual({ liveConsents: kept.length, newDocs: docs }, { liveConsents: 0, newDocs: 0 }, `erased client still has ${kept.length} granted consent row(s) (phone ${kept[0]?.phone}) and accepted ${docs} new document(s)`);
});

// ---------- S-22: a new consent without "vault" withdraws it but keeps every file ----------
test('S-22 re-confirming consent with "vault" unticked deletes the vault files (same as a withdrawal)', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Seller One', contact_phone: '9812345678' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1' });
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'gst_certificate', title: 'GST' }, pdfFile(fixture('gem-2024-consultancy.pdf'), 'gst.pdf'));
  const docId = db.prepare('SELECT id FROM documents').get().id;
  // Later the firm sends a new link (say, to add WhatsApp); the seller ticks only WhatsApp.
  await giveConsent(db, handle, b, clientId, { whatsapp: '1' });
  const vault = db.prepare("SELECT granted FROM consents WHERE client_id = ? AND purpose = 'vault' AND withdrawn_at IS NULL").get(clientId);
  assert.equal(vault.granted, 0, 'precondition: vault consent is now refused');
  const res = await b.get(`/documents/${docId}/file`);
  assert.notEqual(res.status, 200, 'the firm still downloads the seller’s file after the seller refused vault consent');
});

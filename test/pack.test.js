// A bid pack: one main bid PDF plus any number of attached files and corrigenda, uploaded together or added
// later. One checklist per pack, every line cites file name and page, and a pack counts once against a quota.
import './env-trial.js';
import fs from 'node:fs';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, giveConsent, fixture } from './helpers.js';
import { config } from '../src/config.js';
import { requirementsForBid, coverageOf } from '../src/services/bids.js';
import { packChecklist } from '../src/services/checklist.js';
import { usageSummary } from '../src/services/plans.js';
import { makePdf, textPage, attachedFile, gemBid } from './pdfgen.js';
import { bodyLimit } from '../src/web/limits.js';

const saved = { features: { ...config.features }, maxUploadBytes: config.maxUploadBytes, pack: { ...config.pack } };
afterEach(() => {
  Object.assign(config.features, saved.features);
  config.maxUploadBytes = saved.maxUploadBytes;
  Object.assign(config.pack, saved.pack);
});

const f = (data, name) => ({ name, type: 'application/pdf', data });
const count = (db, sql, ...args) => db.prepare(sql).get(...args).n;
const LONG = (word) => [
  `1. The bidder must keep a ${word} in the district of the consignee for the whole contract period.`,
  '2. Hard copies of every uploaded certificate must reach the buyer within five days of the bid opening.',
];
const amended = () => gemBid({ end: '27-01-2099 15:00:00', open: '27-01-2099 15:30:00', turnover: '25 Lakh (s)', atcFile: true, specFile: true });
// A corrigendum that came as a notice: it names the bid but carries none of the bid's own details.
const notice = () =>
  makePdf([
    textPage(['Corrigendum', 'Bid Number: GEM/2099/B/1000001', 'The bid end date is extended to 30-01-2099 15:00:00 on the request of prospective bidders.', 'All other terms and conditions of the bid remain unchanged.']),
  ]);

/** Several files under one field name, as a browser sends an <input multiple>. */
async function uploadMany(b, url, fields, files) {
  await b.ensureCsrf();
  const boundary = '----nividapack' + Math.random().toString(16).slice(2);
  const parts = [];
  for (const [k, v] of Object.entries({ _csrf: b.csrf, ...fields })) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const [field, file] of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
    parts.push(file.data);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  let res = await b.request('POST', url, { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, origin: 'http://localhost:3000' } });
  let n = 0;
  while (res.status === 303 && n++ < 5) res = await b.request('GET', res.headers.Location);
  return res;
}

const checklistOf = (db) => {
  const bid = db.prepare('SELECT * FROM bids ORDER BY id DESC').get();
  return { bid, cl: packChecklist(db, bid, requirementsForBid(db, bid)) };
};

test('the upload screen takes a whole pack and shows the size limits', async () => {
  const { handle } = makeApp();
  const b = await signup(handle);
  const res = await b.get('/bids/new');
  assert.match(res.text, /<input type="file" name="file"[^>]*required/);
  assert.match(res.text, /<input type="file" name="others"[^>]*multiple/);
  assert.match(res.text, /Limits: each PDF up to 20 MB and 120 pages; up to 10 files and 60 MB in one upload\. Only PDF files are read\./);
  assert.match(res.text, /A pack counts once, however many files or corrigenda it has\./);
  // The limits follow the settings.
  config.maxUploadBytes = 5 * 1024 * 1024;
  config.pack.maxFiles = 4;
  config.pack.maxTotalBytes = 12 * 1024 * 1024;
  assert.match((await b.get('/bids/new')).text, /each PDF up to 5 MB and 120 pages; up to 4 files and 12 MB in one upload/);
});

test('a pack uploaded together is one bid with one checklist, and counts once', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const res = await uploadMany(b, '/bids/new', { label: 'Client A' }, [
    ['file', f(gemBid({ atcFile: true, specFile: true }), 'GeM-Bidding-1000001.pdf')],
    ['others', f(attachedFile([LONG('service centre')]), 'ATC_2099.pdf')],
    ['others', f(attachedFile([LONG('showroom')]), 'chair_specs_2099.pdf')],
    ['others', f(amended(), 'GeM-Bidding-1000001-corrigendum.pdf')],
    ['others', f(gemBid({ number: 'GEM/2099/B/2000002' }), 'another-bid.pdf')],
    ['others', f(Buffer.from('this is not a pdf'), 'notes.pdf')],
  ]);
  assert.equal(res.status, 200);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 1, 'one pack is one bid');
  const { bid, cl } = checklistOf(db);
  assert.equal(bid.current_version, 2, 'the amended bid document became version 2');
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bid_attachments WHERE bid_id = ?', bid.id), 2);
  assert.match(bid.bid_end_at, /^2099-01-27/, 'dates come from the amended bid document');
  assert.match(res.text, /1 corrigendum \(amended bid document\) added as a new version, 2 other files added\./);
  assert.match(res.text, /Not added: another-bid\.pdf: it is the document of another bid \(GEM\/2099\/B\/2000002\); notes\.pdf: This file is not a PDF\./);

  // Counted once: one usage event for six uploaded files.
  assert.equal(count(db, 'SELECT COUNT(*) n FROM usage_events'), 1);
  assert.equal(usageSummary(db, db.prepare('SELECT * FROM firms').get()).used, 1);

  // One checklist, with lines from the main PDF and from the attached files.
  assert.equal(res.text.split('id="checklist"').length - 1, 1);
  const files = new Set(cl.lines.flatMap((l) => l.cites.map((c) => c.file)));
  assert.deepEqual([...files].sort(), ['ATC_2099.pdf', 'GeM-Bidding-1000001-corrigendum.pdf', 'chair_specs_2099.pdf']);
  // The files the bid names are matched to the uploads by kind and by name.
  const cov = coverageOf(db, bid);
  assert.deepEqual(cov.references.map((r) => [r.kind, r.status, r.matched]), [
    ['specification', 'uploaded', 'chair_specs_2099.pdf'],
    ['atc', 'uploaded', 'ATC_2099.pdf'],
  ]);
  assert.equal(cov.corrigendum.uploaded, 1);
  // The pack's files are listed with what each one is.
  assert.match(res.text, /<strong>GeM-Bidding-1000001-corrigendum\.pdf<\/strong> <span class="muted small">\(main bid PDF, 2 pages, version 2\)/);
  assert.match(res.text, /<strong>ATC_2099\.pdf<\/strong>/);
});

test('every line of the checklist and of the client note cites file name and page', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await uploadMany(b, '/bids/new', {}, [
    ['file', f(gemBid({ atcFile: true }), 'main bid.pdf')],
    ['others', f(attachedFile([LONG('service centre'), LONG('warehouse')]), 'ATC_2099.pdf')],
  ]);
  const { bid, cl } = checklistOf(db);
  assert.ok(cl.lines.length >= 5, `lines: ${cl.lines.length}`);
  // The checklist lines, the "good to know" notes and the contract conditions: all of them.
  const everything = requirementsForBid(db, bid);
  assert.ok(everything.length > cl.lines.length);
  for (const l of everything) {
    assert.ok(l.cites.length >= 1, `"${l.title}" has a cite`);
    for (const c of l.cites) {
      assert.ok(['main bid.pdf', 'ATC_2099.pdf'].includes(c.file), `"${l.title}" names its file (${c.file})`);
      assert.ok(Number.isInteger(c.page) && c.page >= 1, `"${l.title}" names its page`);
    }
  }
  assert.ok(cl.lines.some((l) => l.cites.some((c) => c.file === 'ATC_2099.pdf' && c.page === 2)), 'a line from page 2 of the attached file says so');

  // On screen: each line shows the file name next to the page.
  const page = await b.get(`/bids/${bid.id}`);
  const rows = page.text.split('<li class="check-item ').slice(1);
  assert.equal(rows.length, cl.lines.length);
  for (const r of rows) assert.match(r, /<span class="cite-file">(main bid\.pdf|ATC_2099\.pdf)<\/span> · p\.\d+ · /);
  // In the client note, in every language.
  for (const [lang, word] of [['en', 'page'], ['hi', 'पृष्ठ'], ['gu', 'પાનું']]) {
    const note = await b.get(`/bids/${bid.id}/note?lang=${lang}`);
    const lines = note.text.split('<tr><td class="r-st r-m-').slice(1);
    assert.equal(lines.length, cl.lines.length);
    for (const r of lines) assert.match(r, new RegExp(`<div class="r-cite">(main bid\\.pdf|ATC_2099\\.pdf), ${word} \\d+ \\(`), `${lang}: a note line cites file and page`);
  }
});

test('the real bid PDFs in the repo: every line cites file name and page', async () => {
  for (const name of ['gem-2024-consultancy.pdf', 'gem-2026-furniture-multiitem.pdf', 'gem-2026-goods-oem.pdf', 'gem-2026-services-emd.pdf']) {
    const { db, handle } = makeApp();
    const b = await signup(handle);
    await b.upload('/bids/new', {}, { file: f(fixture(name), name) });
    const { cl } = checklistOf(db);
    assert.ok(cl.lines.length >= 5, `${name}: ${cl.lines.length} lines`);
    for (const l of [...cl.lines, ...cl.notes]) {
      assert.ok(l.cites.length >= 1, `${name}: "${l.title}" has a cite`);
      assert.ok(l.cites.every((c) => c.file === name && c.page >= 1), `${name}: "${l.title}" cites file and page`);
    }
  }
});

test('files added later go into the same pack: still one bid, one checklist, counted once', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, { file: f(gemBid({ atcFile: true, specFile: true }), 'bid.pdf') });
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'go' });
  let page = await b.get(`/bids/${bid.id}`);
  assert.match(page.text, /<input type="file" name="files"[^>]*multiple/);
  assert.match(page.text, /Limits: each PDF up to 20 MB and 120 pages/, 'the limits are shown where files are added later too');

  // An attached file, then the amended bid document, then the same amended document again.
  let res = await uploadMany(b, `/bids/${bid.id}/files`, {}, [['files', f(attachedFile([LONG('service centre')]), 'buyer ATC.pdf')]]);
  assert.match(res.text, /1 other file added\. The pack still counts as one bid\./);
  res = await uploadMany(b, `/bids/${bid.id}/files`, {}, [
    ['files', f(amended(), 'corrigendum 1.pdf')],
    ['files', f(attachedFile([LONG('showroom')]), 'specs.pdf')],
  ]);
  assert.match(res.text, /What changed/);
  assert.match(res.text, /1 corrigendum \(amended bid document\) added as a new version, 1 other file added\./);
  assert.match(res.text, /Your marks on lines that changed went back to Check\./);
  res = await uploadMany(b, `/bids/${bid.id}/files`, {}, [['files', f(amended(), 'corrigendum 1 again.pdf')]]);
  assert.match(res.text, /1 file was already in the pack\./);

  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 1);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bid_versions'), 2);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bid_attachments'), 2);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM usage_events'), 1, 'attached files and corrigenda are not counted');
  assert.equal(count(db, 'SELECT COALESCE(SUM(analyses), 0) n FROM usage'), 1);
  page = await b.get(`/bids/${bid.id}`);
  assert.equal(page.text.split('id="checklist"').length - 1, 1, 'one checklist');
  assert.match(page.text, /Your earlier mark \(Go\) was cleared: this line changed in the newer files\./);
  assert.match(page.text, /1 uploaded\. This list is made from the latest bid document\./);

  // Uploading the amended document as if it were a new bid adds nothing and counts nothing.
  res = await b.upload('/bids/new', {}, { file: f(amended(), 'again.pdf') });
  assert.match(res.text, /You already have this exact bid document/);
  // Even after the pack is archived, the same bid is not counted a second time.
  await b.post(`/bids/${bid.id}/status`, { status: 'archived' });
  res = await b.upload('/bids/new', {}, { file: f(gemBid({ end: '28-01-2099 15:00:00', atcFile: true }), 'second corrigendum.pdf') });
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 2);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM usage_events'), 1, 'a pack counts once however often it is uploaded');
});

test('a corrigendum that came as a notice is kept as a file to read and never replaces the bid document', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, { file: f(gemBid(), 'bid.pdf') });
  const bid = db.prepare('SELECT * FROM bids').get();
  const endBefore = bid.bid_end_at;

  // As the "amended bid" it is refused: it has none of the bid's details and would wipe the dates.
  let res = await b.upload(`/bids/${bid.id}/versions`, {}, { file: f(notice(), 'notice.pdf') });
  assert.match(res.text, /This is not a GeM bid document\. Use “Add files to this pack”/);
  // As the main PDF of a new bid it is refused too.
  res = await b.upload('/bids/new', {}, { file: f(notice(), 'notice.pdf') });
  assert.match(res.text, /does not look like a GeM bid document/);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 1);

  res = await uploadMany(b, `/bids/${bid.id}/files`, {}, [['files', f(notice(), 'notice.pdf')]]);
  assert.match(res.text, /1 other file added\./);
  const after = db.prepare('SELECT * FROM bids').get();
  assert.equal(after.current_version, 1, 'no new version');
  assert.equal(after.bid_end_at, endBefore, 'the closing date was not touched');
  assert.equal(db.prepare('SELECT kind FROM bid_attachments').get().kind, 'corrigendum', 'a file headed "Corrigendum" is one, whatever it is called');
  const { cl } = checklistOf(db);
  const line = cl.lines.find((l) => l.key === 'review:corrigendum:notice.pdf');
  assert.ok(line, 'the notice is a line to read');
  assert.equal(line.mark, 'check');
  assert.equal(line.section, 'special_terms');
  assert.deepEqual(line.cites.map((c) => [c.file, c.page]), [['notice.pdf', 1]]);
  const read = requirementsForBid(db, after).filter((r) => r.cites.some((c) => c.file === 'notice.pdf'));
  assert.ok(read.some((r) => /extended to 30-01-2099/.test(JSON.stringify(r))), 'its text was read as clauses, cited to the notice');
  assert.match(res.text, /1 uploaded\. This list is made from the latest bid document\./);
});

test('saying what an attached file is changes what it is matched to', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await uploadMany(b, '/bids/new', {}, [
    ['file', f(gemBid({ atcFile: true }), 'bid.pdf')],
    ['others', f(attachedFile([LONG('service centre')]), 'download (3).pdf')],
  ]);
  const bid = db.prepare('SELECT * FROM bids').get();
  const att = db.prepare('SELECT * FROM bid_attachments').get();
  assert.equal(att.kind, 'other', 'the name says nothing, so it is "other"');
  assert.equal(coverageOf(db, bid).references[0].status, 'missing', 'an unnamed file is not guessed to be the ATC file');
  assert.equal(coverageOf(db, bid).specialTerms.length, 1);
  let res = await b.post(`/bids/${bid.id}/files/${att.id}/kind`, { kind: 'atc' });
  assert.match(res.text, /Saved\. The checklist was worked out again\./);
  assert.equal(coverageOf(db, bid).references[0].status, 'uploaded');
  assert.equal(coverageOf(db, bid).specialTerms.length, 0);
  res = await b.post(`/bids/${bid.id}/files/${att.id}/kind`, { kind: 'nonsense' });
  assert.match(res.text, /Choose what this file is/);
  // Another firm cannot touch it.
  const other = await signup(handle, { firm: 'Other Firm', email: 'other@firm.in' });
  await other.post(`/bids/${bid.id}/files/${att.id}/kind`, { kind: 'boq' });
  assert.equal(db.prepare('SELECT kind FROM bid_attachments').get().kind, 'atc');
});

test('the limits shown on the upload screen are enforced before anything is read', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const main = gemBid();
  const extra = () => attachedFile([LONG(`place ${Math.random()}`)]);

  config.pack.maxFiles = 2;
  let res = await uploadMany(b, '/bids/new', {}, [['file', f(main, 'bid.pdf')], ['others', f(extra(), 'a.pdf')], ['others', f(extra(), 'b.pdf')]]);
  assert.match(res.text, /Upload at most 2 files at once\. Add the rest on the bid page afterwards\./);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 0);
  config.pack.maxFiles = saved.pack.maxFiles;

  config.maxUploadBytes = main.length - 1;
  res = await uploadMany(b, '/bids/new', {}, [['file', f(main, 'bid.pdf')]]);
  assert.equal(res.status, 413);
  assert.match(res.text, /bid\.pdf is larger than 0 MB\. Nothing was uploaded\./);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 0);
  config.maxUploadBytes = saved.maxUploadBytes;

  config.pack.maxTotalBytes = main.length + 100;
  res = await uploadMany(b, '/bids/new', {}, [['file', f(main, 'bid.pdf')], ['others', f(extra(), 'a.pdf')]]);
  assert.match(res.text, /These files are larger than 0 MB together/);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bid_docs'), 0, 'nothing was read or stored');
  config.pack.maxTotalBytes = saved.pack.maxTotalBytes;

  // Within the limits it goes through, and "add later" is held to the same limits.
  res = await uploadMany(b, '/bids/new', {}, [['file', f(main, 'bid.pdf')], ['others', f(extra(), 'a.pdf')]]);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bids'), 1);
  const bid = db.prepare('SELECT * FROM bids').get();
  config.pack.maxFiles = 1;
  res = await uploadMany(b, `/bids/${bid.id}/files`, {}, [['files', f(extra(), 'c.pdf')], ['files', f(extra(), 'd.pdf')]]);
  assert.match(res.text, /Upload at most 1 files at once\./);
  res = await uploadMany(b, `/bids/${bid.id}/files`, {}, []);
  assert.match(res.text, /Choose one or more PDF files\./);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM bid_attachments'), 1);
});

test('with client records, a pack is still one bid and the per-client note cites file name and page', async () => {
  config.features.clientList = true;
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Patel Steel Works', contact_phone: '9825099999', lang: 'en', biz_type: 'manufacturer' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1' });
  await uploadMany(b, '/bids/new', {}, [
    ['file', f(gemBid({ atcFile: true }), 'main bid.pdf')],
    ['others', f(attachedFile([LONG('service centre')]), 'ATC_2099.pdf')],
  ]);
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.post(`/bids/${bid.id}/check-all`);
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  const res = await b.get(`/bids/${bid.id}/clients/${bc.id}/report?lang=en`);
  const rows = res.text.split('<tr><td class="r-st r-').slice(1);
  assert.ok(rows.length >= 5, `rows: ${rows.length}`);
  for (const r of rows) assert.match(r, /<div class="r-cite">(main bid\.pdf|ATC_2099\.pdf), page \d+ \(/);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM usage_events'), 1);
});

test('the server lets a pack upload carry the pack limit, and nothing else more than its own limit', () => {
  const c = { maxFormBytes: 256 * 1024, maxUploadBytes: 20 * 1024 * 1024, pack: { maxTotalBytes: 60 * 1024 * 1024 } };
  const KB64 = 64 * 1024;
  assert.equal(bodyLimit('/bids/new', true, c), c.pack.maxTotalBytes + KB64);
  assert.equal(bodyLimit('/bids/17/files', true, c), c.pack.maxTotalBytes + KB64);
  assert.equal(bodyLimit('/bids/17/versions', true, c), c.maxUploadBytes + KB64);
  assert.equal(bodyLimit('/bids/17/attachments', true, c), c.maxUploadBytes + KB64);
  assert.equal(bodyLimit('/clients/3/documents', true, c), c.maxUploadBytes + KB64);
  // A plain form, or a multipart post to any other address, stays small.
  assert.equal(bodyLimit('/bids/new', false, c), c.maxFormBytes);
  assert.equal(bodyLimit('/bids/17/files/2/kind', true, c), c.maxFormBytes);
  assert.equal(bodyLimit('/settings/firm', true, c), c.maxFormBytes);
});

test('the proxy lets through what the upload screen promises', () => {
  const caddy = fs.readFileSync(new URL('../deploy/Caddyfile.template', import.meta.url), 'utf8');
  const mb = Number(/max_size\s+(\d+)MB/.exec(caddy)?.[1]);
  assert.ok(mb * 1024 * 1024 >= saved.pack.maxTotalBytes + 64 * 1024, `the proxy stops uploads at ${mb} MB, below the pack limit shown on the upload screen`);
});

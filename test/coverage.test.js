// "What we read and did not read": the block at the top of every checklist and client note.
// Tested with small PDFs made here (a text page, an image-only page, a page with the ATC row and a link) and with
// the bid PDFs already in test/fixtures. No OCR, and nothing is ever fetched.
import './env-trial.js';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, fixture } from './helpers.js';
import { config } from '../src/config.js';
import { extractPdf } from '../src/extract/pdftext.js';
import { docCoverage, findReferences, unreadPages, packCoverage, guessKind } from '../src/extract/coverage.js';
import { evaluate } from '../src/services/checks.js';
import { requirementsForBid, coverageOf, getBid } from '../src/services/bids.js';
import { packChecklist } from '../src/services/checklist.js';
import { makePdf, textPage, scanPage, attachedFile, gemBid } from './pdfgen.js';

const saved = { min: config.coverage.minPageChars, features: { ...config.features } };
afterEach(() => {
  config.coverage.minPageChars = saved.min;
  Object.assign(config.features, saved.features);
});

const pdf = (data, name = 'bid.pdf') => ({ file: { name, type: 'application/pdf', data } });
const LONG = [
  '1. The bidder must keep a service centre in the district of the consignee for the whole contract period.',
  '2. Hard copies of every uploaded certificate must reach the buyer within five days of the bid opening.',
];
const TITLE = 'What we read and did not read';

test('a text page, an image-only page and a page with the ATC row and a link', async () => {
  const atcRow = { text: [[72, 700, 'Buyer uploaded ATC document Click here to view the file', 9], ...textPage(LONG, { top: 660 }).text], links: [{ rect: [215, 698, 331, 709], url: 'https://files.example.invalid/sla/ATCDocument_2099.pdf' }] };
  const out = await extractPdf(makePdf([textPage(LONG), scanPage(), atcRow]));
  assert.equal(out.numPages, 3);
  assert.ok(out.pages[0].chars > 150, 'the text page has a text layer');
  assert.equal(out.pages[1].chars, 0, 'the image-only page has none');
  assert.deepEqual(out.pages[2].links, [{ url: 'https://files.example.invalid/sla/ATCDocument_2099.pdf', rect: [215, 698, 331, 709] }]);

  const cov = docCoverage(out, { isGem: true });
  assert.deepEqual(unreadPages(cov, 100), [2], 'only the image page is listed as not read');
  assert.deepEqual(cov.references, [{ kind: 'atc', label: 'Buyer uploaded ATC document', fileName: 'ATCDocument_2099.pdf', pages: [3], linked: true }]);
  assert.equal(unreadPages({}, 100), null, 'a file read before this check existed is "not known", never "all read"');

  // A page with a little text (a signature stamp on a scan) is under the limit; the limit is a setting.
  const stamp = await extractPdf(makePdf([{ image: true, text: [[72, 60, 'Digitally signed by A Person', 8]] }]));
  assert.deepEqual(unreadPages(docCoverage(stamp), 100), [1]);
  assert.deepEqual(unreadPages(docCoverage(stamp), 10), []);
});

test('every row of the main bid PDF that links to or names another buyer file is found', async () => {
  const made = docCoverage(await extractPdf(gemBid({ atcFile: true, specFile: true, scopeFile: '1700000001.pdf', extraText: ['Refer corrigendum dated 05-01-2099 for the revised quantity.'] })), { isGem: true });
  assert.deepEqual(
    made.references.map((r) => [r.kind, r.label, r.fileName, r.pages]),
    [
      ['scope', 'Scope of work and job description of the service to be provided by the bidder', '1700000001.pdf', [1]],
      ['specification', 'Specification Document', 'chair_specs_2099.pdf', [2]],
      ['atc', 'Buyer uploaded ATC document', 'ATCDocument_2099.pdf', [2]],
    ],
  );
  assert.deepEqual(made.corrigendumMentions, [{ page: 2, text: 'Refer corrigendum dated 05-01-2099 for the revised quantity.' }]);
  assert.deepEqual(docCoverage(await extractPdf(gemBid())).references, [], 'a file that is not the main bid PDF is not searched for references');
  assert.deepEqual(findReferences(await extractPdf(gemBid())).references, [], 'a bid that names no file has none');

  // Rows without a link (a bid PDF printed to a new PDF loses its links) are still found from their words.
  const noLinks = { text: [[72, 700, 'Buyer uploaded ATC document Click here to view the file', 9], [72, 680, 'Buyer Specification Document', 9], [72, 660, 'Scope of work:1700000002.pdf', 9], [72, 640, 'Technical criteria  View File', 9]] };
  assert.deepEqual(
    findReferences(await extractPdf(makePdf([noLinks]))).references.map((r) => [r.kind, r.label, r.fileName, r.linked]),
    [
      ['atc', 'Buyer uploaded ATC document', '', false],
      ['specification', 'Buyer Specification Document', '', false],
      ['scope', 'Scope of work', '1700000002.pdf', false],
      ['other', 'Technical criteria', '', false],
    ],
  );
});

test('the real bid PDFs in the repo: buyer files are found, the portal’s standard links are not counted as buyer files', async () => {
  const services = docCoverage(await extractPdf(fixture('gem-2026-services-emd.pdf')), { isGem: true });
  const kinds = services.references.map((r) => `${r.kind}:${r.pages.join(',')}`);
  assert.deepEqual(kinds, ['scope:3', 'other:3', 'other:3', 'scope:67', 'atc:67']);
  assert.equal(services.references[0].label, 'Scope of work & Job description');
  assert.equal(services.references[0].fileName, '1775811956.pdf');
  assert.equal(services.references[4].label, 'Buyer uploaded ATC document');
  assert.equal(services.standardLinks, 3, 'GTC, SLA and the policy memo are standard links');
  assert.deepEqual(unreadPages(services, 100), [], 'every page of this bid has a text layer');
  assert.deepEqual(services.corrigendumMentions, [], '"Corrigendum if any" in the standard text is not a reference');

  const goods = docCoverage(await extractPdf(fixture('gem-2026-goods-oem.pdf')), { isGem: true });
  // The same specification link is printed for every item: one reference, with the pages it is on.
  assert.deepEqual(goods.references.map((r) => [r.kind, r.label, r.pages]), [
    ['specification', 'Specification Document', [6, 7, 8, 9]],
    ['boq', 'BOQ Detail Document', [6, 7, 8, 9]],
  ]);
});

test('uploaded files are matched to the files the bid names; "other" files only by name', () => {
  const main = { name: 'bid.pdf', pages: 2, coverage: { pageChars: [900, 900], references: [
    { kind: 'atc', label: 'Buyer uploaded ATC document', fileName: 'ATCDocument_2099.pdf', pages: [2], linked: true },
    { kind: 'other', label: 'Pre-qualification criteria', fileName: '1700000005.pdf', pages: [1], linked: true },
    { kind: 'other', label: 'Quoting sheet', fileName: '1700000006.xlsx', pages: [1], linked: true },
    { kind: 'specification', label: 'Specification Document', fileName: 'specs.pdf', pages: [2], linked: true },
  ], standardLinks: 2, corrigendumMentions: [] } };
  const page = (n) => ({ pageChars: Array(n).fill(500) });
  const cov = packCoverage({
    main,
    attachments: [
      { name: 'my atc download.pdf', kind: 'atc', pages: 3, coverage: { pageChars: [500, 0, 40] } },
      { name: 'unknown.pdf', kind: 'other', pages: 1, coverage: page(1) },
      { name: 'Specs (1).pdf', kind: 'other', pages: 4, coverage: page(4) },
    ],
    versions: 1,
    minChars: 100,
  });
  assert.deepEqual(cov.references.map((r) => [r.label, r.status, r.matched]), [
    ['Buyer uploaded ATC document', 'uploaded', 'my atc download.pdf'], // by what the user said it is
    ['Pre-qualification criteria', 'missing', null], // an unnamed "other" file is never guessed to be this one
    ['Quoting sheet', 'missing', null],
    ['Specification Document', 'uploaded', 'Specs (1).pdf'], // by file name, a second download
  ]);
  assert.equal(cov.references[2].readable, false, 'an Excel file cannot be read here');
  assert.deepEqual(cov.unread, [
    { file: 'my atc download.pdf', page: 2, chars: 0 },
    { file: 'my atc download.pdf', page: 3, chars: 40 },
  ]);
  assert.equal(cov.specialTerms.length, 1);
  assert.match(cov.specialTerms[0].text, /Pages 2, 3 of my atc download\.pdf \(buyer’s ATC file\) are scans or images and were not read/);
  assert.equal(cov.corrigendum.uploaded, 0);
  assert.equal(packCoverage({ main, attachments: [{ name: 'c.pdf', kind: 'corrigendum', pages: 1, coverage: page(1) }], versions: 2 }).corrigendum.uploaded, 2);
  assert.equal(guessKind('ATC_026371e6.pdf'), 'atc');
  assert.equal(guessKind('doon_revised_specs_2026.pdf'), 'specification');
  assert.equal(guessKind('scan0001.pdf'), 'other');
});

const sectionMark = (db, bidId, actorFirm) => {
  const bid = db.prepare('SELECT * FROM bids WHERE id = ?').get(bidId);
  const cl = packChecklist(db, bid, requirementsForBid(db, bid));
  return { cl, special: cl.sections.find((s) => s.id === 'special_terms'), actorFirm };
};

async function markAllGo(b, db, bidId) {
  const { cl } = sectionMark(db, bidId);
  for (const l of cl.lines) if (!l.locked && l.mark !== 'go') await b.post(`/bids/${bidId}/marks`, { req_key: l.key, mark: 'go' });
}

test('the checklist starts with the block, and special terms cannot be Go while an ATC file is missing or has unread pages', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  let res = await b.upload('/bids/new', {}, pdf(gemBid({ atcFile: true, specFile: true }), 'GeM-Bid-1000001.pdf'));
  const bid = db.prepare('SELECT * FROM bids').get();

  // The block is the first thing in the checklist card, above the lines.
  assert.ok(res.text.includes(TITLE));
  assert.ok(res.text.indexOf(TITLE) < res.text.indexOf('class="checks"'), 'the block comes before the checklist lines');
  assert.ok(res.text.indexOf('id="checklist"') < res.text.indexOf(TITLE));
  // (a) every uploaded file with its page count
  assert.match(res.text, /<strong>GeM-Bid-1000001\.pdf<\/strong> — main bid PDF, 2 pages: <span class="cov-ok">all pages read<\/span>/);
  // (b) every other buyer file the main PDF names, uploaded or not
  assert.match(res.text, /Specification Document <span class="cov-file">\(chair_specs_2099\.pdf\)<\/span>, page 2: <span class="cov-no">not uploaded, not read<\/span>/);
  assert.match(res.text, /Buyer uploaded ATC document <span class="cov-file">\(ATCDocument_2099\.pdf\)<\/span>, page 2: <span class="cov-no">not uploaded, not read<\/span>/);
  assert.match(res.text, /None uploaded\. A bid PDF does not say whether the buyer issued a corrigendum later/);
  // (d) the reason is a line of the special-terms section, and that line cannot be marked.
  assert.match(res.text, /Buyer’s special terms were not fully read/);
  assert.match(res.text, /The bid names a buyer’s ATC file \(“Buyer uploaded ATC document”, page 2\)\. It was not uploaded, so it was not read\./);
  assert.match(res.text, /This line stays at Check\./);
  res = await b.post(`/bids/${bid.id}/marks`, { req_key: 'review:coverage', mark: 'go' });
  assert.match(res.text, /stays at Check until the file it names is uploaded and read/);
  await markAllGo(b, db, bid.id);
  let s = sectionMark(db, bid.id);
  assert.equal(s.special.mark, 'check', 'every other line is Go, the section is still Check');
  assert.equal(s.cl.mark, 'check');
  assert.ok(s.special.lines.some((l) => l.locked && l.mark === 'check'));
  assert.ok(s.cl.sections.filter((x) => x.id !== 'special_terms' && x.lines.length).every((x) => x.mark === 'go'), 'the other sections are not held back');

  // The ATC file is uploaded and every page of it has text: the reference turns to "uploaded" and the lock goes.
  res = await b.upload(`/bids/${bid.id}/attachments`, { kind: 'atc', label: '' }, pdf(attachedFile([LONG]), 'atc from portal.pdf'));
  assert.match(res.text, /<strong>atc from portal\.pdf<\/strong> — buyer’s ATC file, 1 page: <span class="cov-ok">all pages read<\/span>/);
  assert.match(res.text, /Buyer uploaded ATC document <span class="cov-file">\(ATCDocument_2099\.pdf\)<\/span>, page 2: <span class="cov-ok">uploaded \(atc from portal\.pdf\)<\/span>/);
  assert.match(res.text, /Specification Document[^:]*: <span class="cov-no">not uploaded, not read<\/span>/, 'the specification file is still missing');
  assert.doesNotMatch(res.text, /Buyer’s special terms were not fully read/);
  await markAllGo(b, db, bid.id);
  s = sectionMark(db, bid.id);
  assert.equal(s.special.mark, 'go', 'with the ATC file read, the user can take the section to Go');

  // A second ATC file with an image-only page: that page is listed, and special terms are held at Check again.
  res = await b.upload(`/bids/${bid.id}/attachments`, { kind: 'atc' }, pdf(attachedFile([LONG, 'scan']), 'atc annexure.pdf'));
  assert.match(res.text, /<strong>atc annexure\.pdf<\/strong> — buyer’s ATC file, 2 pages: <span class="cov-no">1 of 2 pages read<\/span>/);
  assert.match(res.text, /<li class="cov-no">page 2 of atc annexure\.pdf is a scan or image: not read<\/li>/);
  assert.match(res.text, /Page 2 of atc annexure\.pdf \(buyer’s ATC file\) is a scan or image and was not read\./);
  assert.match(res.text, /Because of this, the buyer’s special terms stay at Check\./);
  await markAllGo(b, db, bid.id);
  s = sectionMark(db, bid.id);
  assert.equal(s.special.mark, 'check');
  const locked = s.special.lines.find((l) => l.locked);
  assert.deepEqual(locked.cites.map((c) => [c.file, c.page]), [['atc annexure.pdf', 2]], 'the reason cites the file and the page');

  // A file that is not an ATC file does not hold the special terms back, but its unread page is still listed.
  const { db: db2, handle: h2 } = makeApp();
  const b2 = await signup(h2);
  await b2.upload('/bids/new', {}, pdf(gemBid()));
  const bid2 = db2.prepare('SELECT * FROM bids').get();
  res = await b2.upload(`/bids/${bid2.id}/attachments`, { kind: 'specification' }, pdf(attachedFile([LONG, 'scan']), 'drawing.pdf'));
  assert.match(res.text, /page 2 of drawing\.pdf is a scan or image: not read/);
  assert.equal(coverageOf(db2, bid2).specialTerms.length, 0);
  assert.match(res.text, /The main bid PDF names no other file of the buyer\./);
});

test('a short page is reported with its character count, and the limit is a setting', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();
  let res = await b.upload(`/bids/${bid.id}/attachments`, { kind: 'other' }, pdf(attachedFile([LONG, ['Signed and stamped by the buyer.']]), 'terms.pdf'));
  assert.match(res.text, /page 2 of terms\.pdf is a scan or image: not read \(only 27 characters of text on it\)/);
  config.coverage.minPageChars = 20;
  res = await b.get(`/bids/${bid.id}`);
  assert.doesNotMatch(res.text, /page 2 of terms\.pdf/);
  assert.match(res.text, /Every page of the uploaded files had text that could be read\./);
});

test('the client note starts with the block in its own language', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.upload('/bids/new', {}, pdf(gemBid({ atcFile: true }), 'bid.pdf'));
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.upload(`/bids/${bid.id}/attachments`, { kind: 'specification' }, pdf(attachedFile([LONG, 'scan']), 'drawing.pdf'));
  const expect = {
    en: [TITLE, 'page 2 of drawing.pdf is a scan or image: not read', 'not uploaded, not read', 'Bid check note'],
    hi: ['हमने क्या पढ़ा और क्या नहीं पढ़ा', 'drawing.pdf का पृष्ठ 2 स्कैन या चित्र है: पढ़ा नहीं गया', 'अपलोड नहीं हुई, पढ़ी नहीं गई', 'बोली जाँच नोट'],
    gu: ['અમે શું વાંચ્યું અને શું નથી વાંચ્યું', 'drawing.pdf નું પાનું 2 સ્કેન અથવા ચિત્ર છે: વંચાયું નથી', 'અપલોડ નથી થઈ, વંચાઈ નથી', 'બિડ તપાસ નોંધ'],
  };
  for (const [lang, [title, unread, missing, noteTitle]] of Object.entries(expect)) {
    const res = await b.get(`/bids/${bid.id}/note?lang=${lang}`);
    for (const text of [title, unread, missing]) assert.ok(res.text.includes(text), `${lang}: ${text}`);
    assert.ok(res.text.indexOf(noteTitle) < res.text.indexOf(title), 'the block is inside the note');
    assert.ok(res.text.indexOf(title) < res.text.indexOf('class="r-sec"'), `${lang}: the block comes before the note's sections`);
    assert.doesNotMatch(res.text, /nivida/i, 'the block brings no product name into the note');
  }
});

test('with client records, the per-client checklist and note carry the block, and no override clears the lock', async () => {
  // The verdict rule itself: a locked line keeps the verdict at Check even when someone marks it "met".
  const lockedReq = { key: 'review:coverage', group: 'review', title: 'Buyer’s special terms were not fully read', check: { type: 'review' }, docTypes: [], mandatory: true, locked: true, cites: [{ page: 2, ref: 'bid.pdf', quote: '' }] };
  const profile = { client: { biz_type: 'manufacturer' }, documents: [], turnover: [], experience: [] };
  const overrides = new Map([['review:coverage', { status: 'met', req_hash: null, note: 'read by hand' }]]);
  assert.equal(evaluate([lockedReq], profile, { overrides }).verdict, 'check');
  assert.equal(evaluate([{ ...lockedReq, locked: false }], profile, { overrides }).verdict, 'go', 'an ordinary line can be overridden');

  config.features.clientList = true;
  const { db, handle } = makeApp();
  const b = await signup(handle);
  await b.post('/clients/new', { legal_name: 'Patel Steel Works', contact_phone: '9825099999', lang: 'hi', biz_type: 'manufacturer' });
  await b.upload('/bids/new', {}, pdf(gemBid({ atcFile: true }), 'bid.pdf'));
  const bid = db.prepare('SELECT * FROM bids').get();
  let res = await b.get(`/bids/${bid.id}`);
  assert.ok(res.text.includes(TITLE), 'the bid page carries the block');
  assert.ok(res.text.indexOf(TITLE) < res.text.indexOf('Clients on this bid'));
  await b.post(`/bids/${bid.id}/check-all`);
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  res = await b.get(`/bids/${bid.id}/clients/${bc.id}`);
  assert.ok(res.text.includes(TITLE), 'the per-client checklist carries the block');
  assert.match(res.text, /This line cannot be marked away\./);
  await b.post(`/bids/${bid.id}/clients/${bc.id}/override`, { req_key: 'review:coverage', status: 'met', note: 'read by hand' });
  const check = JSON.parse(db.prepare('SELECT check_result FROM bid_clients WHERE id = ?').get(bc.id).check_result);
  assert.equal(check.items.find((i) => i.key === 'review:coverage').status, 'review', 'the override did not clear it');
  res = await b.get(`/bids/${bid.id}/clients/${bc.id}/report?lang=hi`);
  assert.ok(res.text.includes('हमने क्या पढ़ा और क्या नहीं पढ़ा'), 'the per-client note carries the block');
  assert.ok(res.text.includes('खरीदार की विशेष शर्तें पूरी नहीं पढ़ी गईं'));
});

test('a file read before this check existed is shown as not checked, and uploading it again fills the facts in', async () => {
  const { db, handle } = makeApp();
  const b = await signup(handle);
  const data = gemBid({ atcFile: true });
  await b.upload('/bids/new', {}, pdf(data));
  const bid = db.prepare('SELECT * FROM bids').get();
  db.prepare('UPDATE bid_docs SET coverage = NULL').run();
  let res = await b.get(`/bids/${bid.id}`);
  assert.match(res.text, /pages were not checked for scans \(read before this check existed\): upload the file again/);
  assert.match(res.text, /Not known: the main bid PDF was read before this check existed\. Upload it again\./);
  const actor = { firm: db.prepare('SELECT * FROM firms').get() };
  assert.equal(coverageOf(db, getBid(db, actor, bid.id)).specialTerms.length, 1, 'not known is never treated as read');
  res = await b.upload('/bids/new', {}, pdf(data));
  assert.match(res.text, /You already have this exact bid document/);
  assert.match(res.text, /main bid PDF, 2 pages: <span class="cov-ok">all pages read<\/span>/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bids').get().n, 1);
});

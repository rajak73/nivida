// The client note goes out under the consultant's firm name and phone, and nothing else.
// The product name must not be anywhere in it: body, footer, page title (the file name and the PDF title when the
// page is saved as PDF), the WhatsApp text or any link. These tests search every generated output for it.
import './env-trial.js';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, signup, giveConsent, fixture } from './helpers.js';
import { config } from '../src/config.js';
import { makeGstin } from '../src/lib/gstin.js';
import { gemBid, attachedFile } from './pdfgen.js';

const saved = { features: { ...config.features }, checked: [...config.note.checkedLangs] };
afterEach(() => {
  Object.assign(config.features, saved.features);
  config.note.checkedLangs = [...saved.checked];
});

// The product name in Latin, Devanagari and Gujarati letters. (In Hindi the word also means "tender", so a
// bid's own Hindi text could contain it; the bids used here do not.)
const PRODUCT_NAME = [/nivida/i, /निविदा/, /નિવિદા/];
const LANGS = ['en', 'hi', 'gu'];
const pdf = (data, name = 'bid.pdf') => ({ file: { name, type: 'application/pdf', data } });

const unescape = (t) => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Every form of one note page: what is on screen and printed, its title, its links, and the WhatsApp text. */
function outputsOf(res) {
  const html = res.text;
  const title = html.match(/<title>([^<]*)<\/title>/)[1];
  const links = [...html.matchAll(/(?:href|src|action)="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  const wa = links.find((l) => l.startsWith('https://wa.me/'));
  const whatsapp = decodeURIComponent(wa.split('?text=')[1]);
  const copyBox = unescape(html.match(/<textarea[^>]*>([^<]*)<\/textarea>/)[1]);
  return { html, title, links, whatsapp, copyBox, headers: JSON.stringify(res.headers) };
}

function assertNoProductName(res, where) {
  const out = outputsOf(res);
  for (const [form, value] of Object.entries({ 'screen and print': out.html, 'page title (file name and PDF title)': out.title, links: out.links.join('\n'), 'WhatsApp text': out.whatsapp, 'text to copy': out.copyBox, 'response headers': out.headers })) {
    for (const re of PRODUCT_NAME) assert.doesNotMatch(value, re, `${where}, ${form}: the product name must not appear`);
  }
  return out;
}

async function firmWithDetails(db, handle) {
  const b = await signup(handle);
  await b.post('/settings/firm', { name: 'Shah GeM Consultants', phone: '9876500011', email: 'desk@shahgem.example' });
  // Details the note must not show (stored from an earlier set-up).
  db.prepare("UPDATE firms SET legal_name = 'Shah Legal Entity LLP', gstin = ?, brand_note = 'Old tag line Rajkot'").run(makeGstin('24', 'AAQFS1234K'));
  return b;
}

test('label checklist: the client note shows only the firm name and phone, in every language and form, without the product name', async () => {
  const { db, handle } = makeApp();
  const b = await firmWithDetails(db, handle);
  await b.upload('/bids/new', { label: 'Client A' }, pdf(gemBid({ atcFile: true })));
  const bid = db.prepare('SELECT * FROM bids').get();
  // A readable attached file, and one that is only a scan (its line tells the reader to read it by hand).
  await b.upload(`/bids/${bid.id}/attachments`, { label: 'Buyer ATC' }, pdf(attachedFile([['1. The bidder must have a service centre in the district.', '2. Hard copies must reach the buyer within 5 days.']]), 'atc.pdf'));
  await b.upload(`/bids/${bid.id}/attachments`, { label: 'Scanned annexure' }, pdf(attachedFile(['scan']), 'annexure.pdf'));
  await b.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'go', note: 'CA certificate seen' });
  await b.post(`/bids/${bid.id}/marks`, { req_key: 'emd', mark: 'no_go', note: 'EMD not arranged yet' });

  const page = await b.get(`/bids/${bid.id}`);
  assert.match(page.text, new RegExp(`href="/bids/${bid.id}/note"`), 'the checklist links to the client note');

  for (const lang of LANGS) {
    const res = await b.get(`/bids/${bid.id}/note?lang=${lang}`);
    assert.equal(res.status, 200);
    const out = assertNoProductName(res, `note (${lang})`);

    // Who it is from: the firm name and phone, on screen and in the WhatsApp text.
    assert.match(out.html, /<div class="r-firm">Shah GeM Consultants<\/div>/);
    assert.match(out.html, /9876500011/);
    assert.match(out.whatsapp, /^Shah GeM Consultants · \+?\d*9876500011\n/);
    assert.equal(out.copyBox, out.whatsapp, 'the text to copy is the WhatsApp text');
    assert.equal(out.title, 'Client A — GEM/2099/B/1000001 · Shah GeM Consultants');

    // Nothing else about the firm or its people.
    for (const hidden of ['desk@shahgem.example', 'Shah Legal Entity LLP', 'GSTIN', 'Old tag line Rajkot', 'Rakesh Shah', 'owner@shahgem.in']) {
      assert.ok(!out.html.includes(hidden), `note (${lang}) does not show ${hidden}`);
      assert.ok(!out.whatsapp.includes(hidden));
    }
    // No header, menu or footer of the app around the note.
    assert.doesNotMatch(out.html, /class="topbar"|class="footer"|name="description"/);

    // The consultant's own marks and notes are in it; every line cites a page.
    assert.match(out.html, /CA certificate seen/);
    assert.match(out.html, /EMD not arranged yet/);
    assert.ok(out.html.includes('it is a scan and was not read'), 'the unread scan is named');
    const rows = out.html.split('<tr><td class="r-st r-m-').slice(1);
    assert.ok(rows.length >= 6, `the note has lines (${rows.length})`);
    for (const r of rows) assert.match(r, /<div class="r-cite">[^<]+\d/, 'a line cites its page');
    assert.match(out.whatsapp, /EMD|बयाना|બાના/);
  }

  // The words are in the language asked for.
  assert.match((await b.get(`/bids/${bid.id}/note?lang=en`)).text, /Bid check note/);
  assert.match((await b.get(`/bids/${bid.id}/note?lang=hi`)).text, /बोली जाँच नोट/);
  assert.match((await b.get(`/bids/${bid.id}/note?lang=gu`)).text, /બિડ તપાસ નોંધ/);
  // An unknown language falls back to English.
  assert.match((await b.get(`/bids/${bid.id}/note?lang=xx`)).text, /Bid check note/);
});

test('a note the program wrote when a line changed is not shown to the client', async () => {
  const { db, handle } = makeApp();
  const b = await firmWithDetails(db, handle);
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.post(`/bids/${bid.id}/marks`, { req_key: 'turnover', mark: 'go', note: 'seen' });
  await b.upload(`/bids/${bid.id}/versions`, {}, pdf(gemBid({ turnover: '25 Lakh (s)' })));
  const res = await b.get(`/bids/${bid.id}/note`);
  assert.doesNotMatch(res.text, /Your earlier mark/);
  assert.match((await b.get(`/bids/${bid.id}`)).text, /Your earlier mark \(Go\) was cleared/, 'the consultant still sees it on the checklist');
});

test('the note screen says which wording an AI model wrote, and account messages are never printed', async () => {
  const { db, handle } = makeApp();
  const b = await firmWithDetails(db, handle);
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();
  const caution = /written by an AI model\. No native reader has checked it yet/;
  assert.doesNotMatch((await b.get(`/bids/${bid.id}/note?lang=en`)).text, caution);
  for (const lang of ['hi', 'gu']) {
    const res = await b.get(`/bids/${bid.id}/note?lang=${lang}`);
    assert.match(res.text, caution, `${lang} wording is flagged until a reader has checked it`);
    assert.match(res.text, /<p class="notice warn no-print"/, 'the caution is for the consultant and is not printed');
  }
  config.note.checkedLangs = ['en', 'hi'];
  assert.doesNotMatch((await b.get(`/bids/${bid.id}/note?lang=hi`)).text, caution);
  assert.match((await b.get(`/bids/${bid.id}/note?lang=gu`)).text, caution);

  // "Your free trial ends in N days" is for the consultant: on a note it is shown on screen only.
  db.prepare('UPDATE firms SET trial_ends_at = ?').run(new Date(Date.now() + 3 * 86400000).toISOString());
  const res = await b.get(`/bids/${bid.id}/note`);
  assert.match(res.text, /<div class="no-print"><div class="notice warn"[^>]*>Your free trial ends/);
});

test('the older extra lines come back only with FEATURE_NOTE_FIRM_DETAILS', async () => {
  const { db, handle } = makeApp();
  const b = await firmWithDetails(db, handle);
  await b.upload('/bids/new', {}, pdf(gemBid()));
  const bid = db.prepare('SELECT * FROM bids').get();
  assert.equal(config.features.noteFirmDetails, false);
  assert.doesNotMatch((await b.get('/settings')).text, /Line under your name on client notes/);
  config.features.noteFirmDetails = true;
  const res = await b.get(`/bids/${bid.id}/note`);
  for (const shown of ['desk@shahgem.example', 'Shah Legal Entity LLP', 'Old tag line Rajkot']) assert.ok(res.text.includes(shown), `${shown} is shown when the switch is on`);
  assertNoProductName(res, 'note with firm details');
  assert.match((await b.get('/settings')).text, /Line under your name on client notes/);
});

test('client list on: the per-client note follows the same rule in every language and form', async () => {
  config.features.clientList = true;
  const { db, handle } = makeApp();
  const b = await firmWithDetails(db, handle);
  await b.post('/clients/new', { legal_name: 'Patel Steel Works', gstin: makeGstin('24', 'ABCPP1234F'), contact_phone: '9825099999', lang: 'gu', biz_type: 'trader', mse_class: 'micro', udyam_no: 'UDYAM-GJ-01-0099887' });
  const clientId = db.prepare('SELECT id FROM clients').get().id;
  await giveConsent(db, handle, b, clientId, { vault: '1' });
  await b.upload(`/clients/${clientId}/documents`, { doc_type: 'udyam_certificate', title: 'Udyam' }, {});
  await b.upload('/bids/new', {}, pdf(fixture('gem-2026-goods-oem.pdf')));
  const bid = db.prepare('SELECT * FROM bids').get();
  await b.upload(`/bids/${bid.id}/attachments`, { label: 'Scanned annexure' }, pdf(attachedFile(['scan']), 'annexure.pdf'));
  await b.post(`/bids/${bid.id}/check-all`);
  const bc = db.prepare('SELECT * FROM bid_clients').get();
  for (const lang of LANGS) {
    const res = await b.get(`/bids/${bid.id}/clients/${bc.id}/report?lang=${lang}`);
    assert.equal(res.status, 200);
    const out = assertNoProductName(res, `per-client note (${lang})`);
    assert.match(out.html, /<div class="r-firm">Shah GeM Consultants<\/div>/);
    assert.match(out.html, /9876500011/);
    assert.match(out.whatsapp, /^Shah GeM Consultants · \+?\d*9876500011: /);
    for (const hidden of ['desk@shahgem.example', 'Shah Legal Entity LLP', 'GSTIN ', 'Old tag line Rajkot', 'Rakesh Shah']) assert.ok(!out.html.includes(hidden), `per-client note (${lang}) does not show ${hidden}`);
  }
  // With the client list on, the label note is not offered.
  assert.equal((await b.get(`/bids/${bid.id}/note`)).status, 404);
});

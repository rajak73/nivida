// Offer v2: three versions, square-bracket placeholders, and the guard that keeps a page with a placeholder
// (or with a promise that is not built) from being published.
import './env-trial.js';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, Browser } from './helpers.js';
import { TEST_DIR } from './env.js';
import { config, productionConfigProblems } from '../src/config.js';
import { OFFER_VERSIONS, PLACEHOLDERS, OFFER_DEPENDS_ON, offerText, offerProblems, firstMessage, tokensIn } from '../src/content/offer.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSIONS = Object.keys(OFFER_VERSIONS);
const saved = structuredClone({ offer: config.offer, demo: config.demo, publicUrl: config.publicUrl, legalName: config.operator.legalName, gstin: config.operator.gstin, ai: config.ai.enabled });
const savedBuilt = OFFER_DEPENDS_ON.map((d) => d.built);

afterEach(() => {
  config.offer = structuredClone(saved.offer);
  config.demo = saved.demo;
  config.publicUrl = saved.publicUrl;
  config.operator.legalName = saved.legalName;
  config.operator.gstin = saved.gstin;
  config.ai.enabled = saved.ai;
  OFFER_DEPENDS_ON.forEach((d, i) => (d.built = savedBuilt[i]));
});

// Made-up values for tests only. They are never shown to anyone.
function fillEverything() {
  config.publicUrl = 'https://offer.test';
  config.operator.legalName = 'Test Legal Name';
  config.operator.gstin = '';
  config.offer = {
    v2: true,
    founderName: 'Test Founder',
    city: 'Test City',
    phone: '00000 00000',
    termsLink: '/terms',
    gstLine: { en: 'Test GST sentence.', hi: 'परीक्षण GST वाक्य।', 'hi-latn': 'Test GST vaakya.' },
    accuracyLine: { en: 'Test accuracy sentence.', hi: 'परीक्षण सटीकता वाक्य।', 'hi-latn': 'Test accuracy vaakya.' },
    aiTrainingLine: { en: 'Test training sentence.', hi: 'परीक्षण ट्रेनिंग वाक्य।', 'hi-latn': 'Test training vaakya.' },
  };
}
const markAllBuilt = () => OFFER_DEPENDS_ON.forEach((d) => (d.built = true));
const allLines = (t) => [t.audience, t.headline, t.lead, ...Object.values(t.ui), ...t.sections.flatMap((s) => [s.title, ...s.items]), ...t.firstMessage];

test('the switch is off by default: the old landing and pricing pages are unchanged', async () => {
  assert.equal(config.offer.v2, false);
  const { handle } = makeApp();
  const b = new Browser(handle);
  const home = await b.get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /One bid upload\. Every client checked\./);
  assert.equal((await b.get('/pricing')).status, 200);
  assert.deepEqual(productionConfigProblems(config).filter((p) => p.startsWith('Offer')), []);
});

test('the three versions carry the same sections, the same placeholders and all the honest limits', () => {
  const en = offerText('en');
  assert.deepEqual(en.sections.map((s) => s.id), ['get', 'not', 'chatbot', 'promises', 'price', 'start', 'who', 'limits']);
  for (const v of VERSIONS) {
    const t = offerText(v);
    assert.equal(t.lang, OFFER_VERSIONS[v].lang);
    assert.deepEqual(t.sections.map((s) => [s.id, s.items.length]), en.sections.map((s) => [s.id, s.items.length]), `${v}: same sections and line counts as English`);
    const used = new Set(allLines(t).flatMap(tokensIn));
    for (const token of Object.keys(PLACEHOLDERS)) assert.ok(used.has(token), `${v} uses ${token}`);
    // Honest limits: five on the page, three in the first message plus a link to the rest.
    assert.equal(t.sections.find((s) => s.id === 'limits').items.length, 5);
    assert.equal(t.firstMessage.filter((l) => /^[123]\. /.test(l)).length, 3);
    assert.ok(t.firstMessage.some((l) => l.includes('[OFFER LINK]')));
    // The numbers on the page are the plan's prices and limits only.
    const text = allLines(t).join('\n');
    for (const n of ['Rs 99', 'Rs 499', 'Rs 999']) assert.ok(text.includes(n), `${v} has ${n}`);
    assert.doesNotMatch(text, /%/, `${v}: no percentage anywhere (the accuracy line is a placeholder)`);
  }
  assert.equal(VERSIONS.length, 3);
  // Devanagari really is Devanagari, and the Roman version really has none.
  assert.match(offerText('hi').headline, /[\u0900-\u097F]/);
  assert.doesNotMatch(allLines(offerText('hi-latn')).join(''), /[\u0900-\u097F]/);
});

test('the offer text has no contracts, invoices or client list, and no borrowed trust', () => {
  const text = allLines(offerText('en')).join('\n');
  assert.doesNotMatch(text, /contract|invoice|client list|client vault|client record/i);
  assert.doesNotMatch(text, /trusted by|testimonial|\brated\b|\bstars?\b|\d[\d,]*\+?\s+(consultants|customers|users|firms|sellers)/i);
  assert.match(text, /We have no customers and no reviews yet\./);
  // Nothing only the team knows is typed into the text: no phone-like or GSTIN-like strings.
  for (const v of VERSIONS) {
    const all = allLines(offerText(v)).join('\n');
    assert.doesNotMatch(all, /\d{5}[\s-]?\d{5}/, `${v}: no phone number`);
    assert.doesNotMatch(all, /\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}\b/, `${v}: no GSTIN`);
    assert.doesNotMatch(all, /https?:\/\//, `${v}: no hard-coded link`);
  }
});

test('the line about who reads the files says the truth for the AI switch', () => {
  for (const v of VERSIONS) {
    const off = offerText(v, { aiOn: false }).sections.find((s) => s.id === 'limits').items[1];
    const on = offerText(v, { aiOn: true }).sections.find((s) => s.id === 'limits').items[1];
    assert.notEqual(off, on);
    assert.match(off, /\[ACCURACY LINE\]/);
    assert.match(on, /\[ACCURACY LINE\]/);
  }
  assert.match(offerText('en', { aiOn: false }).sections.at(-1).items[1], /No AI model reads your files in this version/);
  assert.match(offerText('en', { aiOn: true }).sections.at(-1).items[1], /An AI model also reads the buyer’s special terms/);
});

test('a draft in demo mode renders all three versions for a phone, with the placeholders marked', async () => {
  config.offer.v2 = true;
  config.demo = true;
  const { handle } = makeApp();
  const b = new Browser(handle);
  for (const v of VERSIONS) {
    const res = await b.get(`/?v=${v}`);
    const lang = OFFER_VERSIONS[v].lang;
    assert.equal(res.status, 200, v);
    assert.match(res.text, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.ok(res.text.includes(`<html lang="${lang}">`), `${v}: page language`);
    assert.ok(res.text.includes(`<article class="offer" lang="${lang}">`));
    assert.match(res.text, /<meta name="robots" content="noindex">/, 'a draft is not indexed');
    for (const token of Object.keys(PLACEHOLDERS)) assert.ok(res.text.includes(`<mark class="ph">${token}</mark>`), `${v}: ${token} is shown as a placeholder`);
    for (const id of ['get', 'not', 'chatbot', 'promises', 'price', 'start', 'who', 'limits']) assert.ok(res.text.includes(`<section id="${id}"`), `${v}: section ${id}`);
    assert.ok(res.text.includes(offerText(v).headline));
    assert.ok(res.text.includes(offerText(v).draft));
    // The other two versions are one tap away.
    for (const other of VERSIONS.filter((x) => x !== v)) assert.ok(res.text.includes(`href="/?v=${other}"`));
    // Removed from the page: contracts, invoices, client list, the old pricing link.
    assert.doesNotMatch(res.text, /Client vault|After you win|\/pricing"|How it works/);
  }
  // An unknown version falls back to English.
  assert.ok((await b.get('/?v=xx')).text.includes('<html lang="en">'));
  // The page is laid out in one column, with nothing wider than the screen.
  const css = readFileSync(join(ROOT, 'public/styles.css'), 'utf8');
  assert.match(css, /\.offer \{ max-width: 760px; margin: 0 auto; overflow-wrap: anywhere; \}/);
});

test('outside demo mode a page with a placeholder left is never served', async () => {
  config.offer.v2 = true;
  config.demo = false;
  const { handle } = makeApp();
  const b = new Browser(handle);
  for (const v of VERSIONS) {
    const res = await b.get(`/?v=${v}`);
    assert.equal(res.status, 503);
    assert.deepEqual(tokensIn(res.text), [], 'no placeholder reaches the page');
    assert.match(res.text, /This page is not published yet\./);
    assert.match(res.text, /noindex/);
  }
  // Filled placeholders are not enough while the page promises something that is not built.
  fillEverything();
  markAllBuilt();
  OFFER_DEPENDS_ON[0].built = false;
  assert.equal((await b.get('/')).status, 503);
});

test('with every placeholder filled and every promise built, the page is published with no placeholder', async () => {
  fillEverything();
  markAllBuilt();
  config.demo = false;
  assert.deepEqual(offerProblems(config), []);
  const { handle } = makeApp();
  const b = new Browser(handle);
  for (const v of VERSIONS) {
    const res = await b.get(`/?v=${v}`);
    assert.equal(res.status, 200, v);
    assert.deepEqual(tokensIn(res.text), []);
    assert.doesNotMatch(res.text, /class="ph"|noindex/);
    for (const value of ['Test Founder', 'Test City', '00000 00000', 'Test Legal Name', config.offer.gstLine[v], config.offer.accuracyLine[v], config.offer.aiTrainingLine[v]]) assert.ok(res.text.includes(value), `${v}: shows ${value}`);
    assert.ok(res.text.includes('<a href="/terms">/terms</a>'));
    const msg = firstMessage(config, v);
    assert.deepEqual(tokensIn(msg), []);
    assert.ok(msg.includes(`https://offer.test/?v=${v}#limits`), 'the first message links to the honest limits');
    assert.ok(msg.includes('Test Founder'));
  }
  // The old pricing page gives way to the price section of the offer.
  const pricing = await b.get('/pricing', { follow: false });
  assert.equal(pricing.status, 303);
  assert.equal(pricing.headers.Location, '/#price');
});

test('the start-up check fails while any placeholder is left or a promise is not built', () => {
  fillEverything();
  markAllBuilt();
  assert.deepEqual(productionConfigProblems(config).filter((p) => p.startsWith('Offer')), []);

  config.offer.accuracyLine.hi = '';
  assert.deepEqual(offerProblems(config), ['Offer, हिन्दी: [ACCURACY LINE] is not filled (set OFFER_ACCURACY_LINE_HI)']);
  assert.ok(productionConfigProblems(config).includes('Offer, हिन्दी: [ACCURACY LINE] is not filled (set OFFER_ACCURACY_LINE_HI)'));

  fillEverything();
  config.offer.founderName = '[FOUNDER NAME]';
  assert.ok(offerProblems(config).some((p) => /OFFER_FOUNDER_NAME still has square brackets/.test(p)), 'a placeholder pasted as a value is caught');

  fillEverything();
  config.publicUrl = '';
  assert.ok(offerProblems(config).some((p) => /PUBLIC_URL is not set/.test(p)));

  fillEverything();
  config.operator.gstin = '24ABCDE1234F1Z5';
  assert.ok(offerProblems(config).some((p) => /must show that GSTIN/.test(p)), 'the GST line must agree with the GSTIN on the bill');

  fillEverything();
  config.offer.termsLink = 'javascript:alert(1)';
  assert.ok(offerProblems(config).some((p) => /OFFER_TERMS_LINK must be/.test(p)));

  // The offer says no client details are needed, so it cannot go out with the client list switched on.
  fillEverything();
  config.features.clientList = true;
  assert.ok(offerProblems(config).some((p) => /FEATURE_CLIENT_LIST is on/.test(p)));
  config.features.clientList = false;

  fillEverything();
  OFFER_DEPENDS_ON.forEach((d) => (d.built = false));
  const unbuilt = offerProblems(config);
  assert.equal(unbuilt.length, OFFER_DEPENDS_ON.length);
  assert.ok(unbuilt.every((p) => /is not built yet$/.test(p)));

  // Nothing is filled by default: every placeholder of every version is reported.
  config.offer = structuredClone(saved.offer);
  config.operator.legalName = '';
  const empty = offerProblems(config);
  for (const v of VERSIONS) for (const token of Object.keys(PLACEHOLDERS)) assert.ok(empty.some((p) => p.includes(`${OFFER_VERSIONS[v].label}: ${token} is not filled`)), `${v} ${token}`);
});

test('the command-line check and the go-live preflight both stop while a placeholder is left', () => {
  const node = process.execPath;
  const env = { ...process.env, NIVIDA_DEMO: '', OFFER_V2: '1' };
  const check = spawnSync(node, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts/offer.js'), 'check'], { env, encoding: 'utf8' });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /\[ACCURACY LINE\] is not filled \(set OFFER_ACCURACY_LINE\)/);

  const msg = spawnSync(node, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts/offer.js'), 'first-message', '--version', 'hi'], { env, encoding: 'utf8' });
  assert.equal(msg.status, 1, 'the first message is not printed for sending while it has placeholders');
  assert.equal(msg.stdout, '');
  const draft = spawnSync(node, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts/offer.js'), 'first-message', '--version', 'hi', '--draft'], { env, encoding: 'utf8' });
  assert.equal(draft.status, 0);
  assert.match(draft.stdout, /DRAFT: do not send/);
  assert.match(draft.stdout, /\[FOUNDER NAME\]/);

  // A settings file that is otherwise complete still fails preflight once OFFER_V2=1 has an empty placeholder.
  const dir = mkdtempSync(join(TEST_DIR, 'offer-'));
  try {
    const file = join(dir, 'site.env');
    const base = [
      'PUBLIC_URL=https://www.offer-test.in',
      'SITE_DOMAIN=www.offer-test.in',
      'OPERATOR_LEGAL_NAME=Test Legal Name',
      'OPERATOR_ADDRESS=Test address',
      'OPERATOR_EMAIL=help@offer-test.in',
      'GRIEVANCE_OFFICER=Test Officer',
      'GRIEVANCE_EMAIL=g@offer-test.in',
      'ADMIN_EMAIL=a@offer-test.in',
      'SMS_PROVIDER=2factor',
      'SMS_API_KEY=test',
      'EMAIL_PROVIDER=webhook',
      'EMAIL_WEBHOOK_URL=https://hooks.offer-test.in/x',
    ];
    const run = (extra) => {
      writeFileSync(file, [...base, ...extra].join('\n'));
      const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OFFER_|NIVIDA_DEMO|PUBLIC_URL)/.test(k)));
      return spawnSync(node, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts/preflight.js'), file], { env: clean, encoding: 'utf8' });
    };
    const off = run(['OFFER_V2=0']);
    assert.equal(off.status, 0, off.stderr);
    const on = run(['OFFER_V2=1', 'OFFER_FOUNDER_NAME=Test Founder']);
    assert.equal(on.status, 1);
    assert.match(on.stderr, /\[ACCURACY LINE\] is not filled/);
    assert.doesNotMatch(on.stderr, /\[FOUNDER NAME\] is not filled/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

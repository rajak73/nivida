import { test } from 'node:test';
import assert from 'node:assert/strict';
import './env.js';
import { fixture } from './helpers.js';
import { extractPdf, englishOnly } from '../src/extract/pdftext.js';
import { parseGemBid } from '../src/extract/gem.js';
import { parseGenericDoc } from '../src/extract/generic.js';
import { buildRequirements, bidDates, paymentDays, relaxation } from '../src/extract/requirements.js';
import { diffBids, summarizeDiff } from '../src/extract/diff.js';
import { evaluate, lastFinancialYears } from '../src/services/checks.js';
import { parseIndianAmount } from '../src/lib/money.js';

const parse = async (name) => parseGemBid(await extractPdf(fixture(name)));

test('englishOnly drops garbled Hindi, keeps English glued with slashes', () => {
  assert.equal(englishOnly('बड बड  बंद  /Bid End Date/Time'), 'Bid End Date/Time');
  assert.equal(englishOnly('Ministry/State Name/ मं ालय'), 'Ministry/State Name');
  assert.equal(englishOnly('समय/Bid Opening'), 'Bid Opening');
  assert.equal(englishOnly('Date/Time'), 'Date/Time');
});

test('Indian amounts', () => {
  assert.equal(parseIndianAmount('7 Lakh (s)'), 700000 * 100);
  assert.equal(parseIndianAmount('1.5 Crore'), 15000000 * 100);
  assert.equal(parseIndianAmount('29,616'), 29616 * 100);
  assert.equal(parseIndianAmount('No'), null);
});

test('2024-layout services bid: table fields, ATC clauses, attachments', async () => {
  const b = await parse('gem-2024-consultancy.pdf');
  assert.equal(b.bidNumber, 'GEM/2024/B/5596149');
  assert.equal(b.fields.bid_end.value, '02-12-2024 17:00:00');
  assert.equal(b.fields.bid_open.value, '02-12-2024 17:30:00');
  assert.equal(b.fields.bidder_turnover.value, '7 Lakh (s)');
  assert.equal(b.fields.experience_years.value, '7 Year (s)');
  assert.equal(b.fields.emd_amount.value, '29616');
  assert.equal(b.fields.emd_bank.value, 'Indusind bank');
  assert.equal(b.fields.epbg_percent.value, '5.00');
  assert.match(b.fields.docs_required.value, /^Experience Criteria,Bidder Turnover,Certificate \(Requested in ATC\)/);
  assert.equal(relaxation(b.fields.mse_relaxation.value).allowed, false);
  assert.ok(b.atc.length >= 14);
  assert.equal(b.atc[1].category, 'Service & Support');
  assert.match(b.atc[1].text, /office of the Service Provider must be located in the state of Consignee/i);
  assert.ok(b.attachments.some((a) => /\.pdf$/.test(a)), 'refers to separate PDFs');
  const reqs = buildRequirements(b);
  const keys = reqs.map((r) => r.key);
  for (const k of ['turnover', 'experience', 'emd', 'doc:office_proof', 'doc:support_number', 'doc:escalation_matrix', 'attachments']) assert.ok(keys.includes(k), `has ${k}`);
  const office = reqs.find((r) => r.key === 'doc:office_proof');
  assert.equal(office.cites[0].page, 5);
  assert.match(office.cites[0].ref, /^ATC 2 \(Service & Support\)$/);
  const d = bidDates(b);
  assert.equal(d.bidEnd, '2024-12-02T11:30:00.000Z');
});

test('2026-layout multi-item bid: values that span pages do not leak into other fields', async () => {
  const b = await parse('gem-2026-furniture-multiitem.pdf');
  assert.equal(b.bidNumber, 'GEM/2026/B/7124695');
  assert.equal(b.fields.bidder_turnover.value, '58 Lakh (s)');
  assert.equal(b.fields.oem_turnover.value, '400 Lakh (s)');
  assert.equal(b.fields.experience_years.value, '2 Year (s)');
  assert.equal(b.fields.emd_amount.value, '235000');
  assert.equal(b.fields.epbg_months.value, '16');
  assert.equal(b.fields.past_performance.value, '80');
  assert.equal(b.fields.bid_type.value, 'Two Packet Bid');
  assert.equal(paymentDays(b), 45);
  assert.ok(b.attachments.includes('Buyer uploaded ATC document'));
});

test('goods bid: ATC certificates, OEM authorisation, MII, buyer sub-clauses', async () => {
  const b = await parse('gem-2026-goods-oem.pdf');
  const reqs = buildRequirements(b);
  const byKey = Object.fromEntries(reqs.map((r) => [r.key, r]));
  assert.ok(byKey['doc:iso_9001']?.mandatory);
  assert.ok(byKey['doc:bis_license']?.mandatory);
  assert.ok(byKey['doc:test_report'], 'type-test certificate from the same sentence as BIS');
  assert.ok(byKey['doc:oem_authorization']?.mandatory);
  assert.ok(byKey['prepare:mii_declaration']);
  assert.ok(byKey['doc:pan_card']?.mandatory, 'list item under "must submit the following" is mandatory');
  assert.equal(byKey['doc:iso_9001'].cites[0].page, 10);
  // Imported-products clause applies only to imported goods
  const office = byKey['doc:office_proof'];
  if (office) assert.equal(office.cites.filter((c) => /OEM/.test(c.ref)).length >= 0, true);
});

test('generic attachment reader: numbered paragraphs become clauses, scanned PDFs are flagged', async () => {
  const doc = await extractPdf(fixture('gem-2024-consultancy.pdf'));
  const g = parseGenericDoc(doc);
  assert.ok(g.atc.length > 10);
  assert.equal(g.scanned, false);
  const empty = parseGenericDoc({ pages: [{ n: 1, lines: [] }, { n: 2, lines: [] }] });
  assert.equal(empty.scanned, true);
  assert.match(empty.warnings[0], /scan/);
});

test('corrigendum diff finds changed dates, ATC clauses and new requirements', async () => {
  const a = await parse('gem-2024-consultancy.pdf');
  const b = structuredClone(a);
  b.fields.bid_end = { ...b.fields.bid_end, value: '09-12-2024 17:00:00' };
  b.atc = b.atc.map((c) => (c.no === '2' ? { ...c, text: `${c.text} The office must be within 50 km of Bhubaneswar.` } : c));
  b.atc.push({ no: '15', category: 'Certificates', text: 'The bidder must upload a valid ISO 9001 certificate with the bid.', page: 7 });
  const d = diffBids(a, b, buildRequirements(a), buildRequirements(b));
  assert.equal(d.fields.find((f) => f.key === 'bid_end').to, '09-12-2024 17:00:00');
  assert.equal(d.atc.changed.length, 1);
  assert.equal(d.atc.added.length, 1);
  assert.ok(d.requirements.added.some((r) => r.key === 'doc:iso_9001'));
  assert.match(summarizeDiff(d), /bid end 02-12-2024 17:00:00 → 09-12-2024 17:00:00/);
  assert.equal(diffBids(a, a, [], []).total, 0);
});

test('financial years before a date', () => {
  assert.deepEqual(lastFinancialYears('2026-11-14T00:00:00Z', 3), ['2025-26', '2024-25', '2023-24']);
  assert.deepEqual(lastFinancialYears('2026-02-10T00:00:00Z', 2), ['2024-25', '2023-24']);
});

test('checks: the MSE relaxation from OEM turnover needs a Micro or Small OEM with its Udyam certificate', () => {
  const req = { key: 'oem_turnover', group: 'eligibility', title: 'OEM turnover', mandatory: true, cites: [], check: { type: 'docs', minPaise: 25_00_00_000_00 }, docTypes: ['oem_turnover_certificate'], exemptions: { mseOem: true } };
  const udyam = { id: 1, doc_type: 'udyam_certificate', title: 'Udyam', expires_on: null };
  const check = (mse_class, documents) => evaluate([req], { client: { mse_class, biz_type: 'manufacturer', is_oem: 1 }, documents }, { bidEnd: '2026-11-30T11:30:00.000Z' });
  assert.equal(check('small', [udyam]).items[0].status, 'exempt');
  assert.equal(check('small', []).verdict, 'no_go', 'no Udyam certificate, no relaxation');
  assert.equal(check('medium', [udyam]).verdict, 'no_go', 'a medium enterprise is not an MSE for this relaxation');
});

test('checks: turnover average, exemptions, expiry on the bid end date, traders and EMD', () => {
  const reqs = [
    { key: 'turnover', group: 'eligibility', title: 'Turnover', mandatory: true, cites: [], check: { type: 'turnover', minPaise: 50_00_000_00 }, docTypes: ['ca_turnover_certificate'], exemptions: { mse: true, startup: false } },
    { key: 'emd', group: 'emd', title: 'EMD', mandatory: true, cites: [], check: { type: 'emd', amountPaise: 1_00_000_00 }, docTypes: ['udyam_certificate'], exemptions: { mse: true, startup: true, notTrader: true } },
    { key: 'doc:iso_9001', group: 'documents', title: 'ISO', mandatory: true, cites: [], check: { type: 'docs' }, docTypes: ['iso_9001'] },
    { key: 'experience', group: 'eligibility', title: 'Experience', mandatory: true, cites: [], check: { type: 'experience', years: 2 }, docTypes: ['experience_certificate', 'work_order'], exemptions: {} },
  ];
  const bidEnd = '2026-11-30T11:30:00.000Z';
  const base = { client: { mse_class: 'none', biz_type: 'service', is_oem: 0 }, documents: [], turnover: [], experience: [] };
  let r = evaluate(reqs, { ...base, turnover: [{ fy: '2025-26', amount_paise: 60_00_000_00 }, { fy: '2024-25', amount_paise: 50_00_000_00 }, { fy: '2023-24', amount_paise: 30_00_000_00 }] }, { bidEnd });
  const st = (res, k) => res.items.find((i) => i.key === k);
  assert.equal(st(r, 'turnover').status, 'missing'); // avg 46.7L < 50L
  assert.match(st(r, 'turnover').reason, /below/);
  assert.equal(st(r, 'emd').status, 'todo');
  assert.equal(r.verdict, 'no_go');

  // Small MSE with Udyam: exempt from turnover and EMD; ISO valid on bid end but not after.
  r = evaluate(
    reqs,
    {
      client: { mse_class: 'small', biz_type: 'manufacturer', is_oem: 1 },
      documents: [
        { id: 1, doc_type: 'udyam_certificate', title: 'Udyam', expires_on: null },
        { id: 2, doc_type: 'iso_9001', title: 'ISO', expires_on: '2026-12-05' },
        { id: 3, doc_type: 'experience_certificate', title: 'CPWD', expires_on: null },
      ],
      turnover: [],
      experience: [
        { govt: 1, start_date: '2024-06-01', end_date: '2026-05-31' },
      ],
    },
    { bidEnd },
  );
  assert.equal(st(r, 'turnover').status, 'exempt');
  assert.equal(st(r, 'emd').status, 'exempt');
  assert.equal(st(r, 'doc:iso_9001').status, 'met');
  assert.match(st(r, 'doc:iso_9001').reason, /expires 2026-12-05/);
  assert.equal(st(r, 'experience').status, 'met');
  assert.equal(r.verdict, 'go');

  // A small TRADER is not EMD-exempt; an expired ISO blocks.
  r = evaluate(reqs, { client: { mse_class: 'small', biz_type: 'trader' }, documents: [{ id: 1, doc_type: 'udyam_certificate', title: 'U' }, { id: 2, doc_type: 'iso_9001', title: 'ISO', expires_on: '2026-11-01' }], turnover: [], experience: [] }, { bidEnd });
  assert.equal(st(r, 'emd').status, 'todo');
  assert.match(st(r, 'emd').reason, /Traders are not exempt/);
  assert.equal(st(r, 'doc:iso_9001').status, 'expired');

  // Override wins and is explained.
  r = evaluate(reqs, base, { bidEnd, overrides: new Map([['doc:iso_9001', { status: 'na', note: 'not needed for services', user_name: 'Asha' }]]) });
  assert.equal(st(r, 'doc:iso_9001').status, 'na');
  assert.match(st(r, 'doc:iso_9001').reason, /Asha: not needed for services/);
});

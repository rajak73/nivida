// Accuracy back-test: compare the parser + requirement rules with independent gold labels.
// Usage: node scripts/backtest.js [corpusDir] [--json] [--verbose]
// corpusDir defaults to ~/nivida-corpus/holdout (expects raw/*.pdf or text/*.json, and labels/*.json).
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractPdf } from '../src/extract/pdftext.js';
import { parseGemBid } from '../src/extract/gem.js';
import { buildRequirements, relaxation } from '../src/extract/requirements.js';
import { parseIndianAmount } from '../src/lib/money.js';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--')) || join(process.env.HOME, 'nivida-corpus/holdout');
const verbose = args.includes('--verbose');
const labelsDir = join(dir, 'labels');
const ids = readdirSync(labelsDir).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort();

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const yesNo = (v) => (v == null ? null : /^\s*yes/i.test(v) ? true : /^\s*no/i.test(v) ? false : null);
const relax = (v) => {
  if (v == null) return null;
  const r = relaxation(v);
  return r.allowed ? (r.partial ? 'partial' : 'yes') : /^\s*no/i.test(v) ? 'no' : null;
};
const normDate = (s) => (s ? String(s).trim().replace(/\s+/g, ' ') : null);
const docsList = (v) =>
  v
    ? String(v)
        .split('*')[0]
        .split(',')
        .map((x) => x.trim().toLowerCase().replace(/\s+/g, ' '))
        .filter(Boolean)
        .sort()
    : null;

function predicted(bid) {
  const f = bid.fields;
  const emdAmt = parseIndianAmount(f.emd_amount?.value);
  const pay = (f.payment_timelines?.value || '').match(/within\s+(\d{1,3})\s*days[^.]*\bCRAC\b/i);
  return {
    bid_number: bid.bidNumber,
    bid_end: normDate(f.bid_end?.value),
    bid_open: normDate(f.bid_open?.value),
    turnover_min_rupees: f.bidder_turnover ? (parseIndianAmount(f.bidder_turnover.value) ?? 0) / 100 || null : null,
    oem_turnover_min_rupees: f.oem_turnover ? (parseIndianAmount(f.oem_turnover.value) ?? 0) / 100 || null : null,
    experience_years: f.experience_years ? num((f.experience_years.value.match(/(\d+)/) || [])[1]) : null,
    past_performance_percent: f.past_performance ? num((f.past_performance.value.match(/(\d+)/) || [])[1]) : null,
    mse_relaxation: relax(f.mse_relaxation?.value),
    startup_relaxation: relax(f.startup_relaxation?.value),
    emd_required: f.emd_required ? yesNo(f.emd_required.value) : emdAmt ? true : null,
    emd_amount_rupees: emdAmt && !/^\s*no/i.test(f.emd_required?.value || '') ? emdAmt / 100 : null,
    epbg_percent: f.epbg_percent ? Number(f.epbg_percent.value) || null : null,
    mii_compliance: f.mii_compliance ? yesNo(f.mii_compliance.value) : null,
    mse_purchase_preference: f.mse_purchase_preference ? yesNo(f.mse_purchase_preference.value) : null,
    docs_required: docsList(f.docs_required?.value),
    payment_days_after_crac: pay ? Number(pay[1]) : null,
    has_attachments: (bid.attachments || []).length > 0,
  };
}

const FIELDS = [
  'bid_number',
  'bid_end',
  'bid_open',
  'turnover_min_rupees',
  'oem_turnover_min_rupees',
  'experience_years',
  'past_performance_percent',
  'mse_relaxation',
  'startup_relaxation',
  'emd_required',
  'emd_amount_rupees',
  'epbg_percent',
  'mii_compliance',
  'mse_purchase_preference',
  'docs_required',
  'payment_days_after_crac',
  'has_attachments',
];

function eq(field, a, b) {
  if (field === 'docs_required') return JSON.stringify(a || null) === JSON.stringify(docsList(Array.isArray(b) ? b.join(',') : b) || null);
  if (a === null || a === undefined) return b === null || b === undefined;
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  return String(a) === String(b);
}

/** Which requirement keys cover a labelled doc_type. */
function covers(reqs, docType, page) {
  const active = reqs.filter((r) => r.group !== 'conditions');
  const understood = active.some((r) => {
    if (docType.startsWith('action_')) return r.key === `action:${docType.slice(7)}`;
    if (['mii_declaration', 'boq_compliance', 'price_breakup', 'undertaking', 'bid_security_declaration', 'emd_instrument', 'technical_proposal'].includes(docType))
      return r.key === `prepare:${docType}` || (docType === 'emd_instrument' && r.key === 'emd') || (docType === 'undertaking' && r.key === 'doc:non_blacklisting');
    return (r.docTypes || []).includes(docType) || r.key === `doc:${docType}`;
  });
  const surfaced = understood || active.some((r) => r.group === 'review' && r.cites.some((c) => c.page === page));
  return { understood, surfaced };
}

const results = [];
const fieldStats = Object.fromEntries(FIELDS.map((f) => [f, { agree: 0, total: 0, misses: [] }]));
let reqTotal = 0;
let reqUnderstood = 0;
let reqSurfaced = 0;
let mandTotal = 0;
let mandMissed = 0;
let extra = 0;
let extraList = [];
const missedList = [];

for (const id of ids) {
  const label = JSON.parse(readFileSync(join(labelsDir, `${id}.json`), 'utf8'));
  let doc;
  const tj = join(dir, 'text', `${id}.json`);
  if (existsSync(tj)) doc = JSON.parse(readFileSync(tj, 'utf8'));
  else doc = await extractPdf(readFileSync(join(dir, 'raw', `${id}.pdf`)));
  const bid = parseGemBid(doc);
  const reqs = buildRequirements(bid);
  const pred = predicted(bid);
  for (const f of FIELDS) {
    let lv = label[f];
    if (f === 'payment_days_after_crac' && lv == null) continue; // labels leave SDAC-based timelines null
    if (f === 'emd_amount_rupees' && lv == null && pred[f] == null) {
      fieldStats[f].agree++;
      fieldStats[f].total++;
      continue;
    }
    const s = fieldStats[f];
    s.total++;
    if (eq(f, pred[f], lv)) s.agree++;
    else s.misses.push({ id, predicted: pred[f], label: lv });
  }
  // ATC requirements
  const labelled = (label.atc_requirements || []).filter((r) => r.doc_type && r.doc_type !== 'other');
  const types = new Set();
  for (const r of labelled) {
    if (types.has(r.doc_type)) continue;
    types.add(r.doc_type);
    reqTotal++;
    const c = covers(reqs, r.doc_type, r.page);
    if (c.understood) reqUnderstood++;
    if (c.surfaced) reqSurfaced++;
    if (r.mandatory) {
      mandTotal++;
      if (!c.surfaced) mandMissed++;
    }
    if (!c.surfaced) missedList.push({ id, doc_type: r.doc_type, page: r.page, quote: r.quote });
  }
  // Extras: ATC-derived documents the labeller did not list (possible false positives).
  const labelTypes = new Set((label.atc_requirements || []).map((r) => r.doc_type));
  for (const r of reqs.filter((x) => x.source === 'atc' && (x.group === 'documents' || x.group === 'prepare' || x.group === 'actions'))) {
    const t = r.key.replace(/^doc:|^prepare:/, '').replace(/^action:/, 'action_');
    if (!labelTypes.has(t)) {
      extra++;
      extraList.push({ id, key: r.key, quote: r.cites[0]?.quote?.slice(0, 160) });
    }
  }
  results.push({ id, reqs: reqs.length });
}

const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const fieldAgree = FIELDS.reduce((s, f) => s + fieldStats[f].agree, 0);
const fieldTotal = FIELDS.reduce((s, f) => s + fieldStats[f].total, 0);
const lines = [];
lines.push(`# Nivida accuracy back-test`);
lines.push('');
lines.push(`Run on ${new Date().toISOString().slice(0, 10)} against ${ids.length} public GeM bids labelled independently by reading the text (${dir}). Whether this set is clean or a development set is recorded in docs/accuracy-history.md.`);
lines.push('');
lines.push(`## Summary`);
lines.push('');
lines.push(`| Measure | Result |`);
lines.push(`|---|---|`);
lines.push(`| Bid-table fields correct | ${fieldAgree} / ${fieldTotal} = **${pct(fieldAgree, fieldTotal)}** |`);
lines.push(`| ATC requirements surfaced (understood, or flagged on that page to read) | ${reqSurfaced} / ${reqTotal} = **${pct(reqSurfaced, reqTotal)}** |`);
lines.push(`| ATC requirements understood (right document type) | ${reqUnderstood} / ${reqTotal} = ${pct(reqUnderstood, reqTotal)} |`);
lines.push(`| Mandatory ATC requirements missed entirely | ${mandMissed} / ${mandTotal} |`);
lines.push(`| ATC items Nivida listed that the labeller did not (review these) | ${extra} |`);
lines.push('');
lines.push(`## Fields`);
lines.push('');
lines.push(`| Field | Correct |`);
lines.push(`|---|---|`);
for (const f of FIELDS) lines.push(`| ${f} | ${fieldStats[f].agree} / ${fieldStats[f].total} (${pct(fieldStats[f].agree, fieldStats[f].total)}) |`);
lines.push('');
lines.push(`## Field disagreements`);
lines.push('');
for (const f of FIELDS) for (const m of fieldStats[f].misses) lines.push(`- ${m.id} · ${f}: Nivida ${JSON.stringify(m.predicted)} vs label ${JSON.stringify(m.label)}`);
lines.push('');
lines.push(`## Requirements not surfaced`);
lines.push('');
for (const m of missedList) lines.push(`- ${m.id} p.${m.page} · ${m.doc_type}: "${String(m.quote || '').slice(0, 160)}"`);
lines.push('');
lines.push(`## Extra items (Nivida listed, label did not)`);
lines.push('');
for (const e of extraList) lines.push(`- ${e.id} · ${e.key}: "${e.quote || ''}"`);

const report = lines.join('\n');
if (args.includes('--write')) writeFileSync(join(process.cwd(), 'docs', 'accuracy.md'), report + '\n');
if (args.includes('--json')) console.log(JSON.stringify({ fieldAgree, fieldTotal, reqSurfaced, reqUnderstood, reqTotal, mandMissed, mandTotal, extra }));
else console.log(verbose ? report : report.split('\n## Field disagreements')[0]);

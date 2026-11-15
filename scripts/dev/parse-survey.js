import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGemBid } from '../../src/extract/gem.js';
const dir = join(process.env.HOME, 'nivida-corpus/text');
const files = readdirSync(dir).sort();
const cov = new Map(), unk = new Map();
let atcN = 0, atcDocs = 0, att = 0, nobid = 0;
const show = process.argv[2];
for (const f of files) {
  const p = parseGemBid(JSON.parse(readFileSync(join(dir, f))));
  if (show && f.startsWith(show)) { console.log(JSON.stringify(p, null, 1).slice(0, 12000)); }
  if (!p.bidNumber) nobid++;
  for (const k of Object.keys(p.fields)) cov.set(k, (cov.get(k) || 0) + 1);
  for (const o of p.otherFields) { const k = o.label.slice(0, 70); unk.set(k, (unk.get(k) || 0) + 1); }
  atcN += p.atc.length; if (p.atc.length) atcDocs++; if (p.attachments.length) att++;
}
if (show) process.exit(0);
console.log('docs', files.length, 'no bid number', nobid, 'docs with ATC', atcDocs, 'clauses', atcN, 'docs with attachments', att);
console.log([...cov].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k}:${c}`).join('  '));
console.log('--- unknown labels');
for (const [k, c] of [...unk].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(String(c).padStart(3), k);

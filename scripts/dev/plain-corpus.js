// Dev tool: write the English-only plain text that labelling agents read (one file per bid).
// Usage: node scripts/dev/plain-corpus.js <setDir>   (reads <setDir>/text/*.json, writes <setDir>/plain/*.txt)
// Format: "=== PAGE n ===" headers; the cells of one printed line joined by "   |   "; Hindi halves already removed
// by the extractor (seg.en). Run scripts/dev/extract-corpus.js <setDir> first.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/dev/plain-corpus.js <setDir>');
  process.exit(1);
}
const out = join(dir, 'plain');
mkdirSync(out, { recursive: true });
let n = 0;
for (const f of readdirSync(join(dir, 'text')).filter((x) => x.endsWith('.json')).sort()) {
  const doc = JSON.parse(readFileSync(join(dir, 'text', f), 'utf8'));
  const parts = [];
  for (const p of doc.pages) {
    parts.push(`=== PAGE ${p.n} ===`);
    for (const l of p.lines) {
      const cells = (l.segs || []).map((s) => (s.en ?? s.text ?? '').trim()).filter(Boolean);
      if (cells.length) parts.push(cells.join('   |   '));
    }
  }
  writeFileSync(join(out, f.replace(/\.json$/, '.txt')), parts.join('\n') + '\n');
  n++;
}
console.log('wrote', n, 'plain files to', out);

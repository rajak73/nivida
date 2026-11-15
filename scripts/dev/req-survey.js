import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGemBid } from '../../src/extract/gem.js';
import { buildRequirements } from '../../src/extract/requirements.js';
const dir = join(process.env.HOME, 'nivida-corpus/text');
const only = process.argv[2];
const groups = new Map(), keys = new Map();
let n = 0, review = 0;
for (const f of readdirSync(dir).sort()) {
  if (only && !f.startsWith(only)) continue;
  const bid = parseGemBid(JSON.parse(readFileSync(join(dir, f))));
  const reqs = buildRequirements(bid); n++;
  for (const r of reqs) { groups.set(r.group, (groups.get(r.group) || 0) + 1); if (r.group !== 'conditions' && r.group !== 'review') keys.set(r.key, (keys.get(r.key) || 0) + 1); if (r.group === 'review') review++; }
  if (only) for (const r of reqs) console.log(`[${r.group}] ${r.mandatory ? '*' : ' '} ${r.title} | ${r.docTypes.join(',')} | ${r.cites.map(c => 'p' + c.page + ' ' + c.ref).join('; ')}\n      ${(r.cites[0]?.quote || '').slice(0, 160)}`);
}
if (!only) { console.log('bids', n, 'review items', review); console.log([...groups].map(([k, v]) => `${k}:${v}`).join('  ')); console.log([...keys].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  ')); }

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = join(process.env.HOME, 'nivida-corpus/text');
const counts = new Map();
for (const f of readdirSync(dir)) {
  const d = JSON.parse(readFileSync(join(dir, f)));
  const seen = new Set();
  for (const p of d.pages.slice(0, 4)) for (const l of p.lines) {
    const k = l.en.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!k || seen.has(k)) continue; seen.add(k);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
}
const top = [...counts].filter(([, c]) => c >= 4).sort((a, b) => b[1] - a[1]);
for (const [k, c] of top.slice(0, 260)) console.log(String(c).padStart(3), k);

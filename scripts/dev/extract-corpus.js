// Dev tool: extract every corpus PDF to JSON (pages + lines) once, for parser work and back-tests.
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { extractPdf } from '../../src/extract/pdftext.js';

const root = process.argv[2] || join(process.env.HOME, 'nivida-corpus');
const raw = join(root, 'raw');
const out = join(root, 'text');
mkdirSync(out, { recursive: true });
let done = 0;
for (const f of readdirSync(raw).filter((x) => x.endsWith('.pdf')).sort()) {
  const dest = join(out, f.replace(/\.pdf$/, '.json'));
  if (existsSync(dest)) continue;
  try {
    const r = await extractPdf(readFileSync(join(raw, f)));
    writeFileSync(dest, JSON.stringify(r));
    done++;
  } catch (e) {
    console.error(f, e.message);
  }
}
console.log('extracted', done);

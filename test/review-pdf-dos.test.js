// Security review repro S-14 (docs/review-1-security.md): a ~50 KB crafted PDF stalls the whole server.
// Asserts the safe behaviour and is marked `todo` while the bug is open (see review-security.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { makeApp, signup } from './helpers.js';

/** One tall page (MediaBox height 1,000,000) with `n` one-letter text items, each on its own baseline. */
function hostilePdf(n) {
  let content = 'BT /F1 10 Tf\n';
  for (let i = 0; i < n; i++) content += `1 0 0 1 10 ${i * 3} Tm (a) Tj\n`;
  content += 'ET';
  const data = deflateSync(Buffer.from(content));
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 1000000] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
  ];
  const parts = [Buffer.from('%PDF-1.4\n')];
  let off = parts[0].length;
  const offs = [];
  for (const [i, o] of objs.entries()) {
    offs.push(off);
    const b = Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`);
    parts.push(b);
    off += b.length;
  }
  offs.push(off);
  const head = Buffer.from(`5 0 obj\n<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`);
  const tail = Buffer.from('\nendstream\nendobj\n');
  parts.push(head, data, tail);
  off += head.length + data.length + tail.length;
  parts.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${off}\n%%EOF\n`));
  return Buffer.concat(parts);
}

test('S-14 one small crafted PDF upload must not block the event loop for seconds', async () => {
  const { handle } = makeApp();
  const b = await signup(handle);
  const pdf = hostilePdf(20000);
  let last = Date.now();
  let stall = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    stall = Math.max(stall, now - last - 10);
    last = now;
  }, 10);
  const t0 = Date.now();
  await b.upload('/bids/new', {}, { file: { name: 'bid.pdf', type: 'application/pdf', data: pdf } });
  const took = Date.now() - t0;
  clearInterval(timer);
  // Real 120-page bids take well under a second per page; 120 such pages (shared content stream) ~ 120 x this.
  // The security property is that other requests keep running (no long stall); total time varies with machine load.
  assert.ok(stall < 1000 && took < 20000, `a ${pdf.length}-byte, 1-page PDF took ${took} ms and froze every other request for up to ${stall} ms`);
});

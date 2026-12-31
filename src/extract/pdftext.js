// PDF -> text lines per page, using pdf.js (the only runtime dependency).
// Lines are rebuilt from text items by their baseline (y) and sorted left to right (x).
// Each line keeps its segments with x positions so callers can tell label and value columns apart.

import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}

export class PdfError extends Error {}

export const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ]/;

/**
 * GeM documents print every label in Hindi and English. The Hindi glyphs extract as garbage
 * (a font without a usable ToUnicode map), but every garbage token still contains at least one
 * Devanagari code point, so dropping those tokens leaves the English text intact.
 */
export function englishOnly(text) {
  const out = [];
  for (const token of String(text).replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ').split(/\s+/)) {
    if (!token) continue;
    // Hindi is often glued to English with a slash ("समय/Bid"), so judge each slash-separated part on its own.
    const parts = token.split('/');
    const keep = parts.filter((x) => !DEVANAGARI.test(x));
    if (!keep.length) continue;
    let t = keep.length === parts.length ? token : keep.filter(Boolean).join('/');
    if (keep.length === parts.length) {
      if (t.length > 1 && t.endsWith('/') && !/^\d/.test(t)) t = t.replace(/\/+$/, '');
      if (t.length > 1 && t.startsWith('/') && !/^\/\d/.test(t)) t = t.replace(/^\/+/, '');
    }
    // Lone punctuation left behind by the Hindi labels: "/", "( )", "|", "?", "%".
    if (!t || (/^[/()|;,.!%'"?<>=]+$/.test(t))) continue;
    out.push(t);
  }
  return out.join(' ');
}

/**
 * Extract pages from a PDF buffer.
 * Returns { pages: [{ n, lines: [{ y, segs: [{ x, text }], text, en }], chars, links: [{ url, rect }] }], numPages }.
 * `text` is the raw line; `en` is the English-only line (empty when the line was only Hindi).
 * `chars` counts the characters of the page's text layer (0 on a scanned or image-only page); `links` are the
 * web links placed on the page. Both feed the "what we read and did not read" block (coverage.js).
 * A link is only recorded. Nothing is ever fetched.
 */
export const MAX_PDF_PAGES = 120;

export async function extractPdf(buffer, { maxPages = MAX_PDF_PAGES } = {}) {
  const { getDocument } = await pdfjs();
  const data = new Uint8Array(buffer.buffer ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer);
  if (data.length < 8 || String.fromCharCode(...data.slice(0, 5)) !== '%PDF-') throw new PdfError('This file is not a PDF.');
  const task = getDocument({ data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy().catch(() => {});
    throw new PdfError(e?.name === 'PasswordException' ? 'This PDF is password protected.' : 'This PDF could not be read.');
  }
  try {
    if (doc.numPages > maxPages) throw new PdfError(`This PDF has ${doc.numPages} pages; the limit is ${maxPages}.`);
    const pages = [];
    const started = Date.now();
    for (let n = 1; n <= doc.numPages; n++) {
      if (Date.now() - started > 45_000) throw new PdfError('This PDF took too long to read.');
      await new Promise((r) => setImmediate(r)); // let other requests run between pages
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      pages.push({ n, lines: buildLines(tc.items), chars: countChars(tc.items), links: await pageLinks(page) });
      page.cleanup();
    }
    return { pages, numPages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

const MAX_ITEMS_PER_PAGE = 30000;
const MAX_LINKS_PER_PAGE = 200;

/** Characters in the text layer of a page, spaces not counted. */
function countChars(items) {
  let n = 0;
  for (const it of items) if (it.str) n += it.str.replace(/\s+/g, '').length;
  return n;
}

/** Web links on a page (link annotations), with the box each one covers. */
async function pageLinks(page) {
  let annotations = [];
  try {
    annotations = await page.getAnnotations();
  } catch {
    return [];
  }
  const out = [];
  for (const a of annotations) {
    const url = a?.subtype === 'Link' ? a.url || a.unsafeUrl : null;
    if (!url || !Array.isArray(a.rect) || out.length >= MAX_LINKS_PER_PAGE) continue;
    out.push({ url: String(url).slice(0, 600), rect: a.rect.map((v) => Math.round(Number(v) || 0)) });
  }
  return out;
}

function buildLines(items) {
  const rows = [];
  // Rows are found through y buckets (O(n)), not a scan of every row per item (O(n^2) on hostile PDFs).
  const buckets = new Map();
  let count = 0;
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    if (++count > MAX_ITEMS_PER_PAGE) throw new PdfError('This PDF has too much text on one page to read.');
    const x = it.transform[4];
    const y = it.transform[5];
    const b = Math.round(y / 2.5);
    let row = null;
    for (const k of [b, b - 1, b + 1]) {
      const cand = buckets.get(k);
      if (cand && Math.abs(cand.y - y) <= 2.5) {
        row = cand;
        break;
      }
    }
    if (!row) {
      row = { y, segs: [] };
      rows.push(row);
      if (!buckets.has(b)) buckets.set(b, row);
    }
    row.segs.push({ x, w: it.width || 0, text: it.str.replace(/[\u0000-\u001F]/g, '') });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.segs.sort((a, b) => a.x - b.x);
    // Merge pieces that touch into one segment; a visible gap starts a new segment (table cell).
    const segs = [];
    for (const s of r.segs) {
      const last = segs[segs.length - 1];
      if (last && s.x - (last.x + last.w) < 6) {
        last.text += (s.x - (last.x + last.w) > 1.2 && !last.text.endsWith(' ') ? ' ' : '') + s.text;
        last.w = s.x + s.w - last.x;
      } else segs.push({ x: s.x, w: s.w, text: s.text });
    }
    const text = segs.map((s) => s.text.trim()).filter(Boolean).join('  ');
    return { y: Math.round(r.y * 10) / 10, segs: segs.map((s) => ({ x: Math.round(s.x), r: Math.round(s.x + s.w), text: s.text.trim(), en: englishOnly(s.text) })), text, en: englishOnly(text) };
  });
}

// ---------- off-main-thread extraction (used for uploads) ----------
const WORKER_URL = new URL('./pdf-worker.js', import.meta.url);
const MAX_WORKERS = 2;
let active = 0;
const waiting = [];

/** Same result as extractPdf(), read in a worker thread with a hard time limit; at most two at once. */
export async function extractPdfIsolated(buffer, { maxPages = MAX_PDF_PAGES, timeoutMs = 60_000 } = {}) {
  if (active >= MAX_WORKERS) await new Promise((r) => waiting.push(r));
  active++;
  try {
    return await new Promise((resolve, reject) => {
      const data = new Uint8Array(buffer.buffer ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer);
      const w = new Worker(WORKER_URL, { workerData: { data, maxPages }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
      const timer = setTimeout(() => {
        w.terminate();
        reject(new PdfError('This PDF took too long to read.'));
      }, timeoutMs);
      w.once('message', (m) => {
        clearTimeout(timer);
        w.terminate();
        if (m.ok) resolve(m.out);
        else reject(m.pdfError ? new PdfError(m.message) : new Error(m.message));
      });
      w.once('error', (e) => {
        clearTimeout(timer);
        reject(new PdfError(/memory/i.test(String(e?.message)) ? 'This PDF is too large to read.' : 'This PDF could not be read.'));
      });
    });
  } finally {
    active--;
    const next = waiting.shift();
    if (next) next();
  }
}

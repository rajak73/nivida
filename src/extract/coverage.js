// "What we read and did not read": the facts behind the block at the top of every checklist and client note.
//
//  - which pages of an uploaded PDF have no usable text layer (a scan or an image), so they were not read;
//  - where the main bid PDF links to or names another file of the buyer (ATC file, specification, scope of
//    work, BOQ, any "Click here to view the file" or "View File" link, a file name such as 1700000001.pdf);
//  - which of those files were uploaded.
//
// Nothing here opens a link or downloads anything. A link is only a fact about the page it is on.
// No OCR: a page without text is reported as not read, never guessed.

export const COVERAGE_VERSION = 1;

/** What an uploaded file is. `main` is the bid document itself. */
export const FILE_KINDS = {
  atc: 'buyer’s ATC file',
  specification: 'specification file',
  scope: 'scope of work file',
  boq: 'BOQ file',
  corrigendum: 'corrigendum',
  other: 'other attached file',
};

const NAMED_FILE = /(\d{9,14}\.(?:pdf|xlsx?|docx?|zip|rar|jpe?g|png|csv))\b/i;
const FILE_EXT = /\.(pdf|xlsx?|docx?|zip|rar|jpe?g|png|csv)$/i;
// Links every GeM bid carries to the portal's own standard terms and policy files. They are not the buyer's files.
const STANDARD_LINK = /\/shared_doc\/|\/gtc\/|\/bidsla\/|downloadOmppdfile/i;
// Printed in the standard part of every bid: "...sought in the Bid document, ATC and Corrigendum if any."
const CORRIGENDUM_BOILERPLATE = /corrigend(um|a),? if any/i;

/** Which kind of buyer file some words point to (a row label, a file name, a label typed by the user). */
export function guessKind(text) {
  const t = String(text || '').toLowerCase();
  if (/corrigend|addend/.test(t)) return 'corrigendum';
  if (/(^|[^a-z])atc([^a-z]|$)|atc[_ -]?doc|additional terms|special terms/.test(t)) return 'atc';
  if (/(^|[^a-z])boq([^a-z]|$)|boq[_ -]?(doc|item|line)|bill of quantit/.test(t)) return 'boq';
  if (/specification|(^|[^a-z])specs?([^a-z]|$)/.test(t)) return 'specification';
  if (/scope[_ -]of[_ -]work|(^|[^a-z])sow([^a-z]|$)|job description/.test(t)) return 'scope';
  return 'other';
}

function fileNameOfUrl(url) {
  try {
    const u = new URL(url);
    const path = u.searchParams.get('fileDownloadPath') || u.pathname;
    const last = decodeURIComponent(path.split('/').filter(Boolean).pop() || '');
    return FILE_EXT.test(last) ? last.slice(0, 160) : '';
  } catch {
    return '';
  }
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:|.\-–]+|[\s:|.\-–]+$/g, '').slice(0, 120);

/** The text line a link box sits on: the line whose baseline is inside the box, nearest to its middle. */
function lineOfLink(lines, rect) {
  const [x1, y1, x2, y2] = rect;
  let best = -1;
  let bestDist = Infinity;
  lines.forEach((l, i) => {
    if (l.y < y1 - 3 || l.y > y2 + 1) return;
    const overlaps = l.segs.some((s) => s.r >= x1 - 2 && s.x <= x2 + 2);
    const dist = Math.abs(l.y - (y1 + y2) / 2) + (overlaps ? 0 : 50);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  });
  return best;
}

/** What one text line says about another file, or null. */
function lineReference(lines, i) {
  const l = lines[i];
  const en = (l.en || '').trim();
  if (!en) return null;
  const prev = (lines[i - 1]?.en || '').trim();
  if (/buyer uploaded atc document/i.test(en)) return { kind: 'atc', label: 'Buyer uploaded ATC document', fileName: '' };
  if (/click here to view the file/i.test(en)) {
    let label = clean(en.replace(/click here to view the file.*$/i, ''));
    let kind = guessKind(label);
    // A bare "File Attachment" row belongs to the heading above it (for example the buyer's scope of work).
    if (kind === 'other') {
      const above = [1, 2, 3].map((k) => (lines[i - k]?.en || '').trim()).find((t) => /scope of work|\bsow\b|\batc\b|specification/i.test(t));
      if (above) {
        kind = guessKind(above);
        label = clean(`${above.replace(/^\d+\.\s*/, '')}: ${label || 'file attachment'}`);
      }
    }
    return { kind, label: label || 'File attachment', fileName: '' };
  }
  const view = en.match(/^(.*?)\s*\|?\s*View (?:File|Document)\s*$/); // the portal's own button text, at the end of a row
  if (view) {
    const label = clean(view[1].replace(/[\s\d|:]+$/, '')) || clean(prev);
    return { kind: guessKind(label), label: label || 'File', fileName: '' };
  }
  if (/buyer specification document/i.test(en)) return { kind: 'specification', label: 'Buyer Specification Document', fileName: '' };
  const named = l.text.match(NAMED_FILE);
  if (named) {
    let label = clean(en.slice(0, Math.max(0, en.indexOf(named[1]))));
    // A long label wraps: its first words are on the line above.
    if (label && /^[a-z]/.test(label) && prev) label = clean(`${prev} ${label}`);
    if (!label) label = clean(prev);
    return { kind: guessKind(label), label: label || named[1], fileName: named[1] };
  }
  return null;
}

/**
 * Every place where a GeM bid document links to or names another file of the buyer.
 * Returns { references: [{ kind, label, fileName, pages, linked }], standardLinks, corrigendumMentions: [{ page, text }] }.
 */
export function findReferences(extracted) {
  const byKey = new Map();
  const add = (page, ref, url) => {
    const fileName = ref.fileName || (url ? fileNameOfUrl(url) : '');
    const key = url ? `u:${url}` : `t:${ref.kind}|${ref.label.toLowerCase()}|${fileName.toLowerCase()}`;
    const found = byKey.get(key);
    if (found) {
      if (!found.pages.includes(page)) found.pages.push(page);
      return;
    }
    byKey.set(key, { kind: ref.kind, label: ref.label, fileName, pages: [page], linked: !!url });
  };
  let standardLinks = 0;
  const corrigendumMentions = [];
  for (const page of extracted.pages) {
    const lines = page.lines || [];
    const hits = new Map();
    lines.forEach((l, i) => {
      const ref = lineReference(lines, i);
      if (ref) hits.set(i, ref);
      const en = (l.en || '').trim();
      if (/corrigend(um|a)|addend(um|a)/i.test(en) && !CORRIGENDUM_BOILERPLATE.test(en) && corrigendumMentions.length < 10) corrigendumMentions.push({ page: page.n, text: en.slice(0, 160) });
    });
    const linkedLines = new Set();
    for (const link of page.links || []) {
      if (!/^https?:/i.test(link.url)) continue; // mailto: and the like are not files
      if (STANDARD_LINK.test(link.url)) {
        standardLinks++;
        continue;
      }
      const i = lineOfLink(lines, link.rect);
      const hit = hits.get(i);
      if (hit) {
        linkedLines.add(i);
        add(page.n, hit, link.url);
      } else {
        const row = clean(i >= 0 ? lines[i].en : '');
        const fileName = fileNameOfUrl(link.url);
        add(page.n, { kind: guessKind(`${row} ${fileName}`), label: row || fileName || 'Linked file', fileName }, link.url);
      }
    }
    // Rows that name a file but carry no link (the links are lost when a bid PDF is printed to a new PDF).
    for (const [i, hit] of hits) if (!linkedLines.has(i)) add(page.n, hit, null);
  }
  return { references: [...byKey.values()], standardLinks, corrigendumMentions };
}

/** The coverage facts of one extracted PDF, stored with the document (bid_docs.coverage). */
export function docCoverage(extracted, { isGem = false } = {}) {
  const refs = isGem ? findReferences(extracted) : { references: [], standardLinks: 0, corrigendumMentions: [] };
  return { v: COVERAGE_VERSION, pageChars: extracted.pages.map((p) => p.chars ?? 0), ...refs };
}

/** Page numbers with no text layer, or with fewer than `minChars` characters: scans and images. */
export function unreadPages(coverage, minChars) {
  if (!coverage?.pageChars) return null; // not known (read before this check existed)
  const out = [];
  coverage.pageChars.forEach((c, i) => {
    if (c < minChars) out.push(i + 1);
  });
  return out;
}

const baseName = (n) =>
  String(n || '')
    .split(/[\\/]/)
    .pop()
    .trim()
    .toLowerCase()
    .replace(/\s*\(\d+\)(?=\.[a-z0-9]+$)/, ''); // "atc (1).pdf" is a second download of atc.pdf

/**
 * The coverage of one bid pack: its uploaded files, the files the main bid PDF names, and what was not read.
 *   main         { name, pages, coverage }                   the current bid document
 *   attachments  [{ name, kind, pages, coverage }]            every other uploaded file
 *   versions     how many versions of the bid document were uploaded (1 = no corrigendum)
 */
export function packCoverage({ main, attachments = [], versions = 1, minChars = 100 }) {
  const fileOf = (f, role) => {
    const unread = unreadPages(f.coverage, minChars);
    return { name: f.name, role, kind: role === 'main' ? 'main' : f.kind || 'other', pages: f.pages || 0, unread: unread || [], checked: unread !== null, chars: f.coverage?.pageChars || [] };
  };
  const files = [fileOf(main, 'main'), ...attachments.map((a) => fileOf(a, 'attachment'))];
  const others = files.slice(1);

  const references = (main.coverage?.references || []).map((r) => ({ ...r, status: 'missing', matched: null, readable: !r.fileName || /\.pdf$/i.test(r.fileName) }));
  const free = new Set(others.map((_, i) => i));
  const take = (r, i) => {
    r.status = 'uploaded';
    r.matched = others[i].name;
    free.delete(i);
  };
  // First by file name, then by what the user said the file is. "Other" files match by name only: guessing
  // which of several unnamed files was uploaded would call a file read that was not.
  for (const r of references) {
    if (!r.fileName) continue;
    const i = [...free].find((k) => baseName(others[k].name) === baseName(r.fileName));
    if (i !== undefined) take(r, i);
  }
  for (const r of references) {
    if (r.status === 'uploaded' || r.kind === 'other') continue;
    const i = [...free].find((k) => others[k].kind === r.kind);
    if (i !== undefined) take(r, i);
  }

  const unread = files.flatMap((f) => f.unread.map((page) => ({ file: f.name, page, chars: f.chars[page - 1] || 0 })));
  const unchecked = files.filter((f) => !f.checked).map((f) => f.name);
  const corrigendum = { uploaded: Math.max(0, versions - 1) + others.filter((f) => f.kind === 'corrigendum').length, mentions: main.coverage?.corrigendumMentions || [] };

  // (d) The buyer's special terms cannot be Go while an ATC file is missing or has pages that were not read.
  const reasons = [];
  const pagesText = (list) => (list.length === 1 ? `Page ${list[0]}` : `Pages ${list.join(', ')}`);
  for (const r of references) if (r.kind === 'atc' && r.status !== 'uploaded') reasons.push({ text: `The bid names a buyer’s ATC file (“${r.label}”, page ${r.pages[0]}). It was not uploaded, so it was not read.`, file: main.name, page: r.pages[0] });
  for (const f of others) {
    if (f.kind !== 'atc') continue;
    if (!f.checked) reasons.push({ text: `${f.name} (buyer’s ATC file) was read before pages were checked for scans. Upload it again.`, file: f.name, page: 1 });
    else if (f.unread.length) reasons.push({ text: `${pagesText(f.unread)} of ${f.name} (buyer’s ATC file) ${f.unread.length === 1 ? 'is a scan or image and was' : 'are scans or images and were'} not read.`, file: f.name, page: f.unread[0] });
  }
  if (!files[0].checked) reasons.push({ text: 'The main bid PDF was read before this check existed. Upload it again so that the files it names and any scanned pages are found.', file: main.name, page: 1 });
  else if (files[0].unread.length) reasons.push({ text: `${pagesText(files[0].unread)} of the main bid PDF ${files[0].unread.length === 1 ? 'is a scan or image and was' : 'are scans or images and were'} not read. Buyer’s terms on ${files[0].unread.length === 1 ? 'it' : 'them'} would be missed.`, file: main.name, page: files[0].unread[0] });

  return { files, references, unread, unchecked, corrigendum, standardLinks: main.coverage?.standardLinks || 0, minChars, specialTerms: reasons };
}

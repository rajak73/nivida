// Reader for documents that are not GeM bid PDFs: attached ATC files, scope of work, specifications.
// Paragraphs become numbered "clauses" so the same ATC rules and citations apply.

export const GENERIC_VERSION = 'generic-1';

const NUMBERED = /^(\(?\d{1,3}(\.\d{1,3})*[.)]|\(?[a-z][.)]|\(?[ivxlc]{1,5}[.)]|[•\-–*])\s+/i;

export function parseGenericDoc(doc) {
  const atc = [];
  let cur = null;
  let n = 0;
  let textChars = 0;
  const flush = () => {
    if (cur && cur.text.trim().length > 3) atc.push({ ...cur, text: cur.text.replace(/\s+/g, ' ').trim() });
    cur = null;
  };
  for (const page of doc.pages) {
    let prevY = null;
    for (const l of page.lines) {
      const t = (l.en && l.en.length >= l.text.length * 0.6 ? l.text : l.en || l.text).trim();
      if (!t || /^\d+\s*\/\s*\d+$/.test(t) || /^page \d+( of \d+)?$/i.test(t)) continue;
      textChars += t.length;
      const gap = prevY === null ? 0 : prevY - l.y;
      if (!cur || NUMBERED.test(t) || gap > 18) {
        flush();
        n++;
        cur = { no: `A${n}`, category: 'Attached document', text: t, page: page.n, endPage: page.n };
      } else {
        cur.text += ' ' + t;
        cur.endPage = page.n;
      }
      prevY = l.y;
    }
    flush();
  }
  flush();
  const warnings = [];
  const scanned = textChars < 200 * Math.max(1, doc.pages.length) * 0.1;
  if (scanned) warnings.push('This PDF has almost no text (it is probably a scan). Nivida cannot read scans; check it by hand.');
  return { parser: GENERIC_VERSION, isGem: false, scanned, bidNumber: null, dated: null, fields: {}, otherFields: [], notes: [], specs: [], atc, consignees: [], attachments: [], unassigned: [], warnings };
}

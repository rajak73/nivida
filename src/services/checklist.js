// One checklist per bid, for accounts that keep no client records (FEATURE_CLIENT_LIST off, the default).
//
// The bid carries only a free-text label such as "Client A". Every line of the checklist comes from the bid
// files and cites its page. Because no client papers are held here, nothing can be compared: every line
// starts at Check, and the user marks it Go or No-go after checking. A line that changes in a newer version
// of the bid goes back to Check.
import { nowIso } from '../lib/dates.js';
import { invalid } from './errors.js';
import { audit } from './audit.js';
import { reqHash } from './checks.js';
import { guardFreeText } from './clients.js';

export const DEFAULT_LABEL = 'Client A';
export const MARKS = { go: 'Go', check: 'Check', no_go: 'No-go' };
const WORST = { no_go: 3, check: 2, go: 1 };

/** Sections in the order they are shown. */
export const SECTIONS = {
  eligibility: 'Eligibility',
  turnover: 'Turnover',
  experience: 'Past experience',
  emd: 'EMD',
  documents: 'Documents to upload',
  special_terms: 'Buyer’s special terms',
  other: 'Other points',
};

/** Which section a requirement belongs to. Anything that comes from the buyer's added terms or an attached file is a special term. */
export function sectionOf(r) {
  const key = String(r.key || '');
  if (['atc', 'ai', 'attachment'].includes(r.source) || key === 'attachments' || key.startsWith('review:')) return 'special_terms';
  if (key === 'turnover' || key === 'oem_turnover') return 'turnover';
  if (['experience', 'past_performance', 'similar_services'].includes(key)) return 'experience';
  if (key === 'emd') return 'emd';
  if (key === 'prepare:mii_declaration' || key === 'doc:office_proof' || r.group === 'eligibility') return 'eligibility';
  if (r.group === 'documents' || r.group === 'prepare') return 'documents';
  return 'other';
}

/** The page anchor of one line, so the page comes back to the line that was just marked. */
export const lineId = (key) => `line-${String(key || '').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 80)}`;

export const labelOf = (bid) => String(bid?.client_label || '').trim() || DEFAULT_LABEL;

const worst = (marks) => marks.reduce((w, m) => (WORST[m] > WORST[w] ? m : w), 'go');

/**
 * The checklist of a bid: requirement lines grouped in sections, each with its mark.
 * `reqs` is the list from requirementsForBid(). Lines that only inform (purchase preference, contract
 * conditions) carry no mark and are returned as `notes`.
 */
export function packChecklist(db, bid, reqs) {
  const saved = new Map(db.prepare('SELECT m.*, u.name AS user_name FROM bid_marks m LEFT JOIN users u ON u.id = m.user_id WHERE m.bid_id = ?').all(bid.id).map((m) => [m.req_key, m]));
  const lines = [];
  const notes = [];
  for (const r of reqs) {
    if (r.group === 'conditions') continue;
    if (r.group === 'info' || r.check?.type === 'info') {
      notes.push(r);
      continue;
    }
    // A locked line (a file that was not read) takes no mark: it is Check until the file is uploaded and read.
    const m = r.locked ? null : saved.get(r.key);
    const current = m && m.req_hash === reqHash(r);
    lines.push({
      key: r.key,
      section: sectionOf(r),
      title: r.title,
      detail: r.detail || '',
      mandatory: !!r.mandatory,
      cites: r.cites || [],
      confidence: r.confidence,
      source: r.source,
      aiConfirmed: !!r.aiConfirmed,
      mark: current ? m.mark : 'check',
      marked: !!current,
      note: current ? m.note || '' : '',
      by: current ? m.user_name || '' : '',
      // A note written by the program when a newer file changed the line (no user): never shown to a client.
      auto: !!current && m.user_id === null,
      cleared: !!m && !current,
      locked: !!r.locked,
    });
  }
  const sections = Object.entries(SECTIONS)
    .map(([id, title]) => {
      const own = lines.filter((l) => l.section === id);
      return { id, title, lines: own, mark: own.length ? worst(own.map((l) => l.mark)) : null };
    })
    .filter((s) => s.lines.length || s.id !== 'other');
  const counts = { go: 0, check: 0, no_go: 0 };
  for (const l of lines) counts[l.mark]++;
  // No line at all is not a Go: nothing was found to check, so a person must look.
  return { label: labelOf(bid), sections, lines, notes, counts, mark: lines.length ? worst(lines.map((l) => l.mark)) : 'check' };
}

/** The user's own mark on one line. The line must be on the current version of the bid. */
export function setMark(db, actor, bid, reqs, reqKey, { mark, note }) {
  if (!Object.hasOwn(MARKS, String(mark))) throw invalid('Choose Go, Check or No-go.');
  const req = reqs.find((r) => r.key === reqKey);
  if (!req || req.group === 'conditions' || req.group === 'info') throw invalid('This line is not on the current version of the bid.');
  if (req.locked) throw invalid('This line stays at Check until the file it names is uploaded and read.');
  const text = String(guardFreeText(note, 'Note') || '').slice(0, 300) || null;
  db.prepare(
    `INSERT INTO bid_marks (bid_id, req_key, mark, note, req_hash, user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (bid_id, req_key) DO UPDATE SET mark = excluded.mark, note = excluded.note, req_hash = excluded.req_hash, user_id = excluded.user_id, updated_at = excluded.updated_at`,
  ).run(bid.id, String(reqKey).slice(0, 120), mark, text, reqHash(req), actor.user.id, nowIso());
  audit(db, actor, 'bid.mark', 'bid', bid.id, { req: reqKey, mark });
}

/** The free-text label of a bid ("Client A"). Empty goes back to the default label. */
export function setLabel(db, actor, bid, label) {
  const text = String(guardFreeText(label, 'Label') || '').replace(/\s+/g, ' ').slice(0, 60) || null;
  db.prepare('UPDATE bids SET client_label = ?, updated_at = ? WHERE id = ?').run(text, nowIso(), bid.id);
  audit(db, actor, 'bid.label', 'bid', bid.id);
  return text;
}

/**
 * After the bid's requirements change (corrigendum, new attachment, AI pass): a mark on a line that now asks
 * something else, or that is gone, is put back to Check and says why. Marks on unchanged lines stay.
 */
export function resetChangedMarks(db, bid, reqs) {
  const byKey = new Map(reqs.map((r) => [r.key, r]));
  let n = 0;
  for (const m of db.prepare('SELECT * FROM bid_marks WHERE bid_id = ?').all(bid.id)) {
    const r = byKey.get(m.req_key);
    if (r && !r.locked && m.req_hash === reqHash(r)) continue;
    if (m.mark === 'check' && m.req_hash === null) continue; // already reset
    const was = `Your earlier mark (${MARKS[m.mark]}) was cleared: this line ${r ? 'changed' : 'is no longer'} in the newer files.`;
    db.prepare('UPDATE bid_marks SET mark = ?, note = ?, req_hash = ?, user_id = NULL, updated_at = ? WHERE bid_id = ? AND req_key = ?').run('check', was, r ? reqHash(r) : null, nowIso(), bid.id, m.req_key);
    n++;
  }
  return n;
}

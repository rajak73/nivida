import { config } from '../config.js';
import { tx } from '../db.js';
import { nowIso } from '../lib/dates.js';
import { toPaise, parseIndianAmount } from '../lib/money.js';
import { extractPdf, extractPdfIsolated, PdfError, sha256Hex } from '../extract/pdftext.js';
import { parseGemBid, PARSER_VERSION } from '../extract/gem.js';
import { parseGenericDoc } from '../extract/generic.js';
import { buildRequirements, bidDates } from '../extract/requirements.js';
import { diffBids, summarizeDiff } from '../extract/diff.js';
import { evaluate, reqHash } from './checks.js';
import { AppError, invalid, notFound } from './errors.js';
import { audit } from './audit.js';
import { storeFile } from './files.js';
import { checkAnalysisAllowed, meterAnalysis, assertCanWrite } from './plans.js';
import { syncBidDeadlines, upsertDeadline } from './deadlines.js';
import { getClient, turnoverOf, experienceOf, guardFreeText } from './clients.js';
import { listDocuments } from './vault.js';
import { hasConsent } from './consent.js';
import { enqueue } from './outbox.js';
import { aiEnabled } from '../extract/ai.js';
import { resetChangedMarks } from './checklist.js';
import { docCoverage, packCoverage, guessKind, FILE_KINDS } from '../extract/coverage.js';

export const STAGES = {
  considering: 'Considering',
  preparing: 'Preparing',
  submitted: 'Submitted',
  tech_rejected: 'Technically rejected',
  tech_qualified: 'Technically qualified',
  won: 'Won',
  lost: 'Lost',
  withdrawn: 'Withdrawn',
  not_bidding: 'Not bidding',
};
// "Considering" only means checked; the conflict warning starts once the firm prepares a seller's bid.
const ACTIVE_STAGES = ['preparing', 'submitted', 'tech_qualified', 'tech_rejected'];

// ---------- documents (public bid PDFs, parsed once) ----------

/** Parse a PDF into a bid_docs row, or return the cached row for the same bytes. */
export async function ingestDocument(db, data, filename, { kind = 'bid' } = {}) {
  const sha = sha256Hex(data);
  const cached = db.prepare('SELECT * FROM bid_docs WHERE sha256 = ?').get(sha);
  if (cached?.coverage) return hydrate(cached);
  let extracted;
  try {
    extracted = await extractPdfIsolated(data);
  } catch (e) {
    if (e instanceof PdfError) throw invalid(e.message);
    throw e;
  }
  const gem = parseGemBid(extracted);
  const parsed = gem.isGem ? gem : parseGenericDoc(extracted);
  const coverage = JSON.stringify(docCoverage(extracted, { isGem: parsed.isGem }));
  if (cached) {
    // Read before the coverage check existed: the same bytes uploaded again fill it in. Nothing else changes.
    db.prepare('UPDATE bid_docs SET coverage = ? WHERE id = ? AND coverage IS NULL').run(coverage, cached.id);
    return hydrate(db.prepare('SELECT * FROM bid_docs WHERE id = ?').get(cached.id));
  }
  const reqs = buildRequirements(parsed);
  return tx(db, () => {
    const again = db.prepare('SELECT * FROM bid_docs WHERE sha256 = ?').get(sha);
    if (again) return hydrate(again);
    const file = storeFile(db, { firmId: null, data, originalName: filename, allow: ['pdf'] });
    const r = db
      .prepare('INSERT INTO bid_docs (sha256, file_id, kind, bid_number, pages, parser, parsed, requirements, ai_status, coverage, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sha, file.id, parsed.isGem ? kind : 'attachment', parsed.bidNumber, extracted.numPages, parsed.parser, JSON.stringify(parsed), JSON.stringify(reqs), aiEnabled() && parsed.atc?.length ? 'none' : 'skipped', coverage, nowIso());
    return hydrate(db.prepare('SELECT * FROM bid_docs WHERE id = ?').get(Number(r.lastInsertRowid)));
  });
}

function hydrate(row) {
  return { ...row, parsed: JSON.parse(row.parsed), requirements: JSON.parse(row.requirements), ai: row.ai_result ? JSON.parse(row.ai_result) : null, coverage: row.coverage ? JSON.parse(row.coverage) : null };
}

/** The name a file was uploaded under, cleaned for display: no folder, no control characters. */
export function cleanFileName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  return base ? base.slice(0, 120) : null;
}

export function bidDoc(db, id) {
  const r = db.prepare('SELECT * FROM bid_docs WHERE id = ?').get(id);
  return r ? hydrate(r) : null;
}

/** Re-run parser + rules on stored documents after a parser upgrade (admin tool). */
export async function reparseAll(db, readFileFn) {
  const rows = db.prepare('SELECT * FROM bid_docs').all();
  let n = 0;
  for (const row of rows) {
    const data = readFileFn(row.file_id);
    if (!data) continue;
    const extracted = await extractPdf(data);
    const gem = parseGemBid(extracted);
    const parsed = gem.isGem ? gem : parseGenericDoc(extracted);
    db.prepare('UPDATE bid_docs SET parser = ?, parsed = ?, requirements = ?, bid_number = ?, coverage = ? WHERE id = ?').run(parsed.parser, JSON.stringify(parsed), JSON.stringify(buildRequirements(parsed)), parsed.bidNumber, JSON.stringify(docCoverage(extracted, { isGem: parsed.isGem })), row.id);
    n++;
  }
  return n;
}

// ---------- bids ----------

function bidSummaryFields(parsed) {
  const f = parsed.fields || {};
  const dates = bidDates(parsed);
  const title = (f.boq_title?.value || f.item_category?.value || '').replace(/\s+/g, ' ').slice(0, 200) || null;
  const buyer = [f.organisation?.value, f.department?.value, f.ministry?.value].filter((x) => x && !/^\**$|^na$/i.test(x)).slice(0, 2).join(', ') || null;
  const emd = !/^\s*no/i.test(f.emd_required?.value || '') ? parseIndianAmount(f.emd_amount?.value) : null;
  return { title, buyer, bid_end_at: dates.bidEnd, bid_open_at: dates.bidOpen, published_at: dates.published, emd_paise: emd };
}

export function getBid(db, actor, id) {
  const b = db.prepare('SELECT * FROM bids WHERE id = ? AND firm_id = ?').get(Number(id), actor.firm.id);
  if (!b) throw notFound('Bid');
  return b;
}

export function currentDoc(db, bid) {
  const v = db.prepare('SELECT bid_doc_id FROM bid_versions WHERE bid_id = ? AND version_no = ?').get(bid.id, bid.current_version);
  return v ? bidDoc(db, v.bid_doc_id) : null;
}

/**
 * Upload a bid PDF. New bid number -> new bid (metered). Known bid number -> new version (corrigendum).
 * Returns { bid, created, versioned, duplicate, diff }.
 */
export async function uploadBid(db, actor, data, filename, origin = config.publicUrl) {
  assertCanWrite(actor.firm);
  const doc = await ingestDocument(db, data, filename);
  if (!doc.parsed.isGem) throw invalid('This does not look like a GeM bid document. To add an attached ATC or scope-of-work file, open the bid and use "Add attachment".');
  if (!doc.bid_number) throw invalid('Nivida could not find the bid number (GEM/…/B/…) in this PDF. Upload the bid document exactly as downloaded from GeM.');
  const existing = doc.bid_number ? db.prepare("SELECT * FROM bids WHERE firm_id = ? AND bid_number = ? AND status != 'archived'").get(actor.firm.id, doc.bid_number) : null;
  if (existing) {
    const cur = currentDoc(db, existing);
    if (cur && cur.id === doc.id) return { bid: existing, duplicate: true };
    const diff = addVersion(db, actor, existing, doc, origin, null, filename);
    return { bid: getBid(db, actor, existing.id), versioned: true, diff };
  }
  checkAnalysisAllowed(db, actor.firm);
  const s = bidSummaryFields(doc.parsed);
  const bid = tx(db, () => {
    meterAnalysis(db, actor.firm, doc.id);
    const now = nowIso();
    const r = db
      .prepare(
        `INSERT INTO bids (firm_id, bid_number, title, buyer, bid_end_at, bid_open_at, published_at, emd_paise, status, current_version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, ?)`,
      )
      .run(actor.firm.id, doc.bid_number, s.title, s.buyer, s.bid_end_at, s.bid_open_at, s.published_at, s.emd_paise, actor.user.id, now, now);
    const bidId = Number(r.lastInsertRowid);
    db.prepare('INSERT INTO bid_versions (bid_id, version_no, bid_doc_id, file_name, uploaded_by, created_at) VALUES (?, 1, ?, ?, ?, ?)').run(bidId, doc.id, cleanFileName(filename), actor.user.id, now);
    const bid = db.prepare('SELECT * FROM bids WHERE id = ?').get(bidId);
    syncBidDeadlines(db, bid, bidDates(doc.parsed), doc.requirements);
    audit(db, actor, 'bid.create', 'bid', bidId, { bid_number: doc.bid_number });
    return bid;
  });
  return { bid, created: true };
}

/** Add a corrigendum / amended version, show what changed and re-check every client on the bid. */
export function addVersion(db, actor, bid, doc, origin = config.publicUrl, note = null, fileName = null) {
  const prev = currentDoc(db, bid);
  const diff = diffBids(prev?.parsed || {}, doc.parsed, prev?.requirements || [], doc.requirements);
  tx(db, () => {
    const no = bid.current_version + 1;
    db.prepare('INSERT INTO bid_versions (bid_id, version_no, bid_doc_id, file_name, note, changes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      bid.id,
      no,
      doc.id,
      cleanFileName(fileName),
      note,
      JSON.stringify(diff),
      actor.user.id,
      nowIso(),
    );
    const s = bidSummaryFields(doc.parsed);
    db.prepare('UPDATE bids SET current_version = ?, title = coalesce(?, title), buyer = coalesce(?, buyer), bid_end_at = ?, bid_open_at = ?, emd_paise = ?, updated_at = ? WHERE id = ?').run(
      no,
      s.title,
      s.buyer,
      s.bid_end_at,
      s.bid_open_at,
      s.emd_paise,
      nowIso(),
      bid.id,
    );
    const fresh = db.prepare('SELECT * FROM bids WHERE id = ?').get(bid.id);
    syncBidDeadlines(db, fresh, bidDates(doc.parsed), doc.requirements);
    recheckBid(db, fresh);
    const summary = summarizeDiff(diff);
    db.prepare('INSERT INTO notifications (firm_id, kind, title, link, created_at) VALUES (?, ?, ?, ?, ?)').run(bid.firm_id, 'corrigendum', `Bid ${bid.bid_number} changed: ${summary}`, `/bids/${bid.id}`, nowIso());
    const payload = { bid: bid.bid_number, summary, link: `${origin}/bids/${bid.id}` };
    for (const u of db.prepare('SELECT email, phone, wa_opt_in FROM users WHERE firm_id = ? AND active = 1').all(bid.firm_id)) {
      enqueue(db, { channel: 'email', recipient: u.email, template: 'corrigendum', payload, firmId: bid.firm_id });
      // Same opt-in as deadline reminders; sent with the approved bid_changed template (GO-LIVE.md).
      if (u.wa_opt_in && u.phone)
        enqueue(db, { channel: 'whatsapp', recipient: u.phone, template: 'corrigendum', payload, firmId: bid.firm_id, dedupeKey: `bcw:${bid.id}:${no}:${u.phone}` });
    }
    audit(db, actor, 'bid.version', 'bid', bid.id, { version: no, changes: diff.total });
  });
  return diff;
}

/** Upload a corrigendum for a specific bid (the bid number must match when the PDF has one). */
export async function uploadVersion(db, actor, bidId, data, filename, origin) {
  assertCanWrite(actor.firm);
  const bid = getBid(db, actor, bidId);
  const doc = await ingestDocument(db, data, filename);
  if (!doc.parsed.isGem) throw invalid('This is not a GeM bid document. Use "Add attachment" for ATC or scope-of-work files.');
  // A corrigendum is the same bid: the numbers must match (otherwise a different bid would be analysed for free).
  if (!doc.bid_number || doc.bid_number !== bid.bid_number) throw invalid(doc.bid_number ? `This PDF is for ${doc.bid_number}, not ${bid.bid_number || 'this bid'}. Upload it as a new bid instead.` : 'Nivida could not find the bid number in this PDF. A corrigendum must be the amended bid document of the same bid.');
  const cur = currentDoc(db, bid);
  if (cur?.id === doc.id) return { duplicate: true };
  return { diff: addVersion(db, actor, bid, doc, origin, null, filename) };
}

/**
 * Add another file of the buyer to a bid. `kind` says what it is (FILE_KINDS); left empty, it is guessed from the
 * label and the file name, and "other" when neither says.
 */
export async function addAttachment(db, actor, bidId, data, filename, label, kind = '') {
  assertCanWrite(actor.firm);
  const bid = getBid(db, actor, bidId);
  const doc = await ingestDocument(db, data, filename, { kind: 'attachment' });
  if (db.prepare('SELECT 1 FROM bid_attachments WHERE bid_id = ? AND bid_doc_id = ?').get(bid.id, doc.id)) return { duplicate: true, doc };
  const fileName = cleanFileName(filename);
  const what = Object.hasOwn(FILE_KINDS, String(kind)) ? String(kind) : guessKind(`${label || ''} ${fileName || ''}`);
  tx(db, () => {
    db.prepare('INSERT INTO bid_attachments (bid_id, bid_doc_id, label, file_name, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(bid.id, doc.id, String(label || fileName || 'Attachment').slice(0, 120), fileName, what, nowIso());
    recheckBid(db, bid);
    audit(db, actor, 'bid.attachment', 'bid', bid.id, { pages: doc.pages });
  });
  return { doc };
}

export function attachmentsOf(db, bidId) {
  return db
    .prepare('SELECT a.*, d.pages, d.parsed, d.coverage FROM bid_attachments a JOIN bid_docs d ON d.id = a.bid_doc_id WHERE a.bid_id = ? ORDER BY a.id')
    .all(bidId)
    .map((a) => ({ ...a, parsed: JSON.parse(a.parsed), coverage: a.coverage ? JSON.parse(a.coverage) : null, kind: a.kind || guessKind(`${a.label || ''} ${a.file_name || ''}`) }));
}

/**
 * "What we read and did not read" for one bid: every uploaded file with its pages, every other file the main
 * bid PDF names (uploaded or not), every page that was not read, and why the buyer's special terms cannot be Go.
 */
export function coverageOf(db, bid, doc = currentDoc(db, bid)) {
  if (!doc) return null;
  const v = db.prepare('SELECT file_name FROM bid_versions WHERE bid_id = ? AND version_no = ?').get(bid.id, bid.current_version);
  const used = new Set();
  // Two files of one bid may carry the same name; the block must still say which is which.
  const unique = (name) => {
    let n = name;
    for (let k = 2; used.has(n.toLowerCase()); k++) n = `${name} (${k})`;
    used.add(n.toLowerCase());
    return n;
  };
  const main = { name: unique(v?.file_name || 'Main bid PDF'), pages: doc.pages, coverage: doc.coverage };
  const attachments = attachmentsOf(db, bid.id).map((a) => ({ name: unique(a.file_name || a.label || 'Attachment'), kind: a.kind, pages: a.pages, coverage: a.coverage }));
  return packCoverage({ main, attachments, versions: bid.current_version, minChars: config.coverage.minPageChars });
}

/** All requirements for a bid: current version + uploaded attachments (+ AI results), merged by key. */
export function requirementsForBid(db, bid) {
  const doc = currentDoc(db, bid);
  if (!doc) return [];
  const merged = doc.requirements.map((r) => ({ ...r, cites: [...r.cites] }));
  const add = (r, sourceLabel) => {
    const found = merged.find((m) => m.key === r.key);
    const cites = r.cites.map((c) => ({ ...c, ref: sourceLabel ? `${sourceLabel}: ${c.ref}` : c.ref }));
    if (found) {
      for (const c of cites) found.cites.push(c);
      found.mandatory = found.mandatory || r.mandatory;
      if (r.source === 'ai') found.aiConfirmed = true; // the AI reader found it too
    } else merged.push({ ...r, key: r.group === 'review' || r.group === 'conditions' ? `${r.key}@${sourceLabel}` : r.key, cites });
  };
  const atts = db.prepare('SELECT a.label, d.requirements, d.parsed, d.ai_result FROM bid_attachments a JOIN bid_docs d ON d.id = a.bid_doc_id WHERE a.bid_id = ?').all(bid.id);
  for (const a of atts) {
    for (const r of JSON.parse(a.requirements)) add(r, a.label);
    const ai = a.ai_result ? JSON.parse(a.ai_result) : null;
    if (ai?.requirements) for (const r of ai.requirements) add({ ...r, source: 'ai' }, a.label);
  }
  if (doc.ai?.requirements) for (const r of doc.ai.requirements) add({ ...r, source: 'ai' }, null);
  // The "read the attachments" item becomes informational only when every file the bid refers to was uploaded
  // and could be read. A scanned (text-less) upload, or a missing second file, keeps the client at "Check".
  const att = merged.find((m) => m.key === 'attachments');
  const readable = atts.filter((a) => !JSON.parse(a.parsed).scanned);
  const scanned = atts.filter((a) => JSON.parse(a.parsed).scanned);
  const referenced = new Set((doc.parsed.attachments || []).map((x) => String(x).toLowerCase())).size;
  if (att && atts.length) {
    if (readable.length >= referenced && !scanned.length) {
      att.group = 'info';
      att.check = { type: 'info' };
      att.mandatory = false;
      att.detail = `${readable.length} attachment(s) uploaded and checked. ${att.detail}`;
    } else {
      att.detail = `${readable.length} of ${referenced} referenced file(s) uploaded and readable${scanned.length ? `; ${scanned.map((a) => a.label).join(', ')} could not be read (scan) — check by hand` : ''}. ${att.detail}`;
    }
  }
  // The buyer's special terms cannot be Go while an ATC file is missing or has pages that were not read.
  // This line is locked: it stays at Check and no mark or override clears it. Uploading the file does.
  const cov = coverageOf(db, bid, doc);
  if (cov?.specialTerms.length)
    merged.push({
      key: 'review:coverage',
      group: 'review',
      title: 'Buyer’s special terms were not fully read',
      detail: cov.specialTerms.map((x) => x.text).join(' '),
      check: { type: 'review' },
      docTypes: [],
      mandatory: true,
      locked: true,
      cites: cov.specialTerms.map((x) => ({ page: x.page, ref: x.file, quote: x.text })),
      confidence: 'high',
      source: 'coverage',
      exemptions: {},
      params: {},
    });
  for (const a of scanned)
    merged.push({ key: `review:scan:${a.label}`, group: 'review', title: `Read "${a.label}" by hand: it is a scan and was not read`, detail: '', check: { type: 'review' }, docTypes: [], mandatory: true, cites: [{ page: 1, ref: a.label, quote: 'Scanned PDF (no text layer)' }], confidence: 'low', source: 'attachment', exemptions: {}, params: {} });
  return merged;
}

export function listBids(db, actor, { status = 'open', q = '' } = {}) {
  const like = `%${String(q).trim().toLowerCase()}%`;
  return db
    .prepare(
      `SELECT b.*,
         (SELECT COUNT(*) FROM bid_clients bc WHERE bc.bid_id = b.id) AS client_count,
         (SELECT COUNT(*) FROM bid_clients bc WHERE bc.bid_id = b.id AND bc.verdict = 'go') AS go_count,
         (SELECT COUNT(*) FROM bid_clients bc WHERE bc.bid_id = b.id AND bc.verdict = 'no_go') AS nogo_count,
         (SELECT COUNT(*) FROM bid_clients bc WHERE bc.bid_id = b.id AND bc.verdict = 'check') AS check_count,
         (SELECT COUNT(*) FROM bid_marks m WHERE m.bid_id = b.id AND m.mark = 'go' AND m.req_hash IS NOT NULL) AS mark_go,
         (SELECT COUNT(*) FROM bid_marks m WHERE m.bid_id = b.id AND m.mark = 'no_go' AND m.req_hash IS NOT NULL) AS mark_no_go
       FROM bids b WHERE b.firm_id = ? AND b.status = ?
         AND (lower(coalesce(b.bid_number,'')) LIKE ? OR lower(coalesce(b.title,'')) LIKE ? OR lower(coalesce(b.buyer,'')) LIKE ?)
       ORDER BY (b.bid_end_at IS NULL), b.bid_end_at ${status === 'open' ? 'ASC' : 'DESC'}`,
    )
    .all(actor.firm.id, status, like, like, like);
}

export function setBidStatus(db, actor, bidId, status) {
  if (!['open', 'closed', 'archived'].includes(status)) throw invalid('Unknown status.');
  getBid(db, actor, bidId);
  db.prepare('UPDATE bids SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), bidId);
  audit(db, actor, `bid.${status}`, 'bid', bidId);
}

// ---------- clients on a bid ----------

function profileOf(db, clientId) {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  return { client, documents: listDocuments(db, clientId), turnover: turnoverOf(db, clientId), experience: experienceOf(db, clientId) };
}

function overridesOf(db, bcId) {
  const rows = db
    .prepare('SELECT o.*, u.name AS user_name, d.title AS document_title FROM check_overrides o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN documents d ON d.id = o.document_id WHERE o.bid_client_id = ?')
    .all(bcId);
  return new Map(rows.map((r) => [r.req_key, r]));
}

export function checkOne(db, bid, bc, reqs = requirementsForBid(db, bid)) {
  const result = evaluate(reqs, profileOf(db, bc.client_id), { bidEnd: bid.bid_end_at, overrides: overridesOf(db, bc.id) });
  db.prepare('UPDATE bid_clients SET verdict = ?, check_result = ?, checked_version = ?, checked_at = ?, updated_at = ? WHERE id = ?').run(
    result.verdict,
    JSON.stringify(result),
    bid.current_version,
    nowIso(),
    nowIso(),
    bc.id,
  );
  return result;
}

/** Re-check every client on a bid (after a corrigendum, attachment or vault change). */
export function recheckBid(db, bid) {
  const reqs = requirementsForBid(db, bid);
  for (const bc of db.prepare('SELECT * FROM bid_clients WHERE bid_id = ?').all(bid.id)) checkOne(db, bid, bc, reqs);
  // The label checklist (no client record): marks on lines that changed go back to Check.
  resetChangedMarks(db, bid, reqs);
}

/** After the AI pass finishes for a document, re-check every bid that uses it (as a version or an attachment). */
export function recheckBidsUsingDoc(db, bidDocId) {
  const ids = db
    .prepare('SELECT b.id FROM bids b JOIN bid_versions v ON v.bid_id = b.id AND v.version_no = b.current_version WHERE v.bid_doc_id = ? UNION SELECT bid_id FROM bid_attachments WHERE bid_doc_id = ?')
    .all(bidDocId, bidDocId);
  for (const { id } of ids) recheckBid(db, db.prepare('SELECT * FROM bids WHERE id = ?').get(id));
}

/** Re-check every open bid a client is on (after their vault or profile changes). */
export function recheckClient(db, clientId) {
  const rows = db.prepare("SELECT bc.*, b.id AS b_id FROM bid_clients bc JOIN bids b ON b.id = bc.bid_id WHERE bc.client_id = ? AND b.status = 'open'").all(clientId);
  for (const bc of rows) {
    const bid = db.prepare('SELECT * FROM bids WHERE id = ?').get(bc.b_id);
    checkOne(db, bid, bc);
  }
}

export function addClientsToBid(db, actor, bidId, clientIds) {
  assertCanWrite(actor.firm);
  const bid = getBid(db, actor, bidId);
  const ids = [...new Set([].concat(clientIds || []).map(Number).filter(Boolean))];
  if (!ids.length) throw invalid('Choose at least one client.');
  tx(db, () => {
    const reqs = requirementsForBid(db, bid);
    for (const id of ids) {
      getClient(db, actor, id);
      const now = nowIso();
      db.prepare("INSERT OR IGNORE INTO bid_clients (bid_id, client_id, stage, created_at, updated_at) VALUES (?, ?, 'considering', ?, ?)").run(bid.id, id, now, now);
      const bc = db.prepare('SELECT * FROM bid_clients WHERE bid_id = ? AND client_id = ?').get(bid.id, id);
      checkOne(db, bid, bc, reqs);
    }
    audit(db, actor, 'bid.clients.add', 'bid', bid.id, { clients: ids });
  });
}

/** Check every active client of the firm against a bid ("one upload checks every client"). */
export function checkAllClients(db, actor, bidId) {
  const ids = db.prepare('SELECT id FROM clients WHERE firm_id = ? AND archived_at IS NULL').all(actor.firm.id).map((r) => r.id);
  if (!ids.length) throw invalid('Add a client first.');
  addClientsToBid(db, actor, bidId, ids);
  return ids.length;
}

const FILLER = new Set(['and', 'for', 'the', 'with', 'other', 'supply', 'service', 'hiring', 'based', 'item', 'type', 'work', 'general']);
const words = (s) => new Set((String(s || '').toLowerCase().match(/[a-z]{3,}/g) || []).map((w) => w.replace(/([^s])s$/, '$1')).filter((w) => !FILLER.has(w)));

/** Words a client's product / service categories share with a bid's item ("office chairs" matches "Office Chair"). */
export function categoryMatch(categories, item) {
  const have = words(item);
  return [...words(categories)].filter((w) => have.has(w));
}

/** Open bids, still taking offers, that match the client's categories and that it is not on yet; best match first. */
export function matchingBids(db, actor, client) {
  if (!client.categories || client.archived_at) return [];
  return db
    .prepare("SELECT * FROM bids WHERE firm_id = ? AND status = 'open' AND bid_end_at > ? AND id NOT IN (SELECT bid_id FROM bid_clients WHERE client_id = ?) ORDER BY bid_end_at")
    .all(actor.firm.id, nowIso(), client.id)
    .map((b) => ({ ...b, matched: categoryMatch(client.categories, b.title) }))
    .filter((b) => b.matched.length)
    .sort((a, b) => b.matched.length - a.matched.length);
}

export function removeClientFromBid(db, actor, bidId, bcId) {
  getBid(db, actor, bidId);
  db.prepare('DELETE FROM bid_clients WHERE id = ? AND bid_id = ?').run(bcId, bidId);
  audit(db, actor, 'bid.clients.remove', 'bid', bidId, { bid_client: bcId });
}

export function bidClients(db, bidId) {
  return db
    .prepare(
      `SELECT bc.*, c.legal_name, c.mse_class, c.biz_type, c.lang AS client_lang FROM bid_clients bc JOIN clients c ON c.id = bc.client_id
       WHERE bc.bid_id = ? ORDER BY CASE bc.verdict WHEN 'go' THEN 0 WHEN 'check' THEN 1 ELSE 2 END, c.legal_name`,
    )
    .all(bidId)
    .map((r) => ({ ...r, check: r.check_result ? JSON.parse(r.check_result) : null }));
}

export function getBidClient(db, actor, bidId, bcId) {
  getBid(db, actor, bidId);
  const bc = db.prepare('SELECT * FROM bid_clients WHERE id = ? AND bid_id = ?').get(Number(bcId), Number(bidId));
  if (!bc) throw notFound('Client on this bid');
  return { ...bc, check: bc.check_result ? JSON.parse(bc.check_result) : null };
}

/** Same-bid conflict: one firm preparing 2+ competing sellers on one bid (Competition Act s.3(3) caution). */
export function conflictState(db, bidId) {
  const active = db
    .prepare(`SELECT bc.client_id, c.legal_name FROM bid_clients bc JOIN clients c ON c.id = bc.client_id WHERE bc.bid_id = ? AND bc.stage IN (${ACTIVE_STAGES.map(() => '?').join(',')})`)
    .all(bidId, ...ACTIVE_STAGES);
  if (active.length < 2) return { conflict: false, clients: active };
  const key = active.map((a) => a.client_id).sort((a, b) => a - b).join(',');
  const ack = db.prepare('SELECT a.*, u.name AS user_name FROM conflict_acks a JOIN users u ON u.id = a.user_id WHERE a.bid_id = ? AND a.clients = ? ORDER BY a.id DESC LIMIT 1').get(bidId, key);
  return { conflict: true, clients: active, key, ack: ack || null };
}

export function acknowledgeConflict(db, actor, bidId) {
  const st = conflictState(db, getBid(db, actor, bidId).id);
  if (!st.conflict) return;
  db.prepare('INSERT INTO conflict_acks (bid_id, user_id, clients, created_at) VALUES (?, ?, ?, ?)').run(bidId, actor.user.id, st.key, nowIso());
  audit(db, actor, 'bid.conflict.ack', 'bid', bidId, { clients: st.key });
}

export function setStage(db, actor, bidId, bcId, stage) {
  if (!Object.hasOwn(STAGES, stage)) throw invalid('Unknown stage.');
  const bid = getBid(db, actor, bidId);
  const bc = getBidClient(db, actor, bidId, bcId);
  tx(db, () => {
    const now = nowIso();
    db.prepare('UPDATE bid_clients SET stage = ?, rejected_at = ?, updated_at = ? WHERE id = ?').run(stage, stage === 'tech_rejected' ? bc.rejected_at || now : null, now, bc.id);
    // After a technical rejection the seller has one representation window of 48 hours.
    upsertDeadline(db, {
      firm_id: bid.firm_id,
      bid_id: bid.id,
      bid_client_id: bc.id,
      client_id: bc.client_id,
      kind: 'rejection_representation',
      title: `Represent against technical rejection (48 hours): ${bid.bid_number}`,
      due_at: stage === 'tech_rejected' ? new Date(new Date(bc.rejected_at || now).getTime() + 48 * 3600000).toISOString() : null,
    });
    audit(db, actor, 'bid.stage', 'bid', bid.id, { bid_client: bc.id, stage });
  });
}

/** Record the result. Prices are kept only with the seller's price-memory consent. */
export function recordResult(db, actor, bidId, bcId, { rank, l1, own, note }) {
  const bc = getBidClient(db, actor, bidId, bcId);
  const priceOk = hasConsent(db, bc.client_id, 'price_memory');
  const r = rank === '' || rank == null ? null : Number(rank);
  if (r !== null && (!Number.isInteger(r) || r < 1 || r > 999)) throw invalid('Rank must be a whole number (1 = L1).');
  const lp = String(l1 ?? '').trim() ? toPaise(l1) : null;
  const op = String(own ?? '').trim() ? toPaise(own) : null;
  if ((String(l1 ?? '').trim() && lp === null) || (String(own ?? '').trim() && op === null)) throw invalid('Enter prices in rupees.');
  db.prepare('UPDATE bid_clients SET result_rank = ?, l1_price_paise = ?, own_price_paise = ?, result_note = ?, updated_at = ? WHERE id = ?').run(
    r,
    priceOk ? lp : null,
    priceOk ? op : null,
    guardFreeText(note, 'Note')?.slice(0, 300) || null,
    nowIso(),
    bc.id,
  );
  audit(db, actor, 'bid.result', 'bid', Number(bidId), { bid_client: bc.id, rank: r, prices: priceOk });
  return { pricesStored: priceOk };
}

export function setOverride(db, actor, bidId, bcId, reqKey, { status, note, document_id }) {
  const bid = getBid(db, actor, bidId);
  const bc = getBidClient(db, actor, bidId, bcId);
  const req = requirementsForBid(db, bid).find((r) => r.key === reqKey);
  if (status !== 'clear' && !req) throw invalid('This requirement is not on the current version of the bid.');
  note = guardFreeText(note, 'Note');
  if (status === 'clear') db.prepare('DELETE FROM check_overrides WHERE bid_client_id = ? AND req_key = ?').run(bc.id, reqKey);
  else {
    if (!['met', 'missing', 'na'].includes(status)) throw invalid('Choose met, missing or not applicable.');
    let docId = document_id ? Number(document_id) : null;
    if (docId && !db.prepare('SELECT 1 FROM documents WHERE id = ? AND client_id = ? AND deleted_at IS NULL').get(docId, bc.client_id)) docId = null;
    db.prepare(
      `INSERT INTO check_overrides (bid_client_id, req_key, status, document_id, note, user_id, created_at, req_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (bid_client_id, req_key) DO UPDATE SET status = excluded.status, document_id = excluded.document_id, note = excluded.note, user_id = excluded.user_id, created_at = excluded.created_at, req_hash = excluded.req_hash`,
    ).run(bc.id, String(reqKey).slice(0, 120), status, docId, String(note || '').trim().slice(0, 300) || null, actor.user.id, nowIso(), reqHash(req));
  }
  checkOne(db, bid, bc);
  audit(db, actor, 'bid.override', 'bid', bid.id, { bid_client: bc.id, req: reqKey, status });
}

/** Price memory: results across the firm's bids for clients that allowed it. */
export function priceHistory(db, actor, { q = '' } = {}) {
  const like = `%${String(q).trim().toLowerCase()}%`;
  return db
    .prepare(
      `SELECT b.bid_number, b.title, b.buyer, b.bid_end_at, c.legal_name, bc.stage, bc.result_rank, bc.l1_price_paise, bc.own_price_paise, bc.result_note
       FROM bid_clients bc JOIN bids b ON b.id = bc.bid_id JOIN clients c ON c.id = bc.client_id
       WHERE b.firm_id = ? AND (bc.result_rank IS NOT NULL OR bc.l1_price_paise IS NOT NULL OR bc.stage IN ('won','lost','tech_rejected'))
         AND (lower(coalesce(b.title,'')) LIKE ? OR lower(coalesce(b.buyer,'')) LIKE ? OR lower(c.legal_name) LIKE ?)
       ORDER BY b.bid_end_at DESC LIMIT 500`,
    )
    .all(actor.firm.id, like, like, like);
}

export function reportFeedback(db, actor, bidId, { kind, req_key, note }) {
  const bid = getBid(db, actor, bidId);
  const doc = currentDoc(db, bid);
  if (!['missed', 'wrong', 'other'].includes(kind)) throw invalid('Choose what is wrong.');
  const n = guardFreeText(note, 'Note') || '';
  if (n.length < 5) throw invalid('Tell us what was missed or wrong (a few words).');
  db.prepare('INSERT INTO feedback (firm_id, user_id, bid_doc_id, req_key, kind, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    actor.firm.id,
    actor.user.id,
    doc?.id ?? null,
    req_key ? String(req_key).slice(0, 120) : null,
    kind,
    n.slice(0, 1000),
    nowIso(),
  );
}

export { AppError, PARSER_VERSION };

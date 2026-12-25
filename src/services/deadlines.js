// Deadlines: bid dates, representation windows, hard-copy delivery, document expiry, award dates.
// Reminders go to firm users (email always; WhatsApp only if they opted in) and to a client's contact on
// WhatsApp only when the client gave WhatsApp consent (no messages to people who never opted in).
import { config } from '../config.js';
import { nowIso, clock, fmtDateTime, fmtDate, addDays } from '../lib/dates.js';
import { enqueue } from './outbox.js';
import { hasConsent, consentPhone } from './consent.js';

const STAGES = [
  { key: '7d', ms: 7 * 86400000, when: 'In 7 days' },
  { key: '3d', ms: 3 * 86400000, when: 'In 3 days' },
  { key: '1d', ms: 86400000, when: 'Tomorrow' },
  { key: '6h', ms: 6 * 3600000, when: 'In 6 hours' },
];

/** Insert or update an automatic deadline identified by (firm, kind, bid/bid_client/award/document). */
export function upsertDeadline(db, d) {
  const ids = [d.bid_id ?? null, d.bid_client_id ?? null, d.award_id ?? null, d.document_id ?? null];
  const existing = db
    .prepare('SELECT * FROM deadlines WHERE firm_id = ? AND kind = ? AND bid_id IS ? AND bid_client_id IS ? AND award_id IS ? AND document_id IS ? AND auto = 1')
    .get(d.firm_id, d.kind, ...ids);
  if (!d.due_at) {
    if (existing) db.prepare('DELETE FROM deadlines WHERE id = ?').run(existing.id);
    return null;
  }
  if (existing) {
    // A moved date (corrigendum) re-arms the reminders.
    const moved = existing.due_at !== d.due_at;
    db.prepare('UPDATE deadlines SET title = ?, due_at = ?, client_id = ?, reminded = ? WHERE id = ?').run(d.title, d.due_at, d.client_id ?? null, moved ? '' : existing.reminded, existing.id);
    return existing.id;
  }
  return Number(
    db
      .prepare('INSERT INTO deadlines (firm_id, bid_id, bid_client_id, award_id, client_id, document_id, kind, title, due_at, auto, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
      .run(d.firm_id, ...ids.slice(0, 3), d.client_id ?? null, ids[3], d.kind, d.title, d.due_at, nowIso()).lastInsertRowid,
  );
}

export function addManualDeadline(db, actor, { title, due_at, bid_id = null, client_id = null }) {
  return Number(
    db
      .prepare('INSERT INTO deadlines (firm_id, bid_id, client_id, kind, title, due_at, auto, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
      .run(actor.firm.id, bid_id, client_id, 'manual', String(title).slice(0, 200), due_at, nowIso()).lastInsertRowid,
  );
}

/** Sync the automatic deadlines of a bid from its dates and requirements. */
export function syncBidDeadlines(db, bid, dates, reqs = []) {
  const label = bid.bid_number || `Bid #${bid.id}`;
  upsertDeadline(db, { firm_id: bid.firm_id, bid_id: bid.id, kind: 'bid_end', title: `Bid closes: ${label}`, due_at: dates.bidEnd });
  upsertDeadline(db, { firm_id: bid.firm_id, bid_id: bid.id, kind: 'bid_open', title: `Bid opens: ${label}`, due_at: dates.bidOpen });
  upsertDeadline(db, { firm_id: bid.firm_id, bid_id: bid.id, kind: 'prebid', title: `Pre-bid meeting: ${label}`, due_at: dates.prebid });
  const rep = dates.representationBy && dates.representationBy > nowIso() ? dates.representationBy : null;
  upsertDeadline(db, { firm_id: bid.firm_id, bid_id: bid.id, kind: 'representation', title: `Last day to object to ATC clauses: ${label}`, due_at: rep });
  const phys = reqs.find((r) => r.key === 'action:physical');
  const days = phys?.params?.days;
  upsertDeadline(db, {
    firm_id: bid.firm_id,
    bid_id: bid.id,
    kind: 'hard_copy',
    title: `Deliver hard copies to the buyer: ${label}`,
    due_at: phys && dates.bidEnd ? new Date(new Date(dates.bidEnd).getTime() + (days || 0) * 86400000).toISOString() : null,
  });
}

/** Document expiry deadlines for the whole firm (idempotent). */
export function syncExpiryDeadlines(db, firmId) {
  const docs = db
    .prepare(
      `SELECT d.id, d.doc_type, d.title, d.expires_on, c.id AS client_id, c.legal_name FROM documents d JOIN clients c ON c.id = d.client_id
       WHERE c.firm_id = ? AND c.archived_at IS NULL AND d.deleted_at IS NULL AND d.expires_on IS NOT NULL`,
    )
    .all(firmId);
  for (const d of docs)
    upsertDeadline(db, { firm_id: firmId, document_id: d.id, client_id: d.client_id, kind: 'doc_expiry', title: `${d.title} expires (${d.legal_name})`, due_at: `${d.expires_on}T18:29:59.000Z` });
}

// Closing a bid ends its pre-close dates; the bid opening, hard copies and the 48-hour rejection appeal come
// later and still count. An archived client's certificates are no longer tracked.
const LIVE_DEADLINES = `FROM deadlines dl LEFT JOIN bids b ON b.id = dl.bid_id LEFT JOIN clients c ON c.id = dl.client_id
  WHERE (dl.bid_id IS NULL OR b.status = 'open' OR (b.status = 'closed' AND dl.kind NOT IN ('bid_end', 'prebid', 'representation')))
    AND (dl.kind != 'doc_expiry' OR c.archived_at IS NULL)`;

export function listDeadlines(db, actor, { from = null, days = 60, includeDone = false } = {}) {
  const start = from || new Date(clock.now().getTime() - 2 * 86400000).toISOString();
  const end = addDays(clock.now(), days).toISOString();
  return db
    .prepare(
      `SELECT dl.*, b.bid_number, c.legal_name AS client_name ${LIVE_DEADLINES}
         AND dl.firm_id = ? AND dl.due_at >= ? AND dl.due_at <= ? ${includeDone ? '' : 'AND dl.done_at IS NULL'}
       ORDER BY dl.due_at`,
    )
    .all(actor.firm.id, start, end);
}

export function markDone(db, actor, id, done = true) {
  db.prepare('UPDATE deadlines SET done_at = ? WHERE id = ? AND firm_id = ?').run(done ? nowIso() : null, id, actor.firm.id);
}

/** Send due reminder stages. Idempotent per (deadline, stage). */
export function runReminders(db, origin = config.publicUrl || 'http://localhost:3000') {
  const now = clock.now().getTime();
  const rows = db
    .prepare(`SELECT dl.*, c.legal_name AS client_name ${LIVE_DEADLINES} AND dl.done_at IS NULL AND dl.due_at > ? AND dl.due_at <= ?`)
    .all(new Date(now).toISOString(), new Date(now + 7 * 86400000 + 3600000).toISOString());
  let queued = 0;
  for (const d of rows) {
    const left = new Date(d.due_at).getTime() - now;
    const stage = [...STAGES].reverse().find((s) => left <= s.ms);
    if (!stage) continue;
    const sent = new Set(String(d.reminded || '').split(',').filter(Boolean));
    if (sent.has(stage.key)) continue;
    // Never send an earlier stage after a later one (e.g. a deadline added 2 days out gets "3d", not "7d").
    sent.add(stage.key);
    db.prepare('UPDATE deadlines SET reminded = ? WHERE id = ?').run([...sent].join(','), d.id);
    const link = d.bid_id ? `${origin}/bids/${d.bid_id}` : d.client_id ? `${origin}/clients/${d.client_id}` : `${origin}/deadlines`;
    const due = d.kind === 'doc_expiry' ? fmtDate(d.due_at) : fmtDateTime(d.due_at);
    const users = db.prepare('SELECT email, phone, wa_opt_in FROM users WHERE firm_id = ? AND active = 1').all(d.firm_id);
    for (const u of users) {
      enqueue(db, { channel: 'email', recipient: u.email, template: 'deadline', payload: { when: stage.when, title: d.title, due, link }, firmId: d.firm_id, dedupeKey: `dl:${d.id}:${stage.key}:${u.email}` });
      if (u.wa_opt_in && u.phone)
        enqueue(db, { channel: 'whatsapp', recipient: u.phone, template: 'deadline', payload: { when: stage.when, title: d.title, due, link }, firmId: d.firm_id, dedupeKey: `dlw:${d.id}:${stage.key}:${u.phone}` });
      queued++;
    }
    if (d.kind === 'doc_expiry' && d.client_id && ['7d', '1d'].includes(stage.key) && hasConsent(db, d.client_id, 'whatsapp')) {
      const to = consentPhone(db, d.client_id, 'whatsapp'); // the number that opted in, not one edited later
      if (to)
        enqueue(db, { channel: 'whatsapp', recipient: to, template: 'expiry', payload: { doc: d.title, client: d.client_name, due, link }, firmId: d.firm_id, dedupeKey: `dlc:${d.id}:${stage.key}` });
    }
  }
  return queued;
}

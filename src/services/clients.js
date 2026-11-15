import { createHash } from 'node:crypto';
import { tx } from '../db.js';
import { nowIso } from '../lib/dates.js';
import { validateGstin, validateUdyam, isStateCode, panOf } from '../lib/gstin.js';
import { toPaise } from '../lib/money.js';
import { invalid, notFound } from './errors.js';
import { audit } from './audit.js';
import { normPhone } from './accounts.js';

// ---------- sensitive-data guards (panel: never store portal passwords/OTPs; mask Aadhaar) ----------

const AADHAAR = /\b([2-9]\d{3})[\s-]?(\d{4})[\s-]?(\d{4})\b/g;
/** Replace anything shaped like an Aadhaar number with XXXX XXXX 1234. */
export const maskAadhaar = (text) => (text == null ? text : String(text).replace(AADHAAR, (_, a, b, c) => `XXXX XXXX ${c}`));

/** Text that looks like it carries a login secret ("GeM password: ...", "OTP 482913"). */
export function looksLikeSecret(text) {
  const t = String(text || '');
  return /\b(pass\s?word|passwd|pwd|login\s?pin|m-?pin|otp)\b\s*[:=\-–]?\s*\S{4,}/i.test(t);
}

export function guardFreeText(text, field = 'Notes') {
  if (looksLikeSecret(text)) throw invalid(`${field}: do not store portal passwords or OTPs here. Nivida never needs them.`);
  return maskAadhaar(String(text || '').trim()) || null;
}

/** Keep only the last 4 characters of a PAN: "******234F". */
export function maskPan(pan) {
  const p = String(pan || '').toUpperCase().replace(/\s+/g, '');
  if (!p) return null;
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(p)) throw invalid('PAN looks like ABCDE1234F.');
  return '******' + p.slice(6);
}

export const MSE_CLASSES = { micro: 'Micro', small: 'Small', medium: 'Medium', none: 'Not an MSE' };
export const BIZ_TYPES = { manufacturer: 'Manufacturer / OEM', service: 'Service provider', trader: 'Trader / reseller', oem_reseller: 'Authorised reseller of an OEM' };

function cleanClient(f) {
  const legal = String(f.legal_name || '').trim();
  if (legal.length < 2 || legal.length > 160) throw invalid('Enter the seller’s legal name.');
  let gstin = String(f.gstin || '').trim().toUpperCase() || null;
  let stateCode = String(f.state_code || '').trim() || null;
  if (gstin) {
    const v = validateGstin(gstin);
    if (!v.ok) throw invalid(v.error);
    gstin = v.gstin;
    stateCode = v.stateCode;
  }
  if (stateCode && !isStateCode(stateCode)) throw invalid('Choose a state.');
  let pan = f.pan ? maskPan(f.pan) : gstin ? '******' + panOf(gstin).slice(6) : null;
  let udyam = String(f.udyam_no || '').trim().toUpperCase() || null;
  if (udyam) {
    const v = validateUdyam(udyam);
    if (!v.ok) throw invalid(v.error);
    udyam = v.udyam;
  }
  const mse = Object.hasOwn(MSE_CLASSES, f.mse_class) ? f.mse_class : 'none';
  if ((mse === 'micro' || mse === 'small' || mse === 'medium') && !udyam) throw invalid('Add the Udyam number for an MSE seller.');
  const biz = Object.hasOwn(BIZ_TYPES, f.biz_type) ? f.biz_type : 'service';
  const phone = f.contact_phone ? normPhone(f.contact_phone) : null;
  if (f.contact_phone && !phone) throw invalid('Contact mobile: enter a 10-digit Indian number.');
  const email = String(f.contact_email || '').trim().toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) throw invalid('Contact email does not look right.');
  const officeStates = [].concat(f.office_states || []).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter((x) => isStateCode(x));
  const dpiit = String(f.dpiit_no || '').trim().toUpperCase() || null;
  if (dpiit && !/^DIPP\d{3,8}$/.test(dpiit)) throw invalid('DPIIT number looks like DIPP12345.');
  const inc = String(f.incorporated_on || '').trim() || null;
  if (inc && !/^\d{4}-\d{2}-\d{2}$/.test(inc)) throw invalid('Incorporation date: use the date picker.');
  return {
    legal_name: legal,
    trade_name: String(f.trade_name || '').trim() || null,
    gstin,
    pan_masked: pan,
    udyam_no: udyam,
    mse_class: mse,
    biz_type: biz,
    is_oem: f.is_oem === '1' || f.is_oem === true || f.is_oem === 'on' || biz === 'manufacturer' ? 1 : 0,
    dpiit_no: dpiit,
    state_code: stateCode,
    office_states: [...new Set([...(stateCode ? [stateCode] : []), ...officeStates])].join(','),
    categories: String(f.categories || '').trim().slice(0, 300) || null,
    contact_name: String(f.contact_name || '').trim().slice(0, 80) || null,
    contact_phone: phone,
    contact_email: email,
    lang: ['en', 'hi', 'gu'].includes(f.lang) ? f.lang : 'en',
    incorporated_on: inc,
    notes: guardFreeText(f.notes),
  };
}

export function createClient(db, actor, fields, { maxClients = Infinity } = {}) {
  const c = cleanClient(fields);
  const n = db.prepare('SELECT COUNT(*) n FROM clients WHERE firm_id = ? AND archived_at IS NULL').get(actor.firm.id).n;
  if (n >= maxClients) throw invalid(`Your plan allows ${maxClients} active clients. Archive a client or upgrade your plan.`);
  if (c.gstin && db.prepare('SELECT 1 FROM clients WHERE firm_id = ? AND gstin = ? AND archived_at IS NULL').get(actor.firm.id, c.gstin)) throw invalid('A client with this GSTIN already exists.');
  const now = nowIso();
  const cols = Object.keys(c);
  const r = db
    .prepare(`INSERT INTO clients (firm_id, ${cols.join(', ')}, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?)`)
    .run(actor.firm.id, ...cols.map((k) => c[k]), now, now);
  const id = Number(r.lastInsertRowid);
  audit(db, actor, 'client.create', 'client', id);
  return id;
}

export function updateClient(db, actor, id, fields) {
  const existing = getClient(db, actor, id);
  const c = cleanClient({ ...fields, pan: fields.pan || undefined });
  if (!fields.pan) c.pan_masked = c.gstin ? c.pan_masked : existing.pan_masked;
  const cols = Object.keys(c);
  db.prepare(`UPDATE clients SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND firm_id = ?`).run(...cols.map((k) => c[k]), nowIso(), id, actor.firm.id);
  audit(db, actor, 'client.update', 'client', id);
}

/** Firm-scoped fetch: a client of another firm is "not found", never "forbidden" (no existence leak). */
export function getClient(db, actor, id) {
  const c = db.prepare('SELECT * FROM clients WHERE id = ? AND firm_id = ?').get(Number(id), actor.firm.id);
  if (!c) throw notFound('Client');
  return c;
}

export function listClients(db, actor, { q = '', archived = false } = {}) {
  const like = `%${String(q).trim().toLowerCase()}%`;
  return db
    .prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM documents d WHERE d.client_id = c.id AND d.deleted_at IS NULL) AS doc_count,
         (SELECT MIN(expires_on) FROM documents d WHERE d.client_id = c.id AND d.deleted_at IS NULL AND d.expires_on IS NOT NULL AND d.expires_on >= date('now')) AS next_expiry,
         (SELECT COUNT(*) FROM documents d WHERE d.client_id = c.id AND d.deleted_at IS NULL AND d.expires_on IS NOT NULL AND d.expires_on < date('now')) AS expired_docs,
         (SELECT k.granted FROM consents k WHERE k.client_id = c.id AND k.purpose = 'vault' AND k.withdrawn_at IS NULL ORDER BY k.id DESC LIMIT 1) AS vault_consent,
         (SELECT COUNT(*) FROM consent_requests q WHERE q.client_id = c.id AND q.completed_at IS NULL AND q.expires_at > ?) AS consent_pending
       FROM clients c
       WHERE c.firm_id = ? AND (c.archived_at IS NULL) = ? AND (lower(c.legal_name) LIKE ? OR lower(coalesce(c.trade_name,'')) LIKE ? OR lower(coalesce(c.gstin,'')) LIKE ?)
       ORDER BY c.legal_name COLLATE NOCASE`,
    )
    .all(new Date().toISOString(), actor.firm.id, archived ? 0 : 1, like, like, like);
}

export function setArchived(db, actor, id, archived, { maxClients = Infinity } = {}) {
  const c = getClient(db, actor, id);
  if (!archived) {
    if (c.erased_at) throw invalid('This client was erased at their request and cannot be restored. Add them again if they come back (with fresh consent).');
    const n = db.prepare('SELECT COUNT(*) n FROM clients WHERE firm_id = ? AND archived_at IS NULL').get(actor.firm.id).n;
    if (n >= maxClients) throw invalid(`Your plan allows ${maxClients} active clients. Archive another client or upgrade your plan.`);
  }
  db.prepare('UPDATE clients SET archived_at = ?, updated_at = ? WHERE id = ?').run(archived ? nowIso() : null, nowIso(), id);
  audit(db, actor, archived ? 'client.archive' : 'client.restore', 'client', id);
}

// ---------- turnover and experience ----------

const FY_RE = /^(20\d{2})-(\d{2})$/;
export function fyLabel(startYear) {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function setTurnover(db, actor, clientId, rows) {
  getClient(db, actor, clientId);
  tx(db, () => {
    for (const { fy, amount } of rows) {
      const m = FY_RE.exec(String(fy || ''));
      if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2])) throw invalid(`Financial year ${fy} should look like 2025-26.`);
      const s = String(amount ?? '').trim();
      if (s === '') {
        db.prepare('DELETE FROM client_turnover WHERE client_id = ? AND fy = ?').run(clientId, fy);
        continue;
      }
      const paise = toPaise(s);
      if (paise === null) throw invalid(`Turnover for ${fy}: enter an amount in rupees.`);
      db.prepare('INSERT INTO client_turnover (client_id, fy, amount_paise) VALUES (?, ?, ?) ON CONFLICT (client_id, fy) DO UPDATE SET amount_paise = excluded.amount_paise').run(clientId, fy, paise);
    }
  });
  audit(db, actor, 'client.turnover', 'client', clientId);
}

export function turnoverOf(db, clientId) {
  return db.prepare('SELECT fy, amount_paise FROM client_turnover WHERE client_id = ? ORDER BY fy DESC').all(clientId);
}

export function addExperience(db, actor, clientId, f) {
  getClient(db, actor, clientId);
  const buyer = String(f.buyer || '').trim();
  if (buyer.length < 2) throw invalid('Enter the buyer (department or company) for this order.');
  const start = String(f.start_date || '').trim() || null;
  const end = String(f.end_date || '').trim() || null;
  for (const d of [start, end]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw invalid('Use the date picker for dates.');
  if (start && end && end < start) throw invalid('The end date is before the start date.');
  const value = String(f.value || '').trim() ? toPaise(f.value) : null;
  if (String(f.value || '').trim() && value === null) throw invalid('Order value: enter an amount in rupees.');
  let docId = f.document_id ? Number(f.document_id) : null;
  if (docId && !db.prepare('SELECT 1 FROM documents WHERE id = ? AND client_id = ? AND deleted_at IS NULL').get(docId, clientId)) docId = null;
  const r = db
    .prepare('INSERT INTO client_experience (client_id, buyer, govt, description, value_paise, start_date, end_date, document_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(clientId, buyer.slice(0, 160), f.govt === '0' ? 0 : 1, guardFreeText(f.description, 'Description'), value, start, end, docId, nowIso());
  audit(db, actor, 'client.experience.add', 'client', clientId);
  return Number(r.lastInsertRowid);
}

export function removeExperience(db, actor, clientId, expId) {
  getClient(db, actor, clientId);
  db.prepare('DELETE FROM client_experience WHERE id = ? AND client_id = ?').run(expId, clientId);
}

export function experienceOf(db, clientId) {
  return db.prepare('SELECT * FROM client_experience WHERE client_id = ? ORDER BY coalesce(start_date, created_at) DESC').all(clientId);
}

// ---------- seller's own consent link ----------
export const manageTokenHash = (t) => createHash('sha256').update(String(t)).digest('hex');

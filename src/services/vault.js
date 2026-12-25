import { tx } from '../db.js';
import { nowIso, clock, istDateInput, addDays } from '../lib/dates.js';
import { csvObjects } from '../lib/csvparse.js';
import { DOC_TYPES, docLabel } from '../extract/taxonomy.js';
import { invalid, notFound, AppError } from './errors.js';
import { audit } from './audit.js';
import { getClient, guardFreeText, maskAadhaar } from './clients.js';
import { hasConsent } from './consent.js';
import { storeFile, deleteFile, getFile, readStored } from './files.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function needVaultConsent(db, client) {
  if (!hasConsent(db, client.id, 'vault'))
    throw new AppError(`${client.legal_name} has not given consent for the document vault yet. Send them the consent link first.`, 409, { code: 'consent_required' });
}

function cleanDoc(f) {
  const type = String(f.doc_type || '').trim();
  if (!Object.hasOwn(DOC_TYPES, type)) throw invalid('Choose a document type.');
  const issued = String(f.issued_on || '').trim() || null;
  const expires = String(f.expires_on || '').trim() || null;
  for (const d of [issued, expires]) if (d && !DATE.test(d)) throw invalid('Use the date picker for dates.');
  if (issued && expires && expires < issued) throw invalid('The expiry date is before the issue date.');
  const meta = {};
  if (f.oem) meta.oem = String(f.oem).trim().slice(0, 80);
  if (f.products) meta.products = String(f.products).trim().slice(0, 200);
  if (f.scope) meta.scope = String(f.scope).trim().slice(0, 200);
  return {
    doc_type: type,
    title: guardFreeText(f.title, 'Title')?.slice(0, 160) || docLabel(type),
    ref_no: maskAadhaar(String(f.ref_no || '').trim().slice(0, 80)) || null,
    issued_on: issued,
    expires_on: expires,
    meta: JSON.stringify(meta),
  };
}

/** Add a document (metadata, optional file). Returns the new document id. */
export function addDocument(db, actor, clientId, fields, file = null) {
  const client = getClient(db, actor, clientId);
  needVaultConsent(db, client);
  const d = cleanDoc(fields);
  return tx(db, () => {
    const stored = file?.data?.length ? storeFile(db, { firmId: actor.firm.id, data: file.data, originalName: file.filename }) : null;
    const r = db
      .prepare(
        'INSERT INTO documents (client_id, doc_type, title, file_id, ref_no, issued_on, expires_on, meta, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(client.id, d.doc_type, d.title, stored?.id ?? null, d.ref_no, d.issued_on, d.expires_on, d.meta, actor.user.id, nowIso());
    const id = Number(r.lastInsertRowid);
    audit(db, actor, 'document.add', 'document', id, { client: client.id, type: d.doc_type, file: !!stored });
    return id;
  });
}

export function updateDocument(db, actor, docId, fields, file = null) {
  const doc = getDocument(db, actor, docId);
  const client = getClient(db, actor, doc.client_id);
  needVaultConsent(db, client);
  const d = cleanDoc({ ...fields, doc_type: fields.doc_type || doc.doc_type });
  tx(db, () => {
    let fileId = doc.file_id;
    if (file?.data?.length) {
      const stored = storeFile(db, { firmId: actor.firm.id, data: file.data, originalName: file.filename });
      if (doc.file_id) deleteFile(db, doc.file_id);
      fileId = stored.id;
    }
    db.prepare('UPDATE documents SET doc_type = ?, title = ?, file_id = ?, ref_no = ?, issued_on = ?, expires_on = ?, meta = ? WHERE id = ?').run(
      d.doc_type,
      d.title,
      fileId,
      d.ref_no,
      d.issued_on,
      d.expires_on,
      d.meta,
      doc.id,
    );
    // A renewed document clears its old expiry reminder.
    db.prepare("DELETE FROM deadlines WHERE document_id = ? AND kind = 'doc_expiry'").run(doc.id);
  });
  audit(db, actor, 'document.update', 'document', doc.id);
}

/** Firm-scoped document fetch (through the client's firm). */
export function getDocument(db, actor, docId) {
  const d = db
    .prepare('SELECT d.* FROM documents d JOIN clients c ON c.id = d.client_id WHERE d.id = ? AND c.firm_id = ? AND d.deleted_at IS NULL')
    .get(Number(docId), actor.firm.id);
  if (!d) throw notFound('Document');
  return { ...d, meta: JSON.parse(d.meta || '{}') };
}

export function deleteDocument(db, actor, docId) {
  const d = getDocument(db, actor, docId);
  tx(db, () => {
    if (d.file_id) deleteFile(db, d.file_id);
    db.prepare('UPDATE documents SET deleted_at = ?, file_id = NULL WHERE id = ?').run(nowIso(), d.id);
    db.prepare("DELETE FROM deadlines WHERE document_id = ?").run(d.id);
  });
  audit(db, actor, 'document.delete', 'document', d.id, { client: d.client_id, type: d.doc_type });
}

export function listDocuments(db, clientId) {
  return db
    .prepare(
      `SELECT d.*, f.mime, f.size, f.original_name FROM documents d LEFT JOIN files f ON f.id = d.file_id
       WHERE d.client_id = ? AND d.deleted_at IS NULL ORDER BY d.doc_type, d.expires_on DESC`,
    )
    .all(clientId)
    .map((d) => ({ ...d, meta: JSON.parse(d.meta || '{}') }));
}

/** The file behind a document, for an access-checked download. */
export function documentFile(db, actor, docId) {
  const d = getDocument(db, actor, docId);
  if (!d.file_id) throw notFound('File');
  const f = getFile(db, d.file_id);
  const data = f && readStored(f);
  if (!data) throw notFound('File');
  audit(db, actor, 'document.download', 'document', d.id);
  return { data, mime: f.mime, name: f.original_name || `${d.doc_type}.${f.mime.split('/')[1]}` };
}

/** Documents expiring within `days` (or already expired) across the firm. */
export function expiringDocuments(db, actor, days = 45) {
  const until = istDateInput(addDays(clock.now(), days));
  return db
    .prepare(
      `SELECT d.*, c.legal_name AS client_name FROM documents d JOIN clients c ON c.id = d.client_id
       WHERE c.firm_id = ? AND c.archived_at IS NULL AND d.deleted_at IS NULL AND d.expires_on IS NOT NULL AND d.expires_on <= ?
       ORDER BY d.expires_on`,
    )
    .all(actor.firm.id, until);
}

export const IMPORT_COLUMNS = ['client_gstin', 'client_name', 'doc_type', 'title', 'ref_no', 'issued_on', 'expires_on'];

/**
 * Bulk import document metadata from CSV (no files). Rows are matched to clients by GSTIN, else exact name.
 * Returns { added, errors: [{row, error}], clientIds }. Rows for clients without vault consent are reported, not added.
 */
export function importDocumentsCsv(db, actor, text) {
  let rows;
  try {
    rows = csvObjects(String(text || ''), { maxRows: 2000 }).records.map((r) => r.data);
  } catch (e) {
    throw invalid(`The CSV could not be read: ${e.message}`);
  }
  if (!rows.length) throw invalid('The CSV has no rows.');
  const errors = [];
  const clientIds = new Set();
  let added = 0;
  const typeByLabel = Object.fromEntries(Object.entries(DOC_TYPES).map(([k, v]) => [v.label.toLowerCase(), k]));
  rows.forEach((r, i) => {
    const rowNo = i + 2;
    try {
      const gstin = String(r.client_gstin || '').trim().toUpperCase();
      const name = String(r.client_name || '').trim();
      const client = gstin
        ? db.prepare('SELECT * FROM clients WHERE firm_id = ? AND gstin = ? AND archived_at IS NULL').get(actor.firm.id, gstin)
        : db.prepare('SELECT * FROM clients WHERE firm_id = ? AND lower(legal_name) = lower(?) AND archived_at IS NULL').get(actor.firm.id, name);
      if (!client) throw invalid(`No client with ${gstin ? `GSTIN ${gstin}` : `name "${name}"`}.`);
      const t = String(r.doc_type || '').trim();
      const docType = Object.hasOwn(DOC_TYPES, t) ? t : typeByLabel[t.toLowerCase()];
      addDocument(db, actor, client.id, { ...r, doc_type: docType || t, issued_on: normDate(r.issued_on), expires_on: normDate(r.expires_on) });
      clientIds.add(client.id);
      added++;
    } catch (e) {
      errors.push({ row: rowNo, error: e.message });
    }
  });
  audit(db, actor, 'document.import', null, null, { added, errors: errors.length });
  return { added, errors, clientIds: [...clientIds] };
}

/** Accept 2026-03-31, 31-03-2026 or 31/03/2026. */
function normDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (DATE.test(s)) return s;
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s;
}

// Private file storage: files live outside the web root, named by random id, served only through
// access-checked routes. Content type comes from magic bytes, never from the upload.
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { config } from '../config.js';
import { nowIso } from '../lib/dates.js';
import { invalid } from './errors.js';

export function sniff(data) {
  if (!data || data.length < 8) return null;
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: 'pdf', type: 'application/pdf' };
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', type: 'image/png' };
  if (data.length > 12 && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  return null;
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function dir() {
  mkdirSync(config.filesDir, { recursive: true });
  return config.filesDir;
}

const cleanName = (n) =>
  String(n || 'file')
    .replace(/[\\/\u0000-\u001f"<>|:*?]+/g, '_')
    .slice(0, 120);

/** Store bytes; `firmId` null means a public bid document (shared cache). */
export function storeFile(db, { firmId = null, data, originalName, allow = ['pdf', 'jpg', 'png', 'webp'] }) {
  const kind = sniff(data);
  if (!kind || !allow.includes(kind.ext)) throw invalid(`Upload a ${allow.map((x) => x.toUpperCase()).join(', ')} file.`);
  if (data.length > config.maxUploadBytes) throw invalid('This file is too large.');
  const storage = `${randomBytes(16).toString('hex')}.${kind.ext}`;
  writeFileSync(join(dir(), storage), data, { mode: 0o600 });
  const r = db
    .prepare('INSERT INTO files (firm_id, sha256, mime, size, storage_name, original_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(firmId, sha256(data), kind.type, data.length, storage, cleanName(originalName), nowIso());
  return { id: Number(r.lastInsertRowid), mime: kind.type, ext: kind.ext, sha256: sha256(data) };
}

export function getFile(db, id) {
  return db.prepare('SELECT * FROM files WHERE id = ?').get(id) || null;
}

export function readStored(file) {
  const p = join(dir(), file.storage_name);
  if (!/^[a-f0-9]{32}\.(pdf|jpg|png|webp)$/.test(file.storage_name) || !existsSync(p)) return null;
  return readFileSync(p);
}

export function deleteFile(db, id) {
  const f = getFile(db, id);
  if (!f) return;
  const p = join(dir(), f.storage_name);
  try {
    if (/^[a-f0-9]{32}\.(pdf|jpg|png|webp)$/.test(f.storage_name) && existsSync(p)) unlinkSync(p);
  } catch {
    /* already gone */
  }
  db.prepare('UPDATE documents SET file_id = NULL WHERE file_id = ?').run(id);
  db.prepare('DELETE FROM files WHERE id = ?').run(id);
}

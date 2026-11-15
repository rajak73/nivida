// Consistent online backup (safe while the server runs): the SQLite database via VACUUM INTO and the private
// files folder as a tar.gz. Keeps the newest 14 of each. Usage: npm run backup
import { mkdirSync, readdirSync, unlinkSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../src/config.js';

const dir = process.env.NIVIDA_BACKUP_DIR || join(config.dataDir, 'backups');
mkdirSync(dir, { recursive: true });
const stamp = new Date(Date.now() + 330 * 60_000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
let base = `nivida-${stamp}`;
for (let n = 2; existsSync(join(dir, `${base}.db`)); n++) base = `nivida-${stamp}-${n}`;
const dbFile = join(dir, `${base}.db`);
const db = new DatabaseSync(config.dbPath, { readOnly: true });
db.exec(`VACUUM INTO '${dbFile.replace(/'/g, "''")}'`);
db.close();
const check = new DatabaseSync(dbFile, { readOnly: true });
const ok = Object.values(check.prepare('PRAGMA integrity_check').get())[0];
const firms = check.prepare('SELECT COUNT(*) AS n FROM firms').get().n;
const docs = check.prepare('SELECT COUNT(*) AS n FROM documents WHERE deleted_at IS NULL').get().n;
check.close();
let filesNote = 'no files folder';
if (existsSync(config.filesDir)) {
  const tgz = join(dir, `${base}-files.tar.gz`);
  execFileSync('tar', ['-czf', tgz, '-C', config.filesDir, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  filesNote = `files ${(statSync(tgz).size / 1024 / 1024).toFixed(1)} MB`;
}
const keep = 14;
for (const pattern of [/^nivida-\d{8}-\d{6}(-\d+)?\.db$/, /^nivida-\d{8}-\d{6}(-\d+)?-files\.tar\.gz$/]) {
  const files = readdirSync(dir).filter((f) => pattern.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) unlinkSync(join(dir, f));
}
console.log(`Backup written: ${dbFile} (${(statSync(dbFile).size / 1024).toFixed(0)} KB, ${firms} firms, ${docs} documents, integrity ${ok}; ${filesNote})`);
if (ok !== 'ok') process.exit(1);

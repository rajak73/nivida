// Build the file to upload to the server: release/nivida-<date>.tar.gz (code, docs, deploy kit, lockfile;
// never data, secrets, node_modules or the test corpus). Usage: npm run release
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = process.env.NIVIDA_RELEASE_DIR || join(root, 'release');
const stamp = new Date(Date.now() + 330 * 60_000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
mkdirSync(dir, { recursive: true });
const older = readdirSync(dir).filter((f) => /^nivida-\d{8}-\d{4}\.tar\.gz$/.test(f));
for (const f of older) unlinkSync(join(dir, f));
const out = join(dir, `nivida-${stamp}.tar.gz`);
const exclude = ['./data', './node_modules', './release', './.claude', './.git', './.github', './nivida.env', '*.env', '*.db', '*.db-wal', '*.db-shm', '.DS_Store'];
execFileSync('tar', ['--no-xattrs', '-czf', out, ...exclude.flatMap((p) => ['--exclude', p]), '-C', root, '.'], { stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' } });
const listing = execFileSync('tar', ['-tzf', out], { encoding: 'utf8' }).split('\n').filter(Boolean);
const leaked = listing.filter((f) => /(^|\/)(data\/|node_modules\/)|\.db$|(^|\/)[^/]*\.env$/.test(f));
if (leaked.length) {
  console.error(`Refusing: the release contains data or secrets: ${leaked.slice(0, 10).join(', ')}`);
  process.exit(1);
}
const sha = createHash('sha256').update(readFileSync(out)).digest('hex');
console.log(`Release: ${out}
  ${(statSync(out).size / 1024).toFixed(0)} KB, ${listing.length} entries, sha256 ${sha}
Send it to the server (see GO-LIVE.md):
  scp ${out} ubuntu@YOUR-SERVER-IP:~/nivida.tar.gz
On the server:
  rm -rf ~/nivida-release && mkdir ~/nivida-release && tar -xzf ~/nivida.tar.gz -C ~/nivida-release && cd ~/nivida-release
  sudo bash deploy/setup.sh ~/nivida.env      (first time)
  sudo bash deploy/update.sh                  (every later release)`);

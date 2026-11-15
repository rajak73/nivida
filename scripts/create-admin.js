// Create (or reset the password of) a platform admin.
//   npm run create-admin -- you@example.com [--name "Your Name"]
// The password is asked for twice (hidden), or read from NIVIDA_ADMIN_PASSWORD (for scripted setups).
// Uses the same database as the server (NIVIDA_DB / NIVIDA_DATA_DIR).
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createAdmin } from '../src/services/accounts.js';

function usage(msg) {
  if (msg) console.error(msg);
  console.error('Usage: npm run create-admin -- you@example.com [--name "Your Name"]');
  process.exit(2);
}

function parseArgs(argv) {
  const out = { email: null, name: 'Admin' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name') out.name = argv[++i] || out.name;
    else if (a.startsWith('--name=')) out.name = a.slice(7) || out.name;
    else if (a === '-h' || a === '--help') usage();
    else if (!out.email) out.email = a;
    else usage(`Unexpected argument: ${a}`);
  }
  return out;
}

/** Read one line from the terminal without echoing it. */
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
      // Piped input: read the first line.
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (c) => {
        buf += c;
        const nl = buf.indexOf('\n');
        if (nl >= 0) {
          stdin.pause();
          resolve(buf.slice(0, nl).replace(/\r$/, ''));
        }
      });
      stdin.on('end', () => resolve(buf.replace(/\r?\n$/, '')));
      stdin.on('error', reject);
      return;
    }
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const { email, name } = parseArgs(process.argv.slice(2));
  if (!email) usage('Give the admin email address.');
  let password = process.env.NIVIDA_ADMIN_PASSWORD || '';
  if (!password) {
    password = await askHidden('Password (at least 10 characters): ');
    if (process.stdin.isTTY) {
      const again = await askHidden('Repeat the password: ');
      if (again !== password) {
        console.error('The passwords do not match.');
        process.exit(1);
      }
    }
  }
  const db = openDb(config.dbPath);
  try {
    const id = createAdmin(db, email, password, String(name).trim().slice(0, 80) || 'Admin');
    console.log(`Admin ${email.trim().toLowerCase()} is ready (user #${id}). Log in at ${config.publicUrl || `http://localhost:${config.port}`}/login`);
  } catch (e) {
    console.error(e.message || e);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

main();

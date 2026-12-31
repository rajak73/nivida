// Offer v2 tools. Nothing here sends anything: it only reads settings and prints text.
//
//   npm run offer -- check [settings file]                       exits 1 and lists what is left, while any
//                                                                placeholder is unfilled or a promise is not built
//   npm run offer -- first-message [settings file] [--version en|hi|hi-latn] [--draft]
//                                                                prints the first-message text to copy by hand
//
// Without a settings file the current environment is used.
import { readFileSync, existsSync } from 'node:fs';
import { parseEnv } from '../src/lib/envfile.js';

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? null : args[i + 1] || '';
};
const draft = args.includes('--draft');
const file = args.slice(1).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--version');
if (!['check', 'first-message'].includes(cmd)) {
  console.error('Usage: npm run offer -- check [settings file]\n       npm run offer -- first-message [settings file] [--version en|hi|hi-latn] [--draft]');
  process.exit(2);
}
if (file) {
  if (!existsSync(file)) {
    console.error(`Settings file not found: ${file}`);
    process.exit(2);
  }
  Object.assign(process.env, parseEnv(readFileSync(file, 'utf8')));
}
const { config } = await import('../src/config.js');
const { offerProblems, firstMessage, OFFER_VERSIONS } = await import('../src/content/offer.js');
const problems = offerProblems(config);
const list = problems.map((p) => `  - ${p}`).join('\n');

if (cmd === 'check') {
  if (problems.length) {
    console.error(`The offer cannot be published yet (${problems.length} to fix):\n${list}`);
    process.exit(1);
  }
  console.log('The offer has no placeholder left and promises nothing unbuilt. Set OFFER_V2=1 to publish it.');
  process.exit(0);
}

const want = flag('--version');
const versions = want ? [want.toLowerCase()] : Object.keys(OFFER_VERSIONS);
if (versions.some((v) => !OFFER_VERSIONS[v])) {
  console.error(`Unknown version. Use one of: ${Object.keys(OFFER_VERSIONS).join(', ')}`);
  process.exit(2);
}
if (problems.length && !draft) {
  console.error(`Not printing the first message: it is not ready to send (${problems.length} to fix). Add --draft to read it anyway.\n${list}`);
  process.exit(1);
}
for (const v of versions) {
  console.log(`----- ${OFFER_VERSIONS[v].label}${problems.length ? ' (DRAFT: do not send)' : ''} -----`);
  console.log(firstMessage(config, v));
  console.log('');
}

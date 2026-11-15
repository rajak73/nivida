// Check a settings file before go-live:  node scripts/preflight.js nivida.env   (also: npm run preflight -- nivida.env)
// Prints every problem in plain words and exits 1 if any. With "get KEY" it prints one value (used by setup.sh).
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [file, cmd, key] = process.argv.slice(2);
if (!file || !existsSync(file)) {
  console.error('Usage: node scripts/preflight.js <settings file>   (copy deploy/nivida.env.example to start)');
  process.exit(2);
}
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}
const vals = parseEnv(readFileSync(file, 'utf8'));
if (cmd === 'get') {
  process.stdout.write(vals[key] || '');
  process.exit(0);
}
Object.assign(process.env, vals, { NIVIDA_DEMO: '' });
const { config, productionConfigProblems } = await import('../src/config.js');
const problems = productionConfigProblems(config);
// Values still copied from deploy/nivida.env.example
const PLACEHOLDER = /your-domain|Your Company|Full Name|XXXX0000000|A\/c 0000000000|Office address, City/i;
for (const [k, v] of Object.entries(vals)) if (PLACEHOLDER.test(v)) problems.push(`${k} still has the example value ("${v}")`);
const domain = vals.SITE_DOMAIN || '';
try {
  if (domain && new URL(config.publicUrl).host !== domain) problems.push(`SITE_DOMAIN (${domain}) must be the host of PUBLIC_URL (${config.publicUrl})`);
} catch {
  /* reported by PUBLIC_URL check */
}
if (!domain) problems.push('SITE_DOMAIN is not set (for example www.your-domain.in)');
if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(vals.ADMIN_EMAIL || '')) problems.push('ADMIN_EMAIL is not a valid email (the first admin login)');
if (vals.EMAIL_PROVIDER === 'resend' && (!vals.EMAIL_API_KEY || !vals.EMAIL_FROM)) problems.push('EMAIL_PROVIDER=resend needs EMAIL_API_KEY and EMAIL_FROM');
if (vals.EMAIL_PROVIDER === 'webhook' && !vals.EMAIL_WEBHOOK_URL) problems.push('EMAIL_PROVIDER=webhook needs EMAIL_WEBHOOK_URL');
if (vals.SMS_PROVIDER === 'msg91' && !vals.SMS_TEMPLATE_ID) problems.push('SMS_PROVIDER=msg91 needs SMS_TEMPLATE_ID (your DLT-approved OTP template)');
if ((vals.RAZORPAY_KEY_ID || vals.RAZORPAY_KEY_SECRET) && !(vals.RAZORPAY_KEY_ID && vals.RAZORPAY_KEY_SECRET && vals.RAZORPAY_WEBHOOK_SECRET)) problems.push('Razorpay needs all three: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET');
if ((vals.WHATSAPP_TOKEN || vals.WHATSAPP_PHONE_NUMBER_ID) && !(vals.WHATSAPP_TOKEN && vals.WHATSAPP_PHONE_NUMBER_ID)) problems.push('WhatsApp needs both WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID');
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) problems.push(`Node.js 22.13 or newer is required (this is ${process.versions.node})`);
// The PDF reader must work on this machine.
try {
  const { extractPdf } = await import('../src/extract/pdftext.js');
  const { parseGemBid } = await import('../src/extract/gem.js');
  const pdf = readFileSync(fileURLToPath(new URL('../test/fixtures/gem-2024-consultancy.pdf', import.meta.url)));
  const b = parseGemBid(await extractPdf(pdf));
  if (b.bidNumber !== 'GEM/2024/B/5596149') problems.push('The PDF reader self-test failed (bid number not read). Run npm ci again.');
} catch (e) {
  problems.push(`The PDF reader could not start: ${e.message}. Run npm ci --omit=dev in the app folder.`);
}
if (problems.length) {
  console.error(`Not ready yet — fix these in ${file}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
const optional = [];
if (!vals.WHATSAPP_TOKEN) optional.push('WhatsApp reminders are off (email reminders still work).');
if (!vals.RAZORPAY_KEY_ID) optional.push('Online payment links are off (customers pay by bank transfer / UPI; you mark invoices paid in /admin).');
if (vals.AI_ATC_ENABLED !== '1') optional.push('AI reading of ATC is off (the rule-based reader is used).');
if (!vals.OPERATOR_GSTIN) optional.push('No OPERATOR_GSTIN: subscription invoices are issued without GST. Register for GST before your turnover crosses the threshold.');
console.log(`All required settings look right.${optional.length ? `\nOptional items:\n${optional.map((o) => `  - ${o}`).join('\n')}` : ''}`);

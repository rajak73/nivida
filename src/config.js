// All settings come from environment variables (see deploy/nivida.env.example).
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { offerProblems } from './content/offer.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const env = process.env;
const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));
const bool = (v, d = false) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
const list = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

const demo = bool(env.NIVIDA_DEMO);
const dataDir = env.NIVIDA_DATA_DIR || join(ROOT, 'data');

export const config = {
  root: ROOT,
  demo,
  port: int(env.PORT || env.NIVIDA_PORT, 3000),
  host: env.HOST || '127.0.0.1',
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  secureCookies: bool(env.SECURE_COOKIES, !!(env.PUBLIC_URL || '').startsWith('https://')),
  trustProxy: bool(env.TRUST_PROXY),
  dataDir,
  dbPath: env.NIVIDA_DB || join(dataDir, demo ? 'demo.db' : 'nivida.db'),
  filesDir: env.NIVIDA_FILES_DIR || join(dataDir, 'files'),
  sessionDays: int(env.SESSION_DAYS, 14),
  maxFormBytes: 256 * 1024,
  maxUploadBytes: int(env.MAX_UPLOAD_MB, 20) * 1024 * 1024,
  // A bid pack (main bid PDF + attached files + corrigenda) uploaded in one go: how many files, and how large
  // the whole upload may be. Each file is still held to MAX_UPLOAD_MB. Shown on the upload screen.
  pack: {
    maxFiles: int(env.PACK_MAX_FILES, 10),
    maxTotalBytes: int(env.PACK_MAX_TOTAL_MB, 60) * 1024 * 1024,
  },

  // Who runs this service (printed on our invoices, terms and privacy pages).
  operator: {
    name: env.OPERATOR_NAME || 'Nivida (demo operator)',
    legalName: env.OPERATOR_LEGAL_NAME || '',
    gstin: env.OPERATOR_GSTIN || '',
    address: env.OPERATOR_ADDRESS || '',
    stateCode: env.OPERATOR_STATE_CODE || '',
    email: env.OPERATOR_EMAIL || 'support@example.com',
    phone: env.OPERATOR_PHONE || '',
    grievanceOfficer: env.GRIEVANCE_OFFICER || '',
    grievanceEmail: env.GRIEVANCE_EMAIL || '',
    bankDetails: env.OPERATOR_BANK_DETAILS || '',
    upiId: env.OPERATOR_UPI_ID || '',
  },

  // Plans (paise). An "analysis" is a new bid document processed for a firm.
  plans: {
    trial: { label: 'Free trial', pricePaise: 0, clients: 10, analyses: 30, days: int(env.TRIAL_DAYS, 30) },
    starter: { label: 'Starter', pricePaise: int(env.PRICE_STARTER_PAISE, 299900), clients: 25, analyses: 100 },
    pro: { label: 'Pro', pricePaise: int(env.PRICE_PRO_PAISE, 599900), clients: 75, analyses: 250 },
  },
  overagePaise: int(env.OVERAGE_PAISE, 4900),
  gstRateBp: 1800,
  sacCode: env.OPERATOR_SAC || '998314', // IT design and development / software services; confirm with your CA

  // Messaging and payments (adapters fall back to a log in development).
  sms: { provider: env.SMS_PROVIDER || '', key: env.SMS_API_KEY || '', sender: env.SMS_SENDER || '', templateId: env.SMS_TEMPLATE_ID || '' },
  whatsapp: {
    token: env.WHATSAPP_TOKEN || '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
    lang: env.WHATSAPP_TEMPLATE_LANG || 'en',
  },
  email: { provider: env.EMAIL_PROVIDER || '', key: env.EMAIL_API_KEY || '', from: env.EMAIL_FROM || '', webhook: env.EMAIL_WEBHOOK_URL || '' },
  razorpay: { keyId: env.RAZORPAY_KEY_ID || '', keySecret: env.RAZORPAY_KEY_SECRET || '', webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || '' },

  // Optional AI reading of buyer-added terms (ATC). Only ATC text is sent, never seller documents.
  ai: {
    enabled: bool(env.AI_ATC_ENABLED, false),
    apiKey: env.ANTHROPIC_API_KEY || '',
    model: env.AI_MODEL || 'claude-haiku-5-5',
    maxClausesPerBid: int(env.AI_MAX_CLAUSES, 60),
    // One hung request must not stall the whole AI queue (it runs one document at a time).
    timeoutMs: int(env.AI_TIMEOUT_MS, 120_000),
    maxRetries: int(env.AI_MAX_RETRIES, 2),
  },

  // Offer v2 (the new landing page and first message). Off until every placeholder is filled by a person
  // and everything the page promises is built: see src/content/offer.js and GO-LIVE.md.
  offer: {
    v2: bool(env.OFFER_V2, false),
    founderName: env.OFFER_FOUNDER_NAME || '',
    city: env.OFFER_CITY || '',
    phone: env.OFFER_PHONE || '',
    termsLink: env.OFFER_TERMS_LINK || '',
    // Sentences, so each of the three versions (English, Hindi, Hindi in Roman letters) needs its own.
    gstLine: { en: env.OFFER_GST_LINE || '', hi: env.OFFER_GST_LINE_HI || '', 'hi-latn': env.OFFER_GST_LINE_HI_LATN || '' },
    accuracyLine: { en: env.OFFER_ACCURACY_LINE || '', hi: env.OFFER_ACCURACY_LINE_HI || '', 'hi-latn': env.OFFER_ACCURACY_LINE_HI_LATN || '' },
    aiTrainingLine: { en: env.OFFER_AI_TRAINING_LINE || '', hi: env.OFFER_AI_TRAINING_LINE_HI || '', 'hi-latn': env.OFFER_AI_TRAINING_LINE_HI_LATN || '' },
  },

  // Three parts of the product that are switched off unless a setting turns them on. Nothing is deleted:
  // the code and any data already stored stay, the pages are only not offered. With the client list off, a bid
  // needs only a free-text label such as "Client A" (src/services/checklist.js).
  features: {
    contracts: bool(env.FEATURE_CONTRACTS, false),
    invoices: bool(env.FEATURE_INVOICES, false),
    clientList: bool(env.FEATURE_CLIENT_LIST, false),
    // A client note carries only the consultant's firm name and phone. On: it also shows the older extra
    // lines (the firm's tag line, email, legal name and GSTIN).
    noteFirmDetails: bool(env.FEATURE_NOTE_FIRM_DETAILS, false),
  },

  // "What we read and did not read". A page with fewer characters of text than this is reported as a scan or
  // image that was not read. A scanned page often carries a short signature stamp as its only text.
  coverage: {
    minPageChars: int(env.COVERAGE_MIN_PAGE_CHARS, 100),
  },

  // Client note. Languages whose wording a native reader on the team has checked. For any other language the
  // note screen tells the consultant that an AI model wrote the wording and nobody has checked it yet.
  note: {
    checkedLangs: list(env.NOTE_LANGS_CHECKED || 'en'),
  },

  // Post-award: default buyer payment window after CRAC when the bid does not state one (verify against current GeM GTC).
  defaultPaymentDays: int(env.DEFAULT_PAYMENT_DAYS, 10),
};

/**
 * Is a switched part on? Contracts and invoices are kept per client, so they also need the client list.
 * Read at request time, so a changed setting needs only a restart and tests can flip it.
 */
const NEEDS_CLIENT_LIST = ['contracts', 'invoices'];
export function featureOn(name, c = config) {
  return !!c.features[name] && (!NEEDS_CLIENT_LIST.includes(name) || !!c.features.clientList);
}

/** Problems that must be fixed before a real launch. The server refuses to start with any of them. */
export function productionConfigProblems(c = config) {
  const p = [];
  if (!c.publicUrl.startsWith('https://')) p.push('PUBLIC_URL must be your https:// address');
  if (!c.operator.legalName) p.push('OPERATOR_LEGAL_NAME (your company or proprietor name) is not set');
  if (!c.operator.address) p.push('OPERATOR_ADDRESS is not set');
  if (!c.operator.email || c.operator.email.endsWith('@example.com')) p.push('OPERATOR_EMAIL is not set');
  if (!c.operator.grievanceOfficer || !c.operator.grievanceEmail) p.push('GRIEVANCE_OFFICER and GRIEVANCE_EMAIL are required (IT Rules / DPDP)');
  if (c.operator.gstin && !/^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/.test(c.operator.gstin)) p.push('OPERATOR_GSTIN does not look like a GSTIN');
  if (c.operator.gstin && !c.operator.stateCode) p.push('OPERATOR_STATE_CODE is required with OPERATOR_GSTIN');
  if (!['msg91', '2factor'].includes(c.sms.provider) || !c.sms.key) p.push('SMS_PROVIDER (msg91 or 2factor) and SMS_API_KEY are required for seller consent OTPs');
  if (!c.email.provider) p.push('EMAIL_PROVIDER (resend or webhook) is required for password resets and reminders');
  if (c.ai.enabled && !c.ai.apiKey) p.push('AI_ATC_ENABLED is on but ANTHROPIC_API_KEY is missing');
  for (const k of ['contracts', 'invoices']) if (c.features?.[k] && !c.features.clientList) p.push(`FEATURE_${k.toUpperCase()} is on but FEATURE_CLIENT_LIST is off: ${k} are kept per client, so switch the client list on too or switch ${k} off`);
  // The new offer page must not go out with a placeholder in it, or promising what is not built.
  if (c.offer?.v2) p.push(...offerProblems(c));
  return p;
}

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Money is integer paise. Times are ISO-8601 UTC strings. Dates (no time) are "YYYY-MM-DD" (IST calendar).
const SCHEMA_V1 = `
CREATE TABLE firms (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  legal_name TEXT,
  gstin TEXT,
  state_code TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  upi_vpa TEXT,                 -- the firm's own UPI ID for billing its clients (money never touches us)
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  invoice_seq INTEGER NOT NULL DEFAULT 0,
  sac_code TEXT NOT NULL DEFAULT '998311',
  fee_gst_rate_bp INTEGER NOT NULL DEFAULT 1800,
  brand_note TEXT,              -- line printed on client reports
  plan TEXT NOT NULL DEFAULT 'trial',
  plan_status TEXT NOT NULL DEFAULT 'active',  -- active | past_due | suspended | cancelled
  trial_ends_at TEXT,
  period_start TEXT,
  period_end TEXT,
  referral_code TEXT UNIQUE,
  referred_by INTEGER REFERENCES firms(id),
  referral_credit_months INTEGER NOT NULL DEFAULT 0,
  conflict_ack_at TEXT,         -- firm acknowledged the same-bid conflict notice
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER REFERENCES firms(id),  -- NULL for platform admins
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','staff','admin')),
  lang TEXT NOT NULL DEFAULT 'en',
  wa_opt_in INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  flash TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',
  invited_by INTEGER REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE clients (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  gstin TEXT,
  pan_masked TEXT,              -- only the last 4 characters are kept
  udyam_no TEXT,
  mse_class TEXT NOT NULL DEFAULT 'none' CHECK (mse_class IN ('micro','small','medium','none')),
  biz_type TEXT NOT NULL DEFAULT 'service' CHECK (biz_type IN ('manufacturer','service','trader','oem_reseller')),
  is_oem INTEGER NOT NULL DEFAULT 0,
  dpiit_no TEXT,
  state_code TEXT,
  office_states TEXT NOT NULL DEFAULT '',   -- comma list of state codes with an office or service centre
  categories TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  contact_email TEXT,
  lang TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en','hi','gu')),
  incorporated_on TEXT,
  notes TEXT,
  manage_token_hash TEXT,       -- the seller's own link to view or withdraw consent
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX clients_firm ON clients(firm_id);

CREATE TABLE client_turnover (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  fy TEXT NOT NULL,             -- "2025-26"
  amount_paise INTEGER NOT NULL,
  PRIMARY KEY (client_id, fy)
);

CREATE TABLE client_experience (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  buyer TEXT NOT NULL,
  govt INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  value_paise INTEGER,
  start_date TEXT,
  end_date TEXT,
  document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

-- Seller consent, given by OTP on the seller's own phone (DPDP).
CREATE TABLE consents (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('vault','whatsapp','price_memory')),
  granted INTEGER NOT NULL,
  phone TEXT NOT NULL,
  notice_version TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  withdrawn_at TEXT
);
CREATE INDEX consents_client ON consents(client_id, purpose);

CREATE TABLE consent_requests (
  token_hash TEXT PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  otp_hash TEXT,
  otp_sent_at TEXT,
  otp_attempts INTEGER NOT NULL DEFAULT 0,
  sends INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  expires_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER REFERENCES firms(id),  -- NULL for public bid documents shared by all firms
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  storage_name TEXT NOT NULL,
  original_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX files_sha ON files(sha256);

CREATE TABLE documents (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  title TEXT,
  file_id INTEGER REFERENCES files(id),
  ref_no TEXT,
  issued_on TEXT,
  expires_on TEXT,
  meta TEXT NOT NULL DEFAULT '{}',   -- e.g. {"oem":"HP","products":"laptops"}
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX documents_client ON documents(client_id, doc_type);

-- Public bid documents, parsed once and shared (cache by SHA-256).
CREATE TABLE bid_docs (
  id INTEGER PRIMARY KEY,
  sha256 TEXT NOT NULL UNIQUE,
  file_id INTEGER REFERENCES files(id),
  kind TEXT NOT NULL DEFAULT 'bid',  -- bid | attachment
  bid_number TEXT,
  pages INTEGER,
  parser TEXT NOT NULL,
  parsed TEXT NOT NULL,              -- JSON from parseGemBid (or generic for attachments)
  requirements TEXT NOT NULL,        -- JSON from buildRequirements
  ai_status TEXT NOT NULL DEFAULT 'none',  -- none | running | done | failed | skipped
  ai_result TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX bid_docs_number ON bid_docs(bid_number);

CREATE TABLE bids (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  bid_number TEXT,
  title TEXT,
  buyer TEXT,
  bid_end_at TEXT,
  bid_open_at TEXT,
  published_at TEXT,
  emd_paise INTEGER,
  status TEXT NOT NULL DEFAULT 'open',  -- open | closed | archived
  current_version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX bids_firm ON bids(firm_id, bid_end_at);

CREATE TABLE bid_versions (
  id INTEGER PRIMARY KEY,
  bid_id INTEGER NOT NULL REFERENCES bids(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  bid_doc_id INTEGER NOT NULL REFERENCES bid_docs(id),
  note TEXT,
  changes TEXT,                 -- JSON diff against the previous version
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (bid_id, version_no)
);

CREATE TABLE bid_attachments (
  id INTEGER PRIMARY KEY,
  bid_id INTEGER NOT NULL REFERENCES bids(id) ON DELETE CASCADE,
  bid_doc_id INTEGER NOT NULL REFERENCES bid_docs(id),
  label TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE bid_clients (
  id INTEGER PRIMARY KEY,
  bid_id INTEGER NOT NULL REFERENCES bids(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'considering',
    -- considering | preparing | submitted | tech_rejected | tech_qualified | won | lost | withdrawn | not_bidding
  verdict TEXT,                 -- go | no_go | check
  check_result TEXT,            -- JSON
  checked_version INTEGER,
  checked_at TEXT,
  rejected_at TEXT,
  result_rank INTEGER,
  l1_price_paise INTEGER,
  own_price_paise INTEGER,
  result_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (bid_id, client_id)
);

CREATE TABLE check_overrides (
  id INTEGER PRIMARY KEY,
  bid_client_id INTEGER NOT NULL REFERENCES bid_clients(id) ON DELETE CASCADE,
  req_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('met','missing','na')),
  document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (bid_client_id, req_key)
);

CREATE TABLE conflict_acks (
  id INTEGER PRIMARY KEY,
  bid_id INTEGER NOT NULL REFERENCES bids(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  clients TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE deadlines (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  bid_id INTEGER REFERENCES bids(id) ON DELETE CASCADE,
  bid_client_id INTEGER REFERENCES bid_clients(id) ON DELETE CASCADE,
  award_id INTEGER REFERENCES awards(id) ON DELETE CASCADE,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  due_at TEXT NOT NULL,
  auto INTEGER NOT NULL DEFAULT 1,
  done_at TEXT,
  reminded TEXT NOT NULL DEFAULT '',  -- comma list of reminder stages sent: 7d,3d,1d,6h,due
  created_at TEXT NOT NULL
);
CREATE INDEX deadlines_due ON deadlines(firm_id, due_at);

CREATE TABLE awards (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  bid_client_id INTEGER REFERENCES bid_clients(id) ON DELETE SET NULL,
  contract_no TEXT NOT NULL,
  contract_date TEXT,
  buyer TEXT,
  buyer_contact TEXT,
  value_paise INTEGER,
  delivery_due TEXT,
  delivered_on TEXT,
  crac_date TEXT,
  invoice_no TEXT,
  invoice_date TEXT,
  invoice_paise INTEGER,
  payment_days INTEGER,
  payment_due TEXT,
  paid_on TEXT,
  paid_paise INTEGER,
  epbg_due TEXT,
  status TEXT NOT NULL DEFAULT 'awarded',  -- awarded | delivered | crac | invoiced | paid | closed
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The firm's own invoices to its clients (consulting fees).
CREATE TABLE firm_invoices (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  number TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  lines TEXT NOT NULL,          -- JSON [{description, amount_paise, bid_id?}]
  taxable_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',  -- unpaid | paid | void
  paid_on TEXT,
  paid_ref TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (firm_id, number)
);

-- Our subscription billing to firms.
CREATE TABLE usage (
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  period TEXT NOT NULL,         -- "YYYY-MM" (IST)
  analyses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (firm_id, period)
);

CREATE TABLE usage_events (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  bid_doc_id INTEGER NOT NULL REFERENCES bid_docs(id),
  period TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (firm_id, bid_doc_id)
);

CREATE TABLE platform_invoices (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  number TEXT NOT NULL UNIQUE,
  invoice_date TEXT NOT NULL,
  period TEXT,
  description TEXT NOT NULL,
  taxable_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',  -- unpaid | paid | void
  pay_link TEXT,
  pay_link_id TEXT,
  paid_on TEXT,
  paid_ref TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('sms','whatsapp','email')),
  recipient TEXT NOT NULL,
  template TEXT NOT NULL,
  payload TEXT NOT NULL,
  firm_id INTEGER,
  status TEXT NOT NULL DEFAULT 'queued',  -- queued | sent | failed | skipped
  attempts INTEGER NOT NULL DEFAULT 0,
  send_after TEXT NOT NULL,
  sent_at TEXT,
  error TEXT,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX outbox_queue ON outbox(status, send_after);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER NOT NULL REFERENCES firms(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE feedback (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER REFERENCES firms(id),
  user_id INTEGER REFERENCES users(id),
  bid_doc_id INTEGER REFERENCES bid_docs(id),
  req_key TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('missed','wrong','other')),
  note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  firm_id INTEGER,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  meta TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX audit_firm ON audit(firm_id, created_at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

// v2 — subscription billing (src/services/billing.js), Razorpay webhooks and the admin console.
const BILLING_V2 = `
ALTER TABLE firms ADD COLUMN pending_plan TEXT;          -- plan chosen; starts when its first/upgrade invoice is paid
ALTER TABLE firms ADD COLUMN next_plan TEXT;             -- scheduled downgrade, applied at the next renewal
ALTER TABLE firms ADD COLUMN referral_rewarded_at TEXT;  -- referral months given (once) when this firm first paid
ALTER TABLE firms ADD COLUMN admin_suspended_at TEXT;    -- paused by an admin (not by unpaid invoices)
ALTER TABLE firms ADD COLUMN dunning_grace_until TEXT;   -- admin reactivation: no automatic pause until then
ALTER TABLE firms ADD COLUMN lapsed_at TEXT;             -- a renewal fee was skipped while paused; billed pro rata on resume

ALTER TABLE platform_invoices ADD COLUMN kind TEXT NOT NULL DEFAULT 'renewal';  -- first | upgrade | renewal | resume
ALTER TABLE platform_invoices ADD COLUMN plan TEXT;
ALTER TABLE platform_invoices ADD COLUMN period_start TEXT;
ALTER TABLE platform_invoices ADD COLUMN period_end TEXT;
ALTER TABLE platform_invoices ADD COLUMN lines TEXT NOT NULL DEFAULT '[]';     -- JSON [{description, sac, qty, unit_paise, amount_paise}]
ALTER TABLE platform_invoices ADD COLUMN bill_to TEXT NOT NULL DEFAULT '{}';   -- snapshot of the firm at issue
ALTER TABLE platform_invoices ADD COLUMN supplier TEXT NOT NULL DEFAULT '{}';  -- snapshot of the operator at issue
ALTER TABLE platform_invoices ADD COLUMN gst_rate_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE platform_invoices ADD COLUMN paid_via TEXT;                        -- razorpay | bank | upi | other | credit
ALTER TABLE platform_invoices ADD COLUMN voided_at TEXT;
ALTER TABLE platform_invoices ADD COLUMN void_reason TEXT;
CREATE INDEX platform_invoices_firm ON platform_invoices(firm_id, status);
CREATE UNIQUE INDEX platform_invoices_cycle ON platform_invoices(firm_id, period) WHERE kind = 'renewal' AND status != 'void';
CREATE UNIQUE INDEX platform_invoices_link ON platform_invoices(pay_link_id) WHERE pay_link_id IS NOT NULL;

ALTER TABLE feedback ADD COLUMN resolved_at TEXT;
ALTER TABLE feedback ADD COLUMN resolved_by INTEGER REFERENCES users(id);

CREATE TABLE webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event TEXT,
  received_at TEXT NOT NULL,
  PRIMARY KEY (provider, event_id)
);
`;

// Review round 1: erased clients cannot be restored or reused; overrides remember what they were set against.
const REVIEW_V3 = `
ALTER TABLE clients ADD COLUMN erased_at TEXT;
ALTER TABLE check_overrides ADD COLUMN req_hash TEXT;
`;

// Trial offer v2: a bid can carry a free-text label instead of a client record, and one checklist of marks
// (Go / Check / No-go) per bid. Used when the client list is switched off (FEATURE_CLIENT_LIST).
const LABELS_V4 = `
ALTER TABLE bids ADD COLUMN client_label TEXT;   -- free text such as "Client A"; never a client record
CREATE TABLE bid_marks (
  bid_id INTEGER NOT NULL REFERENCES bids(id) ON DELETE CASCADE,
  req_key TEXT NOT NULL,
  mark TEXT NOT NULL CHECK (mark IN ('go','check','no_go')),
  note TEXT,
  req_hash TEXT,                -- what the line asked when it was marked; a changed line goes back to Check
  user_id INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (bid_id, req_key)
);
`;

// "What we read and did not read": per-page text counts and the other files a bid PDF names (bid_docs.coverage),
// and, per bid, the name each file was uploaded under and what kind of buyer file it is.
const COVERAGE_V5 = `
ALTER TABLE bid_docs ADD COLUMN coverage TEXT;          -- JSON from docCoverage(); NULL = read before this check existed
ALTER TABLE bid_versions ADD COLUMN file_name TEXT;     -- the name this firm uploaded the file under
ALTER TABLE bid_attachments ADD COLUMN file_name TEXT;
ALTER TABLE bid_attachments ADD COLUMN kind TEXT;       -- atc | specification | scope | boq | corrigendum | other
`;

const MIGRATIONS = [SCHEMA_V1, BILLING_V2, REVIEW_V3, LABELS_V4, COVERAGE_V5];

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function migrate(db) {
  const v = db.prepare('PRAGMA user_version').get().user_version;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** Run fn inside a transaction (synchronous fn only). Nested calls join the outer transaction. */
export function tx(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

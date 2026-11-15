// Demo data for `npm run demo` (NIVIDA_DEMO=1 only; refuses to touch a real database).
import { readFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';
import { signupFirm, loadActor } from '../src/services/accounts.js';
import { createClient, setTurnover, addExperience } from '../src/services/clients.js';
import { addDocument } from '../src/services/vault.js';
import { uploadBid, checkAllClients, setStage, recordResult } from '../src/services/bids.js';
import { syncExpiryDeadlines } from '../src/services/deadlines.js';
import { makeGstin } from '../src/lib/gstin.js';
import { NOTICE_VERSION } from '../src/services/consent.js';
import { nowIso, addDays, clock, istDateInput } from '../src/lib/dates.js';

export const DEMO_EMAIL = 'demo@nivida.test';
export const DEMO_PASSWORD = 'nivida-demo-2026';

if (!config.demo) {
  console.error('Refusing to seed: set NIVIDA_DEMO=1 (the demo uses its own database file).');
  process.exit(1);
}
if (!/demo\.db$/.test(config.dbPath)) {
  console.error(`Refusing to seed ${config.dbPath}: the demo database must be named demo.db.`);
  process.exit(1);
}
for (const f of [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`]) if (existsSync(f)) unlinkSync(f);
const db = openDb(config.dbPath);

const { userId } = signupFirm(db, { firmName: 'Mehta Tender Services', name: 'Kiran Mehta', email: DEMO_EMAIL, phone: '9876501234', password: DEMO_PASSWORD });
db.prepare("UPDATE firms SET legal_name = 'Mehta Tender Services LLP', gstin = ?, state_code = '24', address = 'Office 12, Race Course Road, Rajkot, Gujarat 360001', upi_vpa = 'mehtatenders@okhdfcbank', brand_note = 'GeM registration, bidding and compliance — Rajkot' WHERE id = 1").run(makeGstin('24', 'AAQFM1234K'));
const actor = loadActor(db, userId);

const consent = (clientId, purposes) => {
  for (const p of ['vault', 'whatsapp', 'price_memory'])
    db.prepare('INSERT INTO consents (client_id, purpose, granted, phone, notice_version, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(clientId, p, purposes.includes(p) ? 1 : 0, '9800000000', NOTICE_VERSION, nowIso());
};
const fy = (n) => {
  const y = new Date().getUTCMonth() >= 3 ? new Date().getUTCFullYear() - 1 : new Date().getUTCFullYear() - 2;
  return `${y - n}-${String((y - n + 1) % 100).padStart(2, '0')}`;
};
const inDays = (n) => istDateInput(addDays(clock.now(), n));

const clients = [
  {
    f: { legal_name: 'Shree Ganesh Furniture Works', gstin: makeGstin('24', 'ABCPG1234F'), udyam_no: 'UDYAM-GJ-01-0012345', mse_class: 'small', biz_type: 'manufacturer', contact_name: 'Ganesh Patel', contact_phone: '9825011111', lang: 'gu', incorporated_on: '2012-06-01', categories: 'office and school furniture' },
    docs: [
      ['udyam_certificate', 'Udyam registration', null],
      ['gst_certificate', 'GST registration', null],
      ['pan_card', 'PAN card copy', null],
      ['iso_9001', 'ISO 9001:2015 (TÜV)', inDays(20)],
      ['bis_license', 'BIS licence IS 4249', inDays(400)],
      ['ca_turnover_certificate', 'CA turnover certificate (3 years)', null],
      ['experience_certificate', 'Completion certificate — KV Rajkot', null],
      ['bank_details', 'Cancelled cheque', null],
      ['office_proof', 'Rajkot factory — rent deed and GST', null],
      ['support_number', 'Toll-free service number declaration', null],
      ['escalation_matrix', 'Escalation matrix', null],
      ['non_blacklisting', 'Non-blacklisting undertaking', null],
      ['test_report', 'NABL test report — chairs and tables', inDays(240)],
    ],
    turnover: [8_20_00_000, 7_10_00_000, 6_40_00_000],
    consent: ['vault', 'whatsapp', 'price_memory'],
  },
  {
    f: { legal_name: 'Om Sai Traders', gstin: makeGstin('24', 'AXXPS4321Q'), udyam_no: 'UDYAM-GJ-01-0099887', mse_class: 'micro', biz_type: 'trader', contact_name: 'Sai Joshi', contact_phone: '9825022222', lang: 'hi', categories: 'IT peripherals, stationery' },
    docs: [
      ['udyam_certificate', 'Udyam registration', null],
      ['gst_certificate', 'GST registration', null],
      ['oem_authorization', 'HP authorised reseller letter', inDays(-10)],
    ],
    turnover: [95_00_000, 80_00_000, 70_00_000],
    consent: ['vault'],
  },
  {
    f: { legal_name: 'Kavach Defence Systems Pvt Ltd', gstin: makeGstin('27', 'AAJCK5678L'), mse_class: 'none', biz_type: 'manufacturer', dpiit_no: 'DIPP45678', contact_name: 'Anil Rao', contact_phone: '9825033333', lang: 'en', incorporated_on: '2023-08-10', categories: 'defence electronics' },
    docs: [
      ['dpiit_certificate', 'DPIIT recognition', inDays(900)],
      ['gst_certificate', 'GST registration', null],
      ['iso_9001', 'ISO 9001:2015', inDays(300)],
      ['test_report', 'NABL type test report', inDays(200)],
    ],
    turnover: [2_40_00_000, 1_10_00_000],
    consent: ['vault', 'price_memory'],
  },
  {
    f: { legal_name: 'Saurashtra Facility Services', gstin: makeGstin('24', 'ACCFS9876R'), udyam_no: 'UDYAM-GJ-01-0055555', mse_class: 'micro', biz_type: 'service', contact_name: 'Hetal Desai', contact_phone: '9825044444', lang: 'gu', categories: 'manpower, housekeeping, security' },
    docs: [
      ['udyam_certificate', 'Udyam registration', null],
      ['epf_registration', 'EPF registration + challans', null],
      ['esic_registration', 'ESIC registration + challans', null],
      ['labour_licence', 'Contract labour licence', inDays(35)],
    ],
    turnover: [1_60_00_000, 1_40_00_000, 1_20_00_000],
    consent: [],
  },
];

for (const c of clients) {
  const id = createClient(db, actor, c.f);
  if (c.consent.length) consent(id, c.consent);
  if (c.consent.includes('vault')) for (const [doc_type, title, expires_on] of c.docs) addDocument(db, actor, id, { doc_type, title, expires_on: expires_on || '' });
  setTurnover(db, actor, id, c.turnover.map((amt, i) => ({ fy: fy(i), amount: String(amt) })));
  addExperience(db, actor, id, { buyer: 'Government buyer (demo)', start_date: `${fy(2).slice(0, 4)}-05-01`, end_date: `${fy(0).slice(0, 4)}-12-31`, value: '2500000' });
}

const fixtures = ['gem-2026-goods-oem.pdf', 'gem-2026-furniture-multiitem.pdf', 'gem-2026-services-emd.pdf', 'gem-2024-consultancy.pdf'];
const dir = fileURLToPath(new URL('../test/fixtures/', import.meta.url));
for (const name of fixtures) {
  const out = await uploadBid(db, loadActor(db, userId), readFileSync(dir + name), name, 'http://localhost:3000');
  // Demo bids are old public bids: push their dates into the future so the demo looks alive.
  const shift = Math.max(0, Math.ceil((Date.now() - new Date(out.bid.bid_end_at || Date.now()).getTime()) / 86400000) + 6 + fixtures.indexOf(name) * 4);
  db.prepare("UPDATE bids SET bid_end_at = strftime('%Y-%m-%dT%H:%M:%fZ', bid_end_at, ?), bid_open_at = strftime('%Y-%m-%dT%H:%M:%fZ', bid_open_at, ?), published_at = strftime('%Y-%m-%dT%H:%M:%fZ', published_at, ?) WHERE id = ?").run(`+${shift} days`, `+${shift} days`, `+${shift} days`, out.bid.id);
  db.prepare("UPDATE deadlines SET due_at = strftime('%Y-%m-%dT%H:%M:%fZ', due_at, ?) WHERE bid_id = ?").run(`+${shift} days`, out.bid.id);
  checkAllClients(db, loadActor(db, userId), out.bid.id);
}
const bc = db.prepare("SELECT bc.id, bc.bid_id FROM bid_clients bc JOIN clients c ON c.id = bc.client_id WHERE c.legal_name = 'Kavach Defence Systems Pvt Ltd' LIMIT 1").get();
if (bc) {
  setStage(db, loadActor(db, userId), bc.bid_id, bc.id, 'submitted');
  recordResult(db, loadActor(db, userId), bc.bid_id, bc.id, { rank: 2, l1: '1842000', own: '1910500', note: 'Lost on price by 3.7%' });
}
syncExpiryDeadlines(db, 1);
db.close();
console.log(`Demo ready. Log in at http://localhost:${config.port}/login with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);

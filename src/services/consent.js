// Seller consent by OTP on the seller's own phone (DPDP Act 2023).
// The consultant firm is the data fiduciary for its clients' documents; Nivida processes them for the firm.
// Purposes are separate and optional except "vault", which is needed to keep documents at all.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { tx } from '../db.js';
import { randomToken } from '../lib/auth.js';
import { nowIso, addDays, clock } from '../lib/dates.js';
import { invalid, notFound } from './errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { normPhone } from './accounts.js';
import { getClient, manageTokenHash } from './clients.js';
import { deleteFile } from './files.js';

export const NOTICE_VERSION = '2026-11-v1';
export const PURPOSES = ['vault', 'whatsapp', 'price_memory'];
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

export const maskPhone = (p) => (p ? `******${String(p).slice(-4)}` : '');

/** Notice text in the seller's language. Kept short and plain; the full privacy policy is linked. */
export function notice(lang, { firm, client }) {
  const firmName = firm.name;
  const T = {
    en: {
      title: `Consent for ${firmName}`,
      intro: `${firmName} uses Nivida to prepare government tender bids for ${client.legal_name}. Before they can keep your business documents here, we need your consent.`,
      what: 'What will be stored: registration certificates (GST, Udyam, PAN copy), licences and quality certificates, turnover and experience documents, and bank documents you choose to share. Aadhaar numbers are masked. Portal passwords and OTPs are never stored.',
      who: `Who can see them: only ${firmName}'s team. Nivida staff do not open your documents except to fix a problem you report.`,
      rights: 'Your rights: you can see what you agreed to, withdraw consent at any time from the link we give you after this step, and ask for your data to be corrected or deleted. When you withdraw consent for documents, the files are deleted.',
      vault: `Keep my business documents so ${firmName} can check them against bids (required to use the document vault)`,
      whatsapp: 'Send me deadline and expiry reminders on WhatsApp (optional)',
      price_memory: `Let ${firmName} remember my quoted prices and results to improve future bids (optional)`,
      send: 'Send OTP',
      otpTo: 'We will send a 6-digit OTP to',
      confirm: 'Confirm consent',
      grievance: 'Questions or complaints',
    },
    hi: {
      title: `${firmName} के लिए सहमति`,
      intro: `${firmName} सरकारी टेंडर की बोली तैयार करने के लिए ${client.legal_name} की ओर से निविदा (Nivida) का उपयोग करती है। आपके व्यावसायिक दस्तावेज़ यहाँ रखने से पहले आपकी सहमति ज़रूरी है।`,
      what: 'क्या रखा जाएगा: पंजीकरण प्रमाणपत्र (GST, उद्यम, PAN की कॉपी), लाइसेंस और गुणवत्ता प्रमाणपत्र, टर्नओवर और अनुभव के दस्तावेज़, और वे बैंक दस्तावेज़ जो आप देना चाहें। आधार नंबर छिपा दिए जाते हैं। पोर्टल पासवर्ड और OTP कभी नहीं रखे जाते।',
      who: `कौन देख सकता है: केवल ${firmName} की टीम। निविदा के कर्मचारी आपकी शिकायत ठीक करने के अलावा आपके दस्तावेज़ नहीं खोलते।`,
      rights: 'आपके अधिकार: आप कभी भी देख सकते हैं कि आपने किस बात की सहमति दी, अगले चरण के बाद मिलने वाले लिंक से सहमति वापस ले सकते हैं, और अपने डेटा को सुधारने या हटाने के लिए कह सकते हैं। दस्तावेज़ों की सहमति वापस लेने पर फ़ाइलें हटा दी जाती हैं।',
      vault: `मेरे व्यावसायिक दस्तावेज़ रखें ताकि ${firmName} उन्हें बोलियों से मिला सके (दस्तावेज़ वॉल्ट के लिए ज़रूरी)`,
      whatsapp: 'मुझे समय-सीमा और समाप्ति की याद WhatsApp पर भेजें (वैकल्पिक)',
      price_memory: `${firmName} मेरी बोली की कीमतें और नतीजे याद रखे ताकि अगली बोली बेहतर हो (वैकल्पिक)`,
      send: 'OTP भेजें',
      otpTo: 'हम 6 अंकों का OTP भेजेंगे',
      confirm: 'सहमति दें',
      grievance: 'प्रश्न या शिकायत',
    },
    gu: {
      title: `${firmName} માટે સંમતિ`,
      intro: `${firmName} સરકારી ટેન્ડરની બિડ તૈયાર કરવા માટે ${client.legal_name} વતી નિવિદા (Nivida) વાપરે છે. તમારા વ્યવસાયના દસ્તાવેજો અહીં રાખતા પહેલાં તમારી સંમતિ જરૂરી છે.`,
      what: 'શું રાખવામાં આવશે: નોંધણી પ્રમાણપત્રો (GST, ઉદ્યમ, PAN ની નકલ), લાઇસન્સ અને ગુણવત્તા પ્રમાણપત્રો, ટર્નઓવર અને અનુભવના દસ્તાવેજો, અને તમે આપવા માંગો તે બેંક દસ્તાવેજો. આધાર નંબર છુપાવવામાં આવે છે. પોર્ટલ પાસવર્ડ અને OTP ક્યારેય રાખવામાં આવતા નથી.',
      who: `કોણ જોઈ શકે: માત્ર ${firmName} ની ટીમ. નિવિદાના કર્મચારીઓ તમારી ફરિયાદ ઉકેલવા સિવાય તમારા દસ્તાવેજો ખોલતા નથી.`,
      rights: 'તમારા અધિકારો: તમે ગમે ત્યારે જોઈ શકો કે તમે શેની સંમતિ આપી, આ પગલા પછી મળતી લિંકથી સંમતિ પાછી ખેંચી શકો, અને તમારો ડેટા સુધારવા કે કાઢી નાખવા કહી શકો. દસ્તાવેજોની સંમતિ પાછી ખેંચતાં ફાઇલો કાઢી નાખવામાં આવે છે.',
      vault: `મારા વ્યવસાયના દસ્તાવેજો રાખો જેથી ${firmName} તેને બિડ સાથે ચકાસી શકે (દસ્તાવેજ વૉલ્ટ માટે જરૂરી)`,
      whatsapp: 'મને સમયમર્યાદા અને સમાપ્તિની યાદ WhatsApp પર મોકલો (વૈકલ્પિક)',
      price_memory: `${firmName} મારી બિડની કિંમતો અને પરિણામો યાદ રાખે જેથી આગળની બિડ સારી બને (વૈકલ્પિક)`,
      send: 'OTP મોકલો',
      otpTo: 'અમે 6 અંકનો OTP મોકલીશું',
      confirm: 'સંમતિ આપો',
      grievance: 'પ્રશ્નો અથવા ફરિયાદ',
    },
  };
  return T[lang] || T.en;
}

/** Firm user starts a consent request; returns the link to share with the seller (from the firm's own phone). */
export function startConsent(db, actor, clientId, phone, origin) {
  const client = getClient(db, actor, clientId);
  const ph = normPhone(phone || client.contact_phone);
  if (!ph) throw invalid("Enter the seller's 10-digit mobile number. The OTP goes to this number.");
  // Consent must come from the seller, not from the consultant's own team.
  if (db.prepare('SELECT 1 FROM users WHERE firm_id = ? AND phone = ?').get(client.firm_id, ph) || db.prepare('SELECT 1 FROM firms WHERE id = ? AND phone = ?').get(client.firm_id, ph))
    throw invalid('This is a mobile number of your own team. The OTP must go to the seller, who gives the consent.');
  const token = randomToken(24);
  db.prepare('INSERT INTO consent_requests (token_hash, client_id, phone, created_by, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    sha(token),
    client.id,
    ph,
    actor.user.id,
    addDays(clock.now(), 7).toISOString(),
  );
  if (!client.contact_phone) db.prepare('UPDATE clients SET contact_phone = ? WHERE id = ?').run(ph, client.id);
  audit(db, actor, 'consent.request', 'client', client.id, { phone: maskPhone(ph) });
  return `${origin}/consent/${token}`;
}

export function consentRequest(db, token) {
  const r = db.prepare('SELECT * FROM consent_requests WHERE token_hash = ?').get(sha(token));
  if (!r || r.completed_at || r.expires_at < nowIso()) return null;
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(r.client_id);
  const firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(client.firm_id);
  return { req: r, client, firm };
}

export function sendConsentOtp(db, token) {
  const ctx = consentRequest(db, token);
  if (!ctx) throw invalid('This consent link has expired. Ask your consultant for a new one.');
  const { req, firm } = ctx;
  if (req.sends >= 4) throw invalid('Too many OTPs for this link. Ask your consultant for a new link.');
  if (req.otp_sent_at && clock.now().getTime() - new Date(req.otp_sent_at).getTime() < 45_000) throw invalid('Please wait a minute before asking for another OTP.');
  const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('UPDATE consent_requests SET otp_hash = ?, otp_sent_at = ?, otp_attempts = 0, sends = sends + 1 WHERE token_hash = ?').run(sha(`${req.token_hash}:${otp}`), nowIso(), req.token_hash);
  enqueue(db, { channel: 'sms', recipient: req.phone, template: 'consent_otp', payload: { otp, firm: firm.name }, firmId: firm.id });
  return config.demo ? otp : null; // demo mode shows the OTP on screen (no SMS provider)
}

/** Verify the OTP and record each purpose. Returns { manageToken, clientId }. */
export function confirmConsent(db, token, otp, choices, { ip, userAgent } = {}) {
  const ctx = consentRequest(db, token);
  if (!ctx) throw invalid('This consent link has expired. Ask your consultant for a new one.');
  const { req, client } = ctx;
  if (!req.otp_hash) throw invalid('Ask for an OTP first.');
  if (clock.now().getTime() - new Date(req.otp_sent_at).getTime() > 10 * 60_000) throw invalid('This OTP has expired. Ask for a new one.');
  if (req.otp_attempts >= 5) throw invalid('Too many wrong OTPs. Ask for a new one.');
  const expected = Buffer.from(req.otp_hash, 'hex');
  const got = Buffer.from(sha(`${req.token_hash}:${String(otp || '').trim()}`), 'hex');
  if (!timingSafeEqual(expected, got)) {
    db.prepare('UPDATE consent_requests SET otp_attempts = otp_attempts + 1 WHERE token_hash = ?').run(req.token_hash);
    throw invalid('That OTP is not correct.');
  }
  const manage = randomToken(24);
  const before = consentState(db, client.id);
  tx(db, () => {
    const now = nowIso();
    // Re-confirming without a purpose that was given before is a withdrawal of it: same deletions.
    if (before.vault?.granted && !choices?.vault) eraseVaultFiles(db, client.id, now);
    if (before.price_memory?.granted && !choices?.price_memory) db.prepare('UPDATE bid_clients SET l1_price_paise = NULL, own_price_paise = NULL WHERE client_id = ?').run(client.id);
    for (const p of PURPOSES) {
      db.prepare('UPDATE consents SET withdrawn_at = ? WHERE client_id = ? AND purpose = ? AND withdrawn_at IS NULL').run(now, client.id, p);
      db.prepare('INSERT INTO consents (client_id, purpose, granted, phone, notice_version, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        client.id,
        p,
        choices?.[p] ? 1 : 0,
        req.phone,
        NOTICE_VERSION,
        ip || null,
        String(userAgent || '').slice(0, 200) || null,
        now,
      );
    }
    db.prepare('UPDATE consent_requests SET completed_at = ? WHERE token_hash = ?').run(now, req.token_hash);
    db.prepare('UPDATE clients SET manage_token_hash = ?, updated_at = ? WHERE id = ?').run(manageTokenHash(manage), now, client.id);
    audit(db, { firm: { id: client.firm_id } }, 'consent.given', 'client', client.id, { vault: !!choices?.vault, whatsapp: !!choices?.whatsapp, price_memory: !!choices?.price_memory }, ip);
    db.prepare('INSERT INTO notifications (firm_id, kind, title, link, created_at) VALUES (?, ?, ?, ?, ?)').run(
      client.firm_id,
      'consent',
      `${client.legal_name} confirmed consent`,
      `/clients/${client.id}`,
      now,
    );
  });
  return { manageToken: manage, clientId: client.id };
}

/** Delete every vault file of a client, soft-delete the documents and drop their expiry reminders. */
export function eraseVaultFiles(db, clientId, now = nowIso()) {
  const docs = db.prepare('SELECT id, file_id FROM documents WHERE client_id = ? AND deleted_at IS NULL').all(clientId);
  for (const d of docs) {
    db.prepare('DELETE FROM deadlines WHERE document_id = ?').run(d.id);
    if (d.file_id) deleteFile(db, d.file_id);
    db.prepare('UPDATE documents SET deleted_at = ?, file_id = NULL WHERE id = ?').run(now, d.id);
  }
}

/** Current consent per purpose: { vault: {granted, at}|null, ... } */
export function consentState(db, clientId) {
  const out = {};
  for (const p of PURPOSES) {
    const r = db.prepare('SELECT * FROM consents WHERE client_id = ? AND purpose = ? AND withdrawn_at IS NULL ORDER BY id DESC LIMIT 1').get(clientId, p);
    out[p] = r ? { granted: !!r.granted, at: r.created_at, phone: r.phone } : null;
  }
  return out;
}

export const hasConsent = (db, clientId, purpose) => {
  if (db.prepare('SELECT erased_at FROM clients WHERE id = ?').get(clientId)?.erased_at) return false;
  return !!consentState(db, clientId)[purpose]?.granted;
};
/** The phone that gave a consent (messages go only there, never to a number edited later). */
export const consentPhone = (db, clientId, purpose) => consentState(db, clientId)[purpose]?.granted ? consentState(db, clientId)[purpose].phone : null;

export function clientByManageToken(db, token) {
  const c = db.prepare('SELECT * FROM clients WHERE manage_token_hash = ?').get(manageTokenHash(token));
  if (!c) throw notFound('Consent page');
  return c;
}

/** Withdraw one purpose (from the seller's own link). Withdrawing "vault" deletes the stored files. */
export function withdrawConsent(db, client, purpose, ip = null) {
  if (!PURPOSES.includes(purpose)) throw invalid('Unknown purpose.');
  tx(db, () => {
    const now = nowIso();
    const r = db.prepare('UPDATE consents SET withdrawn_at = ? WHERE client_id = ? AND purpose = ? AND withdrawn_at IS NULL AND granted = 1').run(now, client.id, purpose);
    if (!r.changes) return;
    const phone = db.prepare('SELECT phone FROM consents WHERE client_id = ? ORDER BY id DESC LIMIT 1').get(client.id)?.phone || '';
    db.prepare('INSERT INTO consents (client_id, purpose, granted, phone, notice_version, ip, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)').run(client.id, purpose, phone, NOTICE_VERSION, ip, now);
    if (purpose === 'vault') eraseVaultFiles(db, client.id, now);
    if (purpose === 'price_memory') db.prepare('UPDATE bid_clients SET l1_price_paise = NULL, own_price_paise = NULL WHERE client_id = ?').run(client.id);
    audit(db, { firm: { id: client.firm_id } }, 'consent.withdrawn', 'client', client.id, { purpose }, ip);
    db.prepare('INSERT INTO notifications (firm_id, kind, title, link, created_at) VALUES (?, ?, ?, ?, ?)').run(
      client.firm_id,
      'consent',
      `${client.legal_name} withdrew consent: ${purpose.replace('_', ' ')}`,
      `/clients/${client.id}`,
      now,
    );
  });
}

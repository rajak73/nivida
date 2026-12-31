import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { tx } from '../db.js';
import { hashPassword, verifyPassword, randomToken } from '../lib/auth.js';
import { nowIso, addDays, clock } from '../lib/dates.js';
import { validateGstin, isStateCode } from '../lib/gstin.js';
import { AppError, invalid, forbidden, notFound } from './errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const PHONE_RE = /^[6-9]\d{9}$/;

export const normPhone = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return PHONE_RE.test(ten) ? ten : null;
};

export function validatePassword(pw) {
  const s = String(pw || '');
  if (s.length < 10) throw invalid('Use a password of at least 10 characters.');
  if (s.length > 200) throw invalid('That password is too long.');
  if (/^(.)\1+$/.test(s) || /^(?:0123456789|1234567890|password\d*|qwerty\w*)$/i.test(s)) throw invalid('That password is too easy to guess.');
  return s;
}

function newReferralCode(db) {
  for (;;) {
    const code = randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    if (code.length === 6 && !db.prepare('SELECT 1 FROM firms WHERE referral_code = ?').get(code)) return code;
  }
}

export function signupFirm(db, { firmName, name, email, phone, password, referralCode }, ip = null) {
  const fname = String(firmName || '').trim();
  const uname = String(name || '').trim();
  const mail = String(email || '').trim().toLowerCase();
  if (fname.length < 2 || fname.length > 120) throw invalid('Enter your firm name.');
  if (uname.length < 2 || uname.length > 80) throw invalid('Enter your name.');
  if (!EMAIL_RE.test(mail)) throw invalid('Enter a valid email address.');
  const ph = phone ? normPhone(phone) : null;
  if (phone && !ph) throw invalid('Enter a 10-digit Indian mobile number.');
  validatePassword(password);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(mail)) throw invalid('An account with this email already exists. Log in instead.');
  const referrer = referralCode ? db.prepare('SELECT id FROM firms WHERE referral_code = ?').get(String(referralCode).trim().toUpperCase()) : null;
  const now = clock.now();
  return tx(db, () => {
    const f = db
      .prepare(
        `INSERT INTO firms (name, email, phone, plan, plan_status, trial_ends_at, period_start, period_end, referral_code, referred_by, created_at)
         VALUES (?, ?, ?, 'trial', 'active', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        fname,
        mail,
        ph,
        addDays(now, config.plans.trial.days).toISOString(),
        now.toISOString(),
        addDays(now, config.plans.trial.days).toISOString(),
        newReferralCode(db),
        referrer?.id ?? null,
        now.toISOString(),
      );
    const firmId = Number(f.lastInsertRowid);
    const u = db
      .prepare("INSERT INTO users (firm_id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, 'owner', ?)")
      .run(firmId, uname, mail, ph, hashPassword(password), now.toISOString());
    const userId = Number(u.lastInsertRowid);
    audit(db, { firm: { id: firmId }, user: { id: userId } }, 'firm.signup', 'firm', firmId, { referred: !!referrer }, ip);
    return { firmId, userId };
  });
}

/** Returns the user row or null. Constant work for unknown emails (no account enumeration by timing). */
export function authenticate(db, email, password) {
  const u = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(String(email || '').trim().toLowerCase());
  const okPw = verifyPassword(password, u?.password_hash || 'scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
  if (!u || !okPw) return null;
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), u.id);
  return u;
}

export function loadActor(db, userId) {
  const user = db.prepare('SELECT id, firm_id, name, email, phone, role, lang, wa_opt_in, active FROM users WHERE id = ?').get(userId);
  if (!user || !user.active) return null;
  const firm = user.firm_id ? db.prepare('SELECT * FROM firms WHERE id = ?').get(user.firm_id) : null;
  return { user, firm };
}

export function requireOwner(actor) {
  if (actor?.user?.role !== 'owner') throw forbidden('Only the firm owner can do this.');
}

export function listUsers(db, actor) {
  return db.prepare('SELECT id, name, email, phone, role, active, last_login_at FROM users WHERE firm_id = ? ORDER BY role, name').all(actor.firm.id);
}

export function inviteStaff(db, actor, email, origin) {
  requireOwner(actor);
  const mail = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(mail)) throw invalid('Enter a valid email address.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(mail)) throw invalid('This person already has an account.');
  const n = db.prepare('SELECT COUNT(*) n FROM users WHERE firm_id = ? AND active = 1').get(actor.firm.id).n;
  const pending = db.prepare('SELECT COUNT(*) n FROM invites WHERE firm_id = ? AND used_at IS NULL AND expires_at > ?').get(actor.firm.id, nowIso()).n;
  if (n + pending >= 25) throw invalid('A firm can have up to 25 team members (including invites not yet accepted).');
  const today = db.prepare("SELECT COUNT(*) n FROM audit WHERE firm_id = ? AND action = 'user.invite' AND created_at > ?").get(actor.firm.id, new Date(clock.now().getTime() - 86400000).toISOString()).n;
  if (today >= 10) throw invalid('You can send up to 10 invites a day. Try again tomorrow.');
  if (db.prepare('SELECT 1 FROM invites WHERE firm_id = ? AND email = ? AND used_at IS NULL AND expires_at > ?').get(actor.firm.id, mail, nowIso())) throw invalid('This person already has an invite. It is valid for 7 days.');
  const token = randomToken();
  db.prepare('INSERT INTO invites (token_hash, firm_id, email, role, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    sha(token),
    actor.firm.id,
    mail,
    'staff',
    actor.user.id,
    addDays(clock.now(), 7).toISOString(),
  );
  const link = `${origin}/invite/${token}`;
  enqueue(db, { channel: 'email', recipient: mail, template: 'invite', payload: { firm: actor.firm.name, by: actor.user.name, link }, firmId: actor.firm.id });
  audit(db, actor, 'user.invite', 'invite', null, { email: mail });
  return link;
}

export function inviteByToken(db, token) {
  const inv = db.prepare('SELECT i.*, f.name AS firm_name FROM invites i JOIN firms f ON f.id = i.firm_id WHERE token_hash = ?').get(sha(token));
  if (!inv || inv.used_at || inv.expires_at < nowIso()) return null;
  return inv;
}

export function acceptInvite(db, token, { name, password, phone }) {
  const inv = inviteByToken(db, token);
  if (!inv) throw invalid('This invite link has expired. Ask your firm owner for a new one.');
  const uname = String(name || '').trim();
  if (uname.length < 2) throw invalid('Enter your name.');
  validatePassword(password);
  const ph = phone ? normPhone(phone) : null;
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(inv.email)) throw invalid('This email already has an account.');
    const r = db
      .prepare('INSERT INTO users (firm_id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(inv.firm_id, uname, inv.email, ph, hashPassword(password), inv.role, nowIso());
    db.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ?').run(nowIso(), inv.token_hash);
    audit(db, { firm: { id: inv.firm_id }, user: { id: Number(r.lastInsertRowid) } }, 'user.join', 'user', Number(r.lastInsertRowid));
    return Number(r.lastInsertRowid);
  });
}

export function setUserActive(db, actor, userId, active) {
  requireOwner(actor);
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND firm_id = ?').get(userId, actor.firm.id);
  if (!u) throw notFound('Team member');
  if (u.id === actor.user.id) throw invalid('You cannot deactivate yourself.');
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, u.id);
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  audit(db, actor, active ? 'user.activate' : 'user.deactivate', 'user', u.id);
}

/** Always behaves the same whether or not the email exists (no account enumeration). */
export function requestPasswordReset(db, email, origin) {
  const mail = String(email || '').trim().toLowerCase();
  const u = db.prepare('SELECT id, name FROM users WHERE email = ? AND active = 1').get(mail);
  if (!u) return;
  const recent = db.prepare("SELECT COUNT(*) n FROM password_resets WHERE user_id = ? AND expires_at > ?").get(u.id, addDays(clock.now(), 0).toISOString()).n;
  if (recent >= 3) return;
  const token = randomToken();
  db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), u.id, new Date(clock.now().getTime() + 3600_000).toISOString());
  enqueue(db, { channel: 'email', recipient: mail, template: 'password_reset', payload: { name: u.name, link: `${origin}/reset/${token}` } });
}

export function checkResetToken(db, token) {
  const r = db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(sha(token));
  return r && !r.used_at && r.expires_at > nowIso() ? r : null;
}

export function resetPassword(db, token, password) {
  const r = checkResetToken(db, token);
  if (!r) throw invalid('This reset link has expired. Ask for a new one.');
  validatePassword(password);
  tx(db, () => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), r.user_id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(nowIso(), r.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(r.user_id);
  });
  return r.user_id;
}

export function changePassword(db, actor, current, next, keepSessionHash = null) {
  const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(actor.user.id);
  if (!verifyPassword(current, u.password_hash)) throw invalid('Your current password is not correct.');
  validatePassword(next);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), actor.user.id);
  // Every other session (maybe a stolen one) ends; this browser stays logged in.
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?').run(actor.user.id, keepSessionHash);
  audit(db, actor, 'user.password');
}

export function updateMe(db, actor, { name, phone, lang, waOptIn }) {
  const uname = String(name || '').trim();
  if (uname.length < 2) throw invalid('Enter your name.');
  const ph = phone ? normPhone(phone) : null;
  if (phone && !ph) throw invalid('Enter a 10-digit Indian mobile number.');
  const l = ['en', 'hi'].includes(lang) ? lang : 'en';
  db.prepare('UPDATE users SET name = ?, phone = ?, lang = ?, wa_opt_in = ? WHERE id = ?').run(uname, ph, l, waOptIn && ph ? 1 : 0, actor.user.id);
}

export function updateFirmProfile(db, actor, f) {
  requireOwner(actor);
  // A field that the form did not send keeps its stored value: the settings form hides the fields of
  // switched-off parts (invoices, client reports), and hiding a field must never erase it.
  const cur = db.prepare('SELECT * FROM firms WHERE id = ?').get(actor.firm.id);
  const sent = (k) => f[k] !== undefined;
  const val = (k) => (sent(k) ? f[k] : cur[k]);
  const name = String(f.name || '').trim();
  if (name.length < 2) throw invalid('Enter the firm name.');
  let gstin = String(val('gstin') || '').trim().toUpperCase() || null;
  let stateCode = String(val('state_code') || '').trim() || null;
  if (gstin && (sent('gstin') || sent('state_code'))) {
    const v = validateGstin(gstin);
    if (!v.ok) throw invalid(v.error || 'That GSTIN is not valid.');
    gstin = v.gstin || gstin;
    stateCode = gstin.slice(0, 2);
  }
  if (stateCode && !isStateCode(stateCode)) throw invalid('Choose a state.');
  const upi = String(val('upi_vpa') || '').trim();
  if (upi && !/^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/i.test(upi)) throw invalid('That UPI ID does not look right (example: name@okhdfcbank).');
  const prefix = String(val('invoice_prefix') || 'INV').trim().toUpperCase();
  if (!/^[A-Z0-9-]{1,8}$/.test(prefix)) throw invalid('Invoice prefix: up to 8 letters, numbers or dashes.');
  const rate = Number(val('fee_gst_rate_bp') ?? 1800);
  if (![0, 500, 1200, 1800].includes(rate)) throw invalid('Choose a GST rate.');
  const sac = String(val('sac_code') || '998311').replace(/\D/g, '').slice(0, 8) || '998311';
  db.prepare(
    `UPDATE firms SET name = ?, legal_name = ?, gstin = ?, state_code = ?, address = ?, phone = ?, email = ?, upi_vpa = ?,
       invoice_prefix = ?, fee_gst_rate_bp = ?, sac_code = ?, brand_note = ? WHERE id = ?`,
  ).run(
    name,
    String(val('legal_name') || '').trim() || null,
    gstin,
    stateCode,
    String(val('address') || '').trim().slice(0, 400) || null,
    sent('phone') ? (f.phone ? normPhone(f.phone) : null) : cur.phone,
    String(val('email') || '').trim().toLowerCase() || null,
    upi || null,
    prefix,
    rate,
    sac,
    String(val('brand_note') || '').trim().slice(0, 200) || null,
    actor.firm.id,
  );
  audit(db, actor, 'firm.update', 'firm', actor.firm.id);
}

export function createAdmin(db, email, password, name = 'Admin') {
  const mail = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(mail)) throw new AppError('Enter a valid email.');
  validatePassword(password);
  const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(mail);
  if (existing) {
    if (existing.role !== 'admin') throw new AppError('That email belongs to a firm user.');
    db.prepare('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?').run(hashPassword(password), existing.id);
    return existing.id;
  }
  return Number(db.prepare("INSERT INTO users (firm_id, name, email, password_hash, role, created_at) VALUES (NULL, ?, ?, ?, 'admin', ?)").run(name, mail, hashPassword(password), nowIso()).lastInsertRowid);
}

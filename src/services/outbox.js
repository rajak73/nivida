// Outgoing messages (SMS OTP, WhatsApp templates, email) go through a queue with retries.
// In development every channel uses the log adapter, so nothing leaves the machine.
import { config } from '../config.js';
import { nowIso, clock } from '../lib/dates.js';

export function enqueue(db, { channel, recipient, template, payload = {}, firmId = null, dedupeKey = null, sendAfter = null }) {
  if (!recipient) return null;
  try {
    const r = db
      .prepare('INSERT INTO outbox (channel, recipient, template, payload, firm_id, send_after, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(channel, String(recipient), template, JSON.stringify(payload), firmId, sendAfter || nowIso(), dedupeKey, nowIso());
    return Number(r.lastInsertRowid);
  } catch (e) {
    if (dedupeKey && /UNIQUE/.test(e.message)) return null; // already queued once
    throw e;
  }
}

// ---------- message text ----------
const SITE = () => config.operator.name;

export const TEMPLATES = {
  invite: (p) => ({
    subject: `${p.by} invited you to ${p.firm} on ${SITE()}`,
    text: `${p.by} invited you to join ${p.firm} on ${SITE()}.\n\nAccept the invite (valid 7 days): ${p.link}`,
  }),
  password_reset: (p) => ({
    subject: `Reset your ${SITE()} password`,
    text: `Hello ${p.name},\n\nReset your password with this link (valid 1 hour): ${p.link}\n\nIf you did not ask for this, ignore this email.`,
  }),
  consent_otp: (p) => ({ text: `${p.otp} is your OTP to confirm document consent for ${p.firm} on ${SITE()}. Valid 10 minutes. Do not share it.` }),
  deadline: (p) => ({
    subject: `${p.when}: ${p.title}`,
    text: `${p.title}\nDue: ${p.due}\n${p.detail || ''}\n\nOpen: ${p.link}`,
    wa: { name: 'deadline_reminder', params: [p.title, p.due] },
  }),
  expiry: (p) => ({
    subject: `Document expiring: ${p.doc} (${p.client})`,
    text: `${p.doc} for ${p.client} expires on ${p.due}. Upload the renewed document so bids are not rejected.\n\nOpen: ${p.link}`,
    wa: { name: 'document_expiry', params: [p.doc, p.client, p.due] },
  }),
  corrigendum: (p) => ({
    subject: `Bid changed: ${p.bid}`,
    text: `A new version of bid ${p.bid} was uploaded. ${p.summary}\n\nRe-check: ${p.link}`,
    wa: { name: 'bid_changed', params: [p.bid, p.summary] },
  }),
  platform_invoice: (p) => ({
    subject: `${SITE()} invoice ${p.number}`,
    text: `Invoice ${p.number} for ${p.amount} is ready.\n${p.payLink ? `Pay online: ${p.payLink}\n` : ''}View: ${p.link}`,
  }),
  generic: (p) => ({ subject: p.subject || SITE(), text: p.text || '' }),
};

// ---------- subscription billing templates (src/services/billing.js) ----------
Object.assign(TEMPLATES, {
  trial_ending: (p) => ({
    subject: `Your ${SITE()} free trial ends on ${p.ends}`,
    text: `Hello,\n\nThe free trial for ${p.firm} ends on ${p.ends}. After that your account becomes read-only until you choose a plan (${p.plans}).\n\nChoose a plan: ${p.link}`,
  }),
  trial_ended: (p) => ({
    subject: `Your ${SITE()} free trial has ended`,
    text: `Hello,\n\nThe free trial for ${p.firm} ended on ${p.ends}. Your data is safe and you can still read it, but adding bids, clients and documents is paused until you choose a plan (${p.plans}).\n\nChoose a plan: ${p.link}`,
  }),
  billing_past_due: (p) => ({
    subject: `Invoice ${p.number} is overdue`,
    text: `Hello,\n\nInvoice ${p.number} for ${p.amount} (issued ${p.issued}) is still unpaid. If it is not paid by ${p.pauseOn}, ${p.firm}'s account becomes read-only.\n\nView and pay: ${p.link}`,
  }),
  billing_suspended: (p) => ({
    subject: `${SITE()} account paused: invoice ${p.number} unpaid`,
    text: `Hello,\n\nInvoice ${p.number} for ${p.amount} has been unpaid for 15 days, so ${p.firm}'s account is now read-only. Nothing is deleted. Pay the invoice and the account reopens at once.\n\nView and pay: ${p.link}`,
  }),
});

export function render(template, payload) {
  const fn = TEMPLATES[template] || TEMPLATES.generic;
  return fn(payload || {});
}

// ---------- adapters ----------
export const logAdapter = {
  name: 'log',
  async send(msg) {
    const r = render(msg.template, JSON.parse(msg.payload));
    if (process.env.NODE_TEST_CONTEXT || process.env.NIVIDA_QUIET) return { ok: true };
    console.log(`[outbox:${msg.channel}] to ${msg.recipient}: ${r.subject ? r.subject + ' — ' : ''}${(r.text || '').split('\n')[0]}`);
    return { ok: true };
  },
};

async function postJson(url, body, headers) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text;
}

function smsAdapter() {
  const { provider, key, templateId, sender } = config.sms;
  if (provider === 'msg91' && key)
    return {
      name: 'msg91',
      async send(msg) {
        const p = JSON.parse(msg.payload);
        await postJson('https://control.msg91.com/api/v5/otp?' + new URLSearchParams({ template_id: templateId, mobile: `91${msg.recipient}`, otp: p.otp || '' }), {}, { authkey: key });
        return { ok: true };
      },
    };
  if (provider === '2factor' && key)
    return {
      name: '2factor',
      async send(msg) {
        const p = JSON.parse(msg.payload);
        const res = await fetch(`https://2factor.in/API/V1/${encodeURIComponent(key)}/SMS/${encodeURIComponent(msg.recipient)}/${encodeURIComponent(p.otp || '')}/${encodeURIComponent(sender || 'OTP1')}`, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`2factor HTTP ${res.status}`);
        return { ok: true };
      },
    };
  return logAdapter;
}

function whatsappAdapter() {
  const { token, phoneNumberId, lang } = config.whatsapp;
  if (!token || !phoneNumberId) return logAdapter;
  return {
    name: 'whatsapp-cloud',
    async send(msg) {
      const r = render(msg.template, JSON.parse(msg.payload));
      if (!r.wa) return { ok: false, skip: 'no approved WhatsApp template for this message' };
      await postJson(
        `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
        {
          messaging_product: 'whatsapp',
          to: `91${msg.recipient}`,
          type: 'template',
          template: { name: r.wa.name, language: { code: lang }, components: [{ type: 'body', parameters: r.wa.params.map((t) => ({ type: 'text', text: String(t).slice(0, 900) })) }] },
        },
        { Authorization: `Bearer ${token}` },
      );
      return { ok: true };
    },
  };
}

function emailAdapter() {
  const { provider, key, from, webhook } = config.email;
  if (provider === 'resend' && key && from)
    return {
      name: 'resend',
      async send(msg) {
        const r = render(msg.template, JSON.parse(msg.payload));
        await postJson('https://api.resend.com/emails', { from, to: [msg.recipient], subject: r.subject, text: r.text }, { Authorization: `Bearer ${key}` });
        return { ok: true };
      },
    };
  if (provider === 'webhook' && webhook)
    return {
      name: 'webhook',
      async send(msg) {
        const r = render(msg.template, JSON.parse(msg.payload));
        await postJson(webhook, { to: msg.recipient, subject: r.subject, text: r.text }, key ? { Authorization: `Bearer ${key}` } : {});
        return { ok: true };
      },
    };
  return logAdapter;
}

export function adapters() {
  return { sms: smsAdapter(), whatsapp: whatsappAdapter(), email: emailAdapter() };
}

const BACKOFF_MIN = [1, 5, 30, 120, 720];

/** Send due messages. Safe to call often; each message is claimed before sending. */
export async function processOutbox(db, ad = adapters(), limit = 50) {
  const due = db.prepare("SELECT * FROM outbox WHERE status = 'queued' AND send_after <= ? ORDER BY id LIMIT ?").all(nowIso(), limit);
  let sent = 0;
  for (const msg of due) {
    const claim = db.prepare("UPDATE outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ? AND status = 'queued'").run(msg.id);
    if (!claim.changes) continue;
    const adapter = ad[msg.channel] || logAdapter;
    try {
      const r = await adapter.send(msg);
      if (r?.skip) db.prepare("UPDATE outbox SET status = 'skipped', error = ? WHERE id = ?").run(r.skip, msg.id);
      else {
        db.prepare("UPDATE outbox SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?").run(nowIso(), msg.id);
        sent++;
      }
    } catch (e) {
      const attempts = msg.attempts + 1;
      if (attempts >= BACKOFF_MIN.length) db.prepare("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?").run(String(e.message).slice(0, 500), msg.id);
      else
        db.prepare("UPDATE outbox SET status = 'queued', error = ?, send_after = ? WHERE id = ?").run(
          String(e.message).slice(0, 500),
          new Date(clock.now().getTime() + BACKOFF_MIN[attempts] * 60_000).toISOString(),
          msg.id,
        );
    }
  }
  // Messages stuck in "sending" after a crash go back to the queue.
  db.prepare("UPDATE outbox SET status = 'queued' WHERE status = 'sending' AND send_after < ?").run(new Date(clock.now().getTime() - 15 * 60_000).toISOString());
  return sent;
}

export const emailEnabled = () => !!config.email.provider;

import { config } from '../config.js';
import { html, raw, form, field, input, button, checkbox, notice, pageHead, card, inr, fmtDate, tr } from './ui.js';
import { notice as consentNotice, maskPhone } from '../services/consent.js';

export function landing(ctx) {
  const p = config.plans;
  return html`
<section class="hero">
  <div class="hero-text">
    <p class="eyebrow">For GeM and government-tender consultants</p>
    <h1>One bid upload. Every client checked.</h1>
    <p class="lead">Upload a GeM bid PDF and Nivida reads it — including the buyer's added terms (ATC) — then checks each of your seller clients against it: what qualifies, which papers are missing, which certificates expire before the bid closes. Every line is cited to its page and clause.</p>
    <div class="hero-actions"><a class="btn big" href="/signup">Start ${p.trial.days}-day free trial</a><a class="btn ghost big" href="#how">See how it works</a></div>
    <p class="muted small">No card needed. Built for consultants who file bids for many sellers.</p>
  </div>
  <div class="hero-card" aria-hidden="true">
    <div class="mock-row"><span class="badge ok">Go</span> Shree Ganesh Enterprises <span class="muted">· all 14 requirements met</span></div>
    <div class="mock-row"><span class="badge warn">Check</span> Patel Steel Works <span class="muted">· read ATC 2.4 (site visit)</span></div>
    <div class="mock-row"><span class="badge bad">No-go</span> Om Sai Traders <span class="muted">· ISO 9001 expired 02 Mar</span></div>
    <div class="mock-cite">p.10 · ATC 10 (Certificates): "The bidder or the OEM of the offered products must have ISO 9001 certification."</div>
  </div>
</section>

<section id="how" class="features">
  <h2>Your whole practice in one desk</h2>
  <div class="grid3">
    ${card('Client vault', html`<p>Every seller's GST, Udyam, ISO, OEM authorisations, turnover and experience in one place, with expiry alerts and bulk import. Sellers give consent by OTP on their own phone.</p>`, { level: 3 })}
    ${card('Bid checklist', html`<p>Eligibility, documents, EMD, Make in India, MSE relaxations and the buyer's extra terms — matched to each client's vault, with a go / no-go and a "missing" list.</p>`, { level: 3 })}
    ${card('Corrigendum re-check', html`<p>Upload the amended bid. Nivida shows exactly what changed and re-checks every client on it.</p>`, { level: 3 })}
    ${card('Deadlines', html`<p>Bid end, pre-bid, ATC objection window, hard-copy delivery, the 48-hour window after a technical rejection, certificate expiry — with reminders.</p>`, { level: 3 })}
    ${card('After you win', html`<p>Track delivery, CRAC, invoice and the buyer's payment deadline, and draft a GeM incident or CPGRAMS complaint when payment is late.</p>`, { level: 3 })}
    ${card('Your brand, your billing', html`<p>Client reports carry your firm's name, in English, Hindi or Gujarati. Bill clients with GST invoices and your own UPI QR — the money goes straight to you.</p>`, { level: 3 })}
  </div>
</section>

<section class="honest card">
  <h2>What Nivida does not do</h2>
  <ul>
    <li>It never asks for, or stores, your clients' GeM passwords or OTPs. You file bids on the portal as you do today.</li>
    <li>It does not fetch bids from the portal. You upload the PDFs you already download.</li>
    <li>It can't read scanned PDFs, and it can miss things. Every item is cited so you can verify it in seconds — always check the official document before you submit.</li>
  </ul>
</section>

<section class="pricing-teaser">
  <h2>Simple pricing</h2>
  <p>${p.starter.label} ${inr(p.starter.pricePaise)}/month for ${p.starter.clients} clients and ${p.starter.analyses} bid analyses · ${p.pro.label} ${inr(p.pro.pricePaise)}/month for ${p.pro.clients} clients and ${p.pro.analyses} analyses. Extra analyses ${inr(config.overagePaise)} each. Prices exclude GST.</p>
  <a class="btn" href="/pricing">See pricing</a>
</section>`;
}

export function pricing(ctx) {
  const p = config.plans;
  const row = (k) => {
    const x = p[k];
    return html`<div class="price-card ${k === 'starter' ? 'featured' : ''}">
      <h2>${x.label}</h2>
      <p class="price">${x.pricePaise ? html`${inr(x.pricePaise)}<span>/month + GST</span>` : html`Free<span> for ${x.days} days</span>`}</p>
      <ul><li>${x.clients} active clients</li><li>${x.analyses} bid analyses${k === 'trial' ? ' in total' : ' a month'}</li><li>Unlimited team members</li><li>Corrigendum re-checks and attachments free</li>${k !== 'trial' ? html`<li>Extra analyses ${inr(config.overagePaise)} each</li>` : ''}</ul>
      <a class="btn" href="/signup">${k === 'trial' ? 'Start free trial' : 'Start with a free trial'}</a>
    </div>`;
  };
  return html`${pageHead('Pricing', { sub: 'An analysis is one new bid document processed for your firm. Checking more clients against a bid you already uploaded is free, and so are corrigenda and attachments.' })}
  <div class="price-grid">${row('trial')}${row('starter')}${row('pro')}</div>
  <p class="muted small">Prices are in Indian rupees and exclude 18% GST. Cancel any time; you keep read access to your data for 30 days.</p>`;
}

export function signup(ctx, { values = {}, error = null, ref = '' } = {}) {
  return html`<div class="auth">
    ${pageHead('Create your firm account', { sub: `Free for ${config.plans.trial.days} days. No card needed.` })}
    ${error ? notice(error, 'error') : ''}
    ${form(
      ctx,
      '/signup',
      html`
      ${field('Firm name', input('firm_name', values.firm_name, { required: true, max: 120, autocomplete: 'organization' }))}
      ${field('Your name', input('name', values.name, { required: true, max: 80, autocomplete: 'name' }))}
      ${field('Email', input('email', values.email, { type: 'email', required: true, max: 254, autocomplete: 'email' }))}
      ${field('Mobile (optional)', input('phone', values.phone, { type: 'tel', max: 14, inputmode: 'tel', autocomplete: 'tel' }))}
      ${field('Password', input('password', '', { type: 'password', required: true, max: 200, autocomplete: 'new-password' }), { hint: 'At least 10 characters.' })}
      ${field('Referral code (optional)', input('referral_code', values.referral_code || ref, { max: 12 }), { hint: 'From another consultant who uses Nivida: you both get a free month.' })}
      ${checkbox('agree', html`I agree to the <a href="/terms" target="_blank">terms</a> and <a href="/privacy" target="_blank">privacy policy</a>.`, false, { required: true })}
      ${button('Create account', { cls: 'btn big' })}
      <p class="muted">Already have an account? <a href="/login">Log in</a></p>`,
    )}
  </div>`;
}

export function login(ctx, { next = '', error = null, email = '' } = {}) {
  return html`<div class="auth">
    ${pageHead(tr(ctx, 'Log in'))}
    ${error ? notice(error, 'error') : ''}
    ${form(
      ctx,
      '/login',
      html`<input type="hidden" name="next" value="${next}">
      ${field('Email', input('email', email, { type: 'email', required: true, max: 254, autocomplete: 'username' }))}
      ${field('Password', input('password', '', { type: 'password', required: true, max: 200, autocomplete: 'current-password' }))}
      ${button(tr(ctx, 'Log in'), { cls: 'btn big' })}
      <p class="muted"><a href="/forgot">Forgot password?</a> · <a href="/signup">Create an account</a></p>`,
    )}
  </div>`;
}

export function forgot(ctx, { sent = false } = {}) {
  return html`<div class="auth">${pageHead('Reset your password')}
    ${sent ? notice('If an account exists for that email, we have sent a reset link. It is valid for 1 hour.', 'ok') : ''}
    ${form(ctx, '/forgot', html`${field('Email', input('email', '', { type: 'email', required: true, max: 254, autocomplete: 'email' }), { hint: 'The email you log in with.' })}${button('Send reset link')}<p class="muted"><a href="/login">Back to log in</a></p>`)}
  </div>`;
}

export function reset(ctx, token, error = null) {
  return html`<div class="auth">${pageHead('Choose a new password')}${error ? notice(error, 'error') : ''}
    ${form(ctx, `/reset/${encodeURIComponent(token)}`, html`${field('New password', input('password', '', { type: 'password', required: true, max: 200, autocomplete: 'new-password' }), { hint: 'At least 10 characters.' })}${button('Save password')}`)}
  </div>`;
}

export function invite(ctx, inv, token, error = null) {
  return html`<div class="auth">${pageHead(`Join ${inv.firm_name}`, { sub: `You were invited as ${inv.email}.` })}${error ? notice(error, 'error') : ''}
    ${form(
      ctx,
      `/invite/${encodeURIComponent(token)}`,
      html`${field('Your name', input('name', '', { required: true, max: 80 }))}${field('Mobile (optional)', input('phone', '', { type: 'tel', max: 14, inputmode: 'tel' }))}${field('Password', input('password', '', { type: 'password', required: true, max: 200, autocomplete: 'new-password' }), { hint: 'At least 10 characters.' })}${checkbox('agree', html`I agree to the <a href="/terms" target="_blank">terms</a>.`, false, { required: true })}${button('Join')}`,
    )}</div>`;
}

// ---------- seller consent (seller's own phone; bare layout) ----------

const langSwitch = (base, lang) =>
  html`<nav class="lang-switch" aria-label="Language / भाषा / ભાષા">${[
    ['en', 'English'],
    ['hi', 'हिन्दी'],
    ['gu', 'ગુજરાતી'],
  ].map(([k, l]) => (k === lang ? html`<strong aria-current="true">${l}</strong>` : html`<a href="${base}?lang=${k}" lang="${k}">${l}</a>`))}</nav>`;

// Short strings the seller sees around the consent notice (the notice itself is in services/consent.js).
const SELLER = {
  en: { privacy: 'Privacy policy', copy: 'Copy', copied: 'Copied', otpTo: (p) => `We will send a 6-digit OTP to ${p}.`, otpLabel: (p) => `OTP sent to ${p}`, otpHint: 'Did not get it? Wait a minute and use “Send the OTP again” below.', resend: 'Send the OTP again' },
  hi: { privacy: 'गोपनीयता नीति', copy: 'कॉपी करें', copied: 'कॉपी हो गया', otpTo: (p) => `हम ${p} पर 6 अंकों का OTP भेजेंगे।`, otpLabel: (p) => `${p} पर भेजा गया OTP`, otpHint: 'OTP नहीं मिला? एक मिनट रुकें और नीचे “OTP फिर से भेजें” दबाएँ।', resend: 'OTP फिर से भेजें' },
  gu: { privacy: 'ગોપનીયતા નીતિ', copy: 'કૉપિ કરો', copied: 'કૉપિ થઈ ગયું', otpTo: (p) => `અમે ${p} પર 6 અંકનો OTP મોકલીશું.`, otpLabel: (p) => `${p} પર મોકલેલો OTP`, otpHint: 'OTP ન મળ્યો? એક મિનિટ રાહ જુઓ અને નીચે “OTP ફરી મોકલો” દબાવો.', resend: 'OTP ફરી મોકલો' },
};
const sellerText = (lang) => SELLER[lang] || SELLER.en;

export function consentPage(ctx, { token, client, firm, req, lang, otpSent = false, demoOtp = null, error = null }) {
  const T = consentNotice(lang, { firm, client });
  const S = sellerText(lang);
  const base = `/consent/${encodeURIComponent(token)}`;
  const phone = maskPhone(req.phone);
  return html`<div class="consent" lang="${lang}">
    ${langSwitch(base, lang)}
    <h1>${T.title}</h1>
    <p>${T.intro}</p>
    <ul class="plain"><li>${T.what}</li><li>${T.who}</li><li>${T.rights}</li></ul>
    ${error ? notice(error, 'error') : ''}
    ${
      otpSent
        ? html`${form(
            ctx,
            `${base}/confirm?lang=${lang}`,
            html`
      ${demoOtp ? notice(`Demo mode: the OTP is ${demoOtp} (no SMS is sent in demo mode).`, 'warn') : ''}
      ${checkbox('vault', T.vault, true)}
      ${checkbox('whatsapp', T.whatsapp, false)}
      ${checkbox('price_memory', T.price_memory, false)}
      ${field(S.otpLabel(phone), input('otp', '', { required: true, max: 6, inputmode: 'numeric', pattern: '[0-9]{6}', autocomplete: 'one-time-code' }), { hint: S.otpHint })}
      ${button(T.confirm, { cls: 'btn big' })}`,
          )}${form(ctx, `${base}/otp?lang=${lang}`, button(S.resend, { cls: 'btn small ghost' }), { cls: 'resend' })}`
        : form(ctx, `${base}/otp?lang=${lang}`, html`<p>${lang === 'en' ? `${T.otpTo} ${phone}.` : S.otpTo(phone)}</p>${button(T.send, { cls: 'btn big' })}`)
    }
    <p class="muted small">${T.grievance}: ${config.operator.grievanceOfficer || config.operator.name}, ${config.operator.grievanceEmail || config.operator.email} · <a href="/privacy">${S.privacy}</a></p>
  </div>`;
}

export function consentDone(ctx, { manageLink, lang }) {
  const S = sellerText(lang);
  const msg = { en: 'Thank you. Your consent is recorded.', hi: 'धन्यवाद। आपकी सहमति दर्ज हो गई है।', gu: 'આભાર. તમારી સંમતિ નોંધાઈ ગઈ છે.' }[lang] || 'Thank you. Your consent is recorded.';
  const keep = { en: 'Keep this link to see or withdraw your consent at any time:', hi: 'अपनी सहमति देखने या वापस लेने के लिए यह लिंक संभालकर रखें:', gu: 'તમારી સંમતિ જોવા કે પાછી ખેંચવા માટે આ લિંક સાચવી રાખો:' }[lang] || 'Keep this link to see or withdraw your consent at any time:';
  return html`<div class="consent" lang="${lang}"><h1>${msg}</h1><p>${keep}</p><p class="copy-box"><code>${manageLink}</code> <button class="btn small" type="button" data-copy="${manageLink}" data-copied="${S.copied}">${S.copy}</button></p></div>`;
}

const MANAGE = {
  en: {
    title: (c) => `Your consent for ${c}`,
    intro: 'You can withdraw any consent here. Withdrawing the document vault consent deletes the stored files.',
    label: { vault: 'Keep my documents in the vault', whatsapp: 'WhatsApp reminders', price_memory: 'Remember my bid prices and results' },
    given: 'Given',
    notGiven: 'Not given',
    withdraw: 'Withdraw',
    confirmVault: 'Withdraw consent and delete all stored documents?',
    confirm: 'Withdraw this consent?',
    again: 'To give consent again, ask your consultant for a new consent link.',
  },
  hi: {
    title: (c) => `${c} के लिए आपकी सहमति`,
    intro: 'आप यहाँ कोई भी सहमति वापस ले सकते हैं। दस्तावेज़ वॉल्ट की सहमति वापस लेने पर रखी गई फ़ाइलें हटा दी जाती हैं।',
    label: { vault: 'मेरे दस्तावेज़ वॉल्ट में रखें', whatsapp: 'WhatsApp पर याद दिलाना', price_memory: 'मेरी बोली की कीमतें और नतीजे याद रखें' },
    given: 'दी गई',
    notGiven: 'नहीं दी गई',
    withdraw: 'वापस लें',
    confirmVault: 'सहमति वापस लें और सारे रखे दस्तावेज़ हटा दें?',
    confirm: 'यह सहमति वापस लें?',
    again: 'फिर से सहमति देने के लिए अपने कंसल्टेंट से नया सहमति लिंक माँगें।',
  },
  gu: {
    title: (c) => `${c} માટે તમારી સંમતિ`,
    intro: 'તમે અહીં કોઈ પણ સંમતિ પાછી ખેંચી શકો છો. દસ્તાવેજ વૉલ્ટની સંમતિ પાછી ખેંચતાં રાખેલી ફાઇલો કાઢી નાખવામાં આવે છે.',
    label: { vault: 'મારા દસ્તાવેજો વૉલ્ટમાં રાખો', whatsapp: 'WhatsApp પર યાદ અપાવવી', price_memory: 'મારી બિડની કિંમતો અને પરિણામો યાદ રાખો' },
    given: 'આપેલી',
    notGiven: 'આપેલી નથી',
    withdraw: 'પાછી ખેંચો',
    confirmVault: 'સંમતિ પાછી ખેંચીને બધા રાખેલા દસ્તાવેજો કાઢી નાખવા છે?',
    confirm: 'આ સંમતિ પાછી ખેંચવી છે?',
    again: 'ફરી સંમતિ આપવા માટે તમારા કન્સલ્ટન્ટ પાસેથી નવી સંમતિ લિંક માંગો.',
  },
};

export function consentManage(ctx, { client, state, token }) {
  const q = ctx.req?.query?.get?.('lang');
  const lang = MANAGE[q] ? q : MANAGE[client.lang] ? client.lang : 'en';
  const M = MANAGE[lang];
  const base = `/consent/manage/${encodeURIComponent(token)}`;
  return html`<div class="consent" lang="${lang}">${langSwitch(base, lang)}<h1>${M.title(client.legal_name)}</h1>
    <p>${M.intro}</p>
    <ul class="plain">${Object.entries(M.label).map(
      ([k, l]) => html`<li class="row-between"><span>${l}: <strong>${state[k]?.granted ? M.given : M.notGiven}</strong>${state[k]?.at ? html` <span class="muted small">(${fmtDate(state[k].at)})</span>` : ''}</span>
      ${state[k]?.granted ? form(ctx, `${base}/withdraw`, html`<input type="hidden" name="purpose" value="${k}">${button(M.withdraw, { cls: 'btn small danger' })}`, { cls: 'inline', confirm: k === 'vault' ? M.confirmVault : M.confirm }) : ''}</li>`,
    )}</ul>
    <p class="muted small">${M.again}</p></div>`;
}

// ---------- legal pages ----------
const op = () => config.operator;

export function terms() {
  return html`${pageHead('Terms of service', { sub: 'Last updated 14 November 2026' })}
<div class="prose">
<p>These terms are between you (the consultant firm that signs up) and ${op().legalName || op().name} ("we"), who run Nivida.</p>
<h2>1. What Nivida does</h2>
<p>Nivida reads government bid documents that you upload, lists their requirements with page citations, and compares them with the documents and details you keep for your clients. It is a tool to help you prepare. It is not legal, tax or procurement advice, and it does not submit bids.</p>
<h2>2. You must verify before you submit</h2>
<p>Automated reading can miss or misread clauses, especially in scanned pages, attachments and corrigenda. You are responsible for reading the official bid document and checking every requirement before submitting a bid. Each item in Nivida links to its page and clause so you can do this quickly.</p>
<h2>3. Your clients' data</h2>
<p>You are the data fiduciary for the personal data of your clients that you store in Nivida, and we process it on your behalf under these terms. You will collect each seller's consent through Nivida's OTP consent flow before uploading their documents, and you will honour withdrawals. Never upload portal passwords, OTPs or full Aadhaar numbers; Nivida masks Aadhaar numbers it detects and refuses text that looks like a password.</p>
<h2>4. Competition law</h2>
<p>If you prepare more than one seller for the same bid, you must keep their prices and strategies separate. Nivida shows a warning in that case. Do not use Nivida to coordinate bids.</p>
<h2>5. Fees</h2>
<p>Plans are billed monthly in advance; extra analyses are billed at the end of the month. Prices exclude GST. If an invoice is unpaid for 15 days, your account becomes read-only until it is paid.</p>
<h2>6. Liability</h2>
<p>To the extent the law allows, our total liability for any claim is limited to the fees you paid us in the 3 months before the claim. We are not liable for lost bids, lost profits or indirect losses.</p>
<h2>7. Ending</h2>
<p>You can cancel at any time. After cancellation you keep read-only access and can export your data for 30 days, after which we delete it, except records we must keep by law.</p>
<h2>8. Law and disputes</h2>
<p>These terms are governed by Indian law. Contact our grievance officer first; courts at our registered office have jurisdiction.</p>
<p>Nivida is an independent product and is not affiliated with the Government e-Marketplace (GeM) or any government body.</p>
</div>`;
}

export function privacy() {
  return html`${pageHead('Privacy policy', { sub: 'Last updated 14 November 2026' })}
<div class="prose">
<p>${op().legalName || op().name} runs Nivida. This policy explains what we collect and why, under the Digital Personal Data Protection Act, 2023.</p>
<h2>Consultant accounts</h2>
<p>We collect your name, email, mobile number and firm details to run your account, send reminders you ask for, and bill you.</p>
<h2>Sellers (your clients)</h2>
<p>Consultant firms store their clients' business documents in Nivida. The consultant firm decides what is stored and is responsible for it; we process it on the firm's behalf. A seller gives consent by OTP on their own phone for each purpose (document vault, WhatsApp reminders, price memory) and can withdraw from their own link at any time. Withdrawing the vault consent deletes the stored files.</p>
<h2>Bid documents</h2>
<p>Bid PDFs are public documents. We keep one copy of each and share the parsed result between firms to save cost. Nothing about which firm or seller looked at a bid is shared.</p>
<h2>AI processing</h2>
<p>If enabled, only the buyer-added terms of a public bid document are sent to an AI service to read requirements. Seller documents are never sent.</p>
<h2>Security</h2>
<p>Files are stored privately and served only to the firm's own team. Passwords are hashed. Aadhaar numbers are masked. We never store portal passwords or OTPs.</p>
<h2>Retention</h2>
<p>We keep your data while your account is active and for 30 days after it ends, then delete it, except invoices and records the law requires us to keep.</p>
<h2>Your rights and grievances</h2>
<p>You can ask to see, correct or delete your data. Grievance officer: ${op().grievanceOfficer || '(to be appointed)'}, ${op().grievanceEmail || op().email}. We reply within 7 days and resolve within 30 days.</p>
</div>`;
}

export function grievance() {
  return html`${pageHead('Grievance officer')}
<div class="prose"><p>Name: ${op().grievanceOfficer || '(to be appointed)'}<br>Email: ${op().grievanceEmail || op().email}${op().phone ? html`<br>Phone: ${op().phone}` : ''}${op().address ? html`<br>Address: ${op().address}` : ''}</p>
<p>We acknowledge complaints within 24 hours and resolve them within 15 days (IT Rules 2021) or 30 days for data-protection requests.</p></div>`;
}

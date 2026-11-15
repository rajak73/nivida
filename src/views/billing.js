// Plan & billing page for firms, and the printable platform (Nivida -> firm) invoice.
import { html, raw, form, field, input, select, button, linkBtn, table, badge, card, pageHead, notice, tabs, fmtDate, inr, tr } from './ui.js';
import { config } from '../config.js';
import { stateName, sgstLabel } from '../lib/gstin.js';
import { pct } from '../lib/money.js';
import { qrSvg } from '../lib/qr.js';
import { trialExpired } from '../services/plans.js';
import { PAID_PLANS, isOverdue, paidViaLabel, PAY_METHODS, OVERDUE_DAYS, SUSPEND_DAYS } from '../services/billing.js';
import { istDateInput, clock } from '../lib/dates.js';

const planLabel = (k) => (config.plans[k] || config.plans.trial).label;
const lastDayOf = (iso) => (iso ? new Date(new Date(iso).getTime() - 1).toISOString() : null);

// ---------- amounts in words (Indian numbering) ----------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`);
const three = (n) => [Math.floor(n / 100) ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ');
function words(n) {
  if (!n) return 'Zero';
  const out = [];
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1000);
  const rest = n % 1000;
  if (crore) out.push(`${words(crore)} Crore`);
  if (lakh) out.push(`${two(lakh)} Lakh`);
  if (thousand) out.push(`${two(thousand)} Thousand`);
  if (rest) out.push(three(rest));
  return out.join(' ');
}
export function amountInWords(paise) {
  const p = Math.max(0, Math.trunc(Number(paise) || 0));
  return `Rupees ${words(Math.floor(p / 100))}${p % 100 ? ` and ${two(p % 100)} Paise` : ''} only`;
}

// ---------- badges ----------
export function planStatusBadge(ctx, firm) {
  if (firm.admin_suspended_at || firm.plan_status === 'suspended') return badge(ctx, 'no_go', 'Paused (read-only)');
  if (firm.plan === 'trial') return trialExpired(firm) ? badge(ctx, 'expired', 'Trial ended') : badge(ctx, 'go', 'Active');
  if (firm.plan_status === 'past_due') return badge(ctx, 'check', 'Payment overdue');
  if (firm.plan_status === 'cancelled') return badge(ctx, 'void', 'Cancelled');
  return badge(ctx, 'go', 'Active');
}

export function invoiceBadge(ctx, inv) {
  if (inv.status === 'paid') return badge(ctx, 'paid');
  if (inv.status === 'void') return badge(ctx, 'void');
  return isOverdue(inv) ? badge(ctx, 'overdue') : badge(ctx, 'unpaid');
}

const KIND_LABEL = { first: 'First month', upgrade: 'Upgrade', renewal: 'Monthly', resume: 'Reopened' };
export const invoiceKind = (k) => KIND_LABEL[k] || k;

// ---------- /billing ----------
function settingsTabs(ctx) {
  return tabs(
    [
      ['firm', tr(ctx, 'Firm profile'), '/settings'],
      ['team', tr(ctx, 'Team'), '/settings?tab=team'],
      ['me', tr(ctx, 'My account'), '/settings?tab=me'],
      ['refer', tr(ctx, 'Refer a firm'), '/settings?tab=refer'],
      ['billing', tr(ctx, 'Plan & billing'), '/billing'],
    ],
    'billing',
  );
}

function planCard(ctx, k, { firm, overview, owner }) {
  const p = config.plans[k];
  const paid = overview.paid;
  const cur = paid && firm.plan === k;
  const pend = overview.pending;
  let action;
  if (pend && pend.plan === k)
    action = html`<p class="small">Invoice <a href="/billing/invoices/${pend.id}">${pend.number}</a> issued. This plan starts when it is paid.</p>${linkBtn(`/billing/invoices/${pend.id}`, 'View and pay')}`;
  else if (cur && overview.nextPlan)
    action = owner ? form(ctx, '/billing/choose', html`<input type="hidden" name="plan" value="${k}">${button(`Stay on ${p.label}`, { cls: 'btn ghost' })}`) : html`<p class="small">Current plan</p>`;
  else if (cur) action = html`<p class="small"><strong>Your current plan</strong></p>`;
  else if (overview.nextPlan === k) action = html`<p class="small">Starts on ${fmtDate(overview.periodEnd)}.</p>`;
  else if (!owner) action = html`<p class="muted small">Ask the firm owner to choose a plan.</p>`;
  else {
    const curPlan = config.plans[firm.plan];
    const up = !paid || p.pricePaise > curPlan.pricePaise;
    const label = !paid ? `Choose ${p.label}` : up ? `Upgrade to ${p.label} now` : `Switch to ${p.label} from ${fmtDate(overview.periodEnd)}`;
    const confirm = !paid
      ? `Issue an invoice for the ${p.label} plan now (the rest of this month, pro rata, + GST)? The plan starts when it is paid.`
      : up
        ? `Issue an invoice for the price difference to the end of this period? ${p.label} starts when it is paid.`
        : `Move to ${p.label} from ${fmtDate(overview.periodEnd)}? Nothing is charged now.`;
    action = form(ctx, '/billing/choose', html`<input type="hidden" name="plan" value="${k}">${button(label)}`, { confirm });
  }
  return html`<div class="price-card${cur ? ' featured' : ''}">
    <h3>${p.label}</h3>
    <p class="price">${inr(p.pricePaise)}<span>/month + GST</span></p>
    <ul><li>${p.clients} active clients</li><li>${p.analyses} bid analyses a month</li><li>Extra analyses ${inr(config.overagePaise)} each</li><li>Unlimited team members</li></ul>
    ${action}
  </div>`;
}

export function billingPage(ctx, { firm, usage, overview }) {
  const owner = ctx.actor.user.role === 'owner';
  const pend = overview.pending;
  const trialLeft = firm.plan === 'trial' && firm.trial_ends_at ? Math.ceil((new Date(firm.trial_ends_at) - clock.now()) / 86400000) : null;
  const extra = overview.overageSoFar.reduce((s, l) => s + l.qty, 0);
  const extraPaise = overview.overageSoFar.reduce((s, l) => s + l.amount_paise, 0);
  const overdue = overview.invoices.filter((i) => isOverdue(i));

  const planBox = card(
    'Your plan',
    html`<ul class="plain kv">
      <li><span>Plan</span><span><strong>${planLabel(firm.plan)}</strong> ${planStatusBadge(ctx, firm)}</span></li>
      ${firm.plan === 'trial' ? html`<li><span>Free trial ${trialLeft > 0 ? 'ends' : 'ended'}</span><span>${fmtDate(firm.trial_ends_at)}${trialLeft > 0 ? ` (${trialLeft} day${trialLeft === 1 ? '' : 's'} left)` : ''}</span></li>` : ''}
      ${overview.paid ? html`<li><span>This period</span><span>${fmtDate(overview.periodStart)} – ${fmtDate(lastDayOf(overview.periodEnd))}</span></li><li><span>Next invoice</span><span>${fmtDate(overview.periodEnd)}</span></li>` : ''}
      ${overview.nextPlan ? html`<li><span>Scheduled change</span><span>${planLabel(overview.nextPlan)} from ${fmtDate(overview.periodEnd)}</span></li>` : ''}
      <li><span>Free months (referral)</span><span>${firm.referral_credit_months || 0}</span></li>
    </ul>
    ${pend ? notice(html`You chose <strong>${planLabel(pend.plan)}</strong>. It starts when invoice <a href="/billing/invoices/${pend.id}">${pend.number}</a> (${inr(pend.total_paise)}) is paid. ${firm.plan !== 'trial' ? `Until then you stay on ${planLabel(firm.plan)}.` : trialExpired(firm) ? 'Your account reopens as soon as it is paid.' : 'Until then your free trial continues as before.'}`, 'info') : ''}
    ${overdue.length ? notice(html`Invoice <a href="/billing/invoices/${overdue[0].id}">${overdue[0].number}</a> is overdue. Accounts with an invoice unpaid for ${SUSPEND_DAYS} days become read-only until it is paid.`, 'warn') : ''}`,
  );

  const usageBox = card(
    firm.plan === 'trial' ? 'Trial usage' : 'Usage this month',
    html`<ul class="plain kv">
      <li><span>Bid analyses</span><span>${usage.used} of ${usage.included}${firm.plan === 'trial' ? ' (whole trial)' : ''}</span></li>
      ${overview.paid ? html`<li><span>Extra analyses so far</span><span>${extra ? `${extra} × ${inr(config.overagePaise)} = ${inr(extraPaise)} + GST` : 'None'}</span></li>` : ''}
      <li><span>Active clients</span><span>${usage.clients} of ${usage.clientLimit}</span></li>
    </ul>
    <p class="muted small">An analysis is one new bid document processed for your firm. Checking more clients against a bid you already uploaded, corrigenda and attachments are free.${overview.paid ? ' Extra analyses are billed on the next monthly invoice.' : ''}</p>`,
  );

  const rows = overview.invoices.map((i) => [
    html`<a href="/billing/invoices/${i.id}">${i.number}</a>`,
    fmtDate(i.created_at),
    html`${invoiceKind(i.kind)}<div class="muted small">${i.description}</div>`,
    inr(i.total_paise),
    invoiceBadge(ctx, i),
  ]);

  const op = config.operator;
  const payBox = card(
    'How to pay',
    html`${overview.online ? html`<p>Pay online (UPI, cards, net banking) with the <strong>Pay online</strong> button on the invoice.</p>` : ''}
    ${op.bankDetails ? html`<p><strong>Bank transfer</strong></p><p class="pre small">${op.bankDetails}</p>` : ''}
    ${op.upiId ? html`<p><strong>UPI</strong> <code>${op.upiId}</code> (a QR code is on each invoice)</p>` : ''}
    ${!overview.online && !op.bankDetails && !op.upiId ? html`<p class="small">Write to <a href="mailto:${op.email}">${op.email}</a> for payment details.</p>` : ''}
    <p class="muted small">Use the invoice number as the payment reference. Bank and UPI payments are marked paid by our team, usually within one working day. Unpaid invoices: a reminder after ${OVERDUE_DAYS} days; read-only after ${SUSPEND_DAYS} days.</p>`,
  );

  return html`${pageHead(tr(ctx, 'Settings'), { sub: firm.name })}${settingsTabs(ctx)}
  <div class="grid2">${planBox}${usageBox}</div>
  <h2 class="section-title">Plans</h2>
  <div class="price-grid billing-plans">${PAID_PLANS.map((k) => planCard(ctx, k, { firm, overview, owner }))}</div>
  <p class="muted small">Prices are in Indian rupees and exclude GST. Plans are billed monthly in advance; extra analyses are billed at the end of the month. ${firm.plan === 'trial' ? 'Your first invoice covers the rest of this month, pro rata.' : 'Upgrades start when the invoice for the price difference is paid; downgrades apply from your next invoice.'}</p>
  <div class="grid-side">
    ${card(tr(ctx, 'Invoices'), table([tr(ctx, 'Number'), tr(ctx, 'Date'), 'For', tr(ctx, 'Amount'), tr(ctx, 'Status')], rows, { empty: 'No invoices yet. Your first invoice is issued when you choose a plan.' }))}
    <div>${payBox}${card('Refer a firm', html`<p class="small">When a firm you refer pays for its first month, you both get one month free.</p>${linkBtn('/settings?tab=refer', 'Your referral link', 'btn small ghost')}`)}</div>
  </div>`;
}

// ---------- printable invoice ----------
function upiLink(inv) {
  const op = config.operator;
  if (!op.upiId) return null;
  const am = `${Math.floor(inv.total_paise / 100)}.${String(inv.total_paise % 100).padStart(2, '0')}`;
  return `upi://pay?pa=${encodeURIComponent(op.upiId).replace(/%40/g, '@')}&pn=${encodeURIComponent(op.legalName || op.name)}&am=${am}&cu=INR&tn=${encodeURIComponent(inv.number)}`;
}

function party(title, p, { gstinLabel = 'GSTIN' } = {}) {
  return html`<section class="pinv-party"><h2>${title}</h2>
    <p><strong>${p.name || '—'}</strong>${p.trade_name ? html`<br><span class="muted">${p.trade_name}</span>` : ''}${p.brand && p.brand !== p.name ? html`<br><span class="muted">(${p.brand})</span>` : ''}</p>
    ${p.address ? html`<p class="pre">${p.address}</p>` : ''}
    <p>${gstinLabel}: ${p.gstin || 'Unregistered'}${p.state_code ? html`<br>State: ${stateName(p.state_code)} (${p.state_code})` : ''}${p.email ? html`<br>${p.email}` : ''}${p.phone ? html`<br>${p.phone}` : ''}</p>
  </section>`;
}

/** The invoice document. `back` = [href, label]; `online` = Razorpay configured; `payAction` = form action to create a link. */
export function invoiceDocument(ctx, { inv, back, online = false, payAction = null }) {
  const taxed = inv.gst_rate_bp > 0;
  const half = pct(inv.gst_rate_bp / 2);
  const bt = inv.bill_to;
  const sup = inv.supplier;
  const unpaid = inv.status === 'unpaid' && inv.total_paise > 0;
  const upi = unpaid ? upiLink(inv) : null;
  const op = config.operator;
  const lines = inv.lines.map((l, i) => [String(i + 1), l.description, l.sac || config.sacCode, String(l.qty ?? 1), inr(l.unit_paise ?? l.amount_paise), inr(l.amount_paise)]);
  const stamp = inv.status === 'paid' ? html`<div class="pinv-stamp paid">Paid</div>` : inv.status === 'void' ? html`<div class="pinv-stamp void">Void</div>` : html`<div class="pinv-stamp unpaid">Unpaid</div>`;
  return html`<div class="pinv">
  <div class="pinv-actions no-print">
    <a class="back" href="${back[0]}">← ${back[1]}</a>
    <span class="row-actions">${unpaid && inv.pay_link ? html`<a class="btn" href="${inv.pay_link}" rel="noopener">Pay online ${inr(inv.total_paise)}</a>` : ''}${unpaid && online && !inv.pay_link && payAction ? form(ctx, payAction, button('Pay online'), { cls: 'inline' }) : ''}<button class="btn ghost" type="button" data-print>Print / save as PDF</button></span>
  </div>
  <header class="pinv-head">
    <div>
      <h1>${taxed ? 'Tax invoice' : 'Invoice'}</h1>
      <p>Invoice no. <strong>${inv.number}</strong><br>Date: ${fmtDate(inv.created_at)}${inv.period_start && inv.period_end ? html`<br>Service period: ${fmtDate(inv.period_start)} – ${fmtDate(lastDayOf(inv.period_end))}` : ''}</p>
    </div>
    ${stamp}
  </header>
  <div class="pinv-parties">${party('From', sup)}${party('Bill to', bt)}</div>
  <p class="small">Place of supply: ${bt.state_code ? `${stateName(bt.state_code)} (${bt.state_code})` : 'Not stated (treated as inter-state)'} · Reverse charge: No · SAC ${config.sacCode}</p>
  <div class="table-wrap"><table class="table pinv-table">
    <thead><tr><th>#</th><th>Description</th><th>SAC</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
    <tbody>${lines.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody>
  </table></div>
  <table class="pinv-totals">
    <tr><th>Taxable value</th><td>${inr(inv.taxable_paise)}</td></tr>
    ${taxed && !inv.igst_paise ? html`<tr><th>CGST ${half}</th><td>${inr(inv.cgst_paise)}</td></tr><tr><th>${sgstLabel(sup.state_code)} ${half}</th><td>${inr(inv.sgst_paise)}</td></tr>` : ''}
    ${taxed && inv.igst_paise ? html`<tr><th>IGST ${pct(inv.gst_rate_bp)}</th><td>${inr(inv.igst_paise)}</td></tr>` : ''}
    <tr class="pinv-total"><th>Total</th><td>${inr(inv.total_paise)}</td></tr>
  </table>
  <p class="small"><strong>${amountInWords(inv.total_paise)}</strong></p>
  ${taxed ? '' : html`<p class="muted small">The supplier is not registered under GST, so no GST is charged on this invoice.</p>`}
  ${inv.status === 'paid' ? html`<p class="small">Paid on ${fmtDate(inv.paid_on)} · ${paidViaLabel(inv.paid_via)}${inv.paid_ref && inv.paid_via !== 'credit' ? ` · Ref. ${inv.paid_ref}` : ''}</p>` : ''}
  ${inv.status === 'void' ? html`<p class="small">Void${inv.voided_at ? ` since ${fmtDate(inv.voided_at)}` : ''}${inv.void_reason ? `: ${inv.void_reason}` : ''}. Nothing is due on this invoice.</p>` : ''}
  ${
    unpaid
      ? html`<section class="pinv-pay"><h2>How to pay</h2><div class="pinv-pay-cols">
      <div>${inv.pay_link ? html`<p>Online: <a href="${inv.pay_link}" rel="noopener">${inv.pay_link}</a></p>` : ''}
      ${op.bankDetails ? html`<p><strong>Bank transfer</strong></p><p class="pre small">${op.bankDetails}</p>` : ''}
      ${op.upiId ? html`<p><strong>UPI:</strong> <code>${op.upiId}</code></p>` : ''}
      ${!inv.pay_link && !online && !op.bankDetails && !op.upiId ? html`<p>Write to <a href="mailto:${op.email}">${op.email}</a> for payment details.</p>` : ''}
      <p class="small">Reference: <strong>${inv.number}</strong></p></div>
      ${upi ? html`<div class="pinv-qr">${raw(qrSvg(upi, { label: `UPI QR for invoice ${inv.number}`, px: 150 }))}<p class="muted small">Scan with any UPI app</p></div>` : ''}
    </div></section>`
      : ''
  }
  <p class="muted small pinv-foot">This is a computer-generated invoice and needs no signature. Questions: ${sup.email || op.email}.</p>
</div>`;
}

// ---------- admin: mark paid / void forms (used by views/admin.js) ----------
export function markPaidForm(ctx, inv) {
  return form(
    ctx,
    `/admin/invoices/${inv.id}/paid`,
    html`<div class="grid3">${field('Paid on', input('paid_on', istDateInput(clock.now()), { type: 'date', required: true }))}${field('How', select('via', PAY_METHODS, 'bank'))}${field('Reference (UTR / UPI ref.)', input('reference', '', { required: true, max: 120 }))}</div>${button('Mark paid', { cls: 'btn small' })}`,
    { confirm: `Mark ${inv.number} (${inr(inv.total_paise)}) as paid?` },
  );
}

export function voidForm(ctx, inv) {
  return form(ctx, `/admin/invoices/${inv.id}/void`, html`${field('Reason', input('reason', '', { required: true, max: 300, placeholder: 'e.g. issued in error' }))}${button('Void invoice', { cls: 'btn small danger' })}`, { confirm: `Void ${inv.number}? This cannot be undone.` });
}

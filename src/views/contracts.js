// Post-award tracker views: contract list with ageing, contract form, contract page, payment-delay help.
import { html, raw, form, field, input, textarea, button, linkBtn, table, badge, card, stat, pageHead, notice, tabs, fmtDate, inr, tr } from './ui.js';
import { paiseToInput } from '../lib/money.js';
import { AWARD_STATUS, FLOW, FILTERS, deriveStatus } from '../services/awards.js';

const TONE = { awarded: 'info', delivered: 'todo', crac: 'todo', invoiced: 'unpaid', paid: 'paid', closed: 'void' };
export const statusBadge = (ctx, status) => badge(ctx, TONE[status] || 'info', AWARD_STATUS[status] || status);

const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const options = (pairs, selected) => pairs.map(([v, l]) => html`<option value="${v}"${String(v) === String(selected ?? '') ? raw(' selected') : ''}>${l}</option>`);

function nextText(a) {
  const g = a.age;
  if (a.status === 'closed') return html`<span class="muted">Closed</span>`;
  if (a.paid_on)
    return html`Paid ${fmtDate(a.paid_on)}${g.paidLateDays ? html` <span class="muted small">(${plural(g.paidLateDays, 'day')} late)</span>` : ''}${g.shortPaid ? html` <span class="badge warn">short by ${inr(g.shortPaid)}</span>` : ''}`;
  if (a.crac_date) return html`Payment due ${fmtDate(a.payment_due)}${g.daysToPayment != null ? html` <span class="muted small">(${inDays(g.daysToPayment)})</span>` : ''}`;
  if (a.delivered_on) return html`CRAC awaited <span class="muted small">(delivered ${plural(g.cracWaitDays, 'day')} ago)</span>`;
  return a.delivery_due ? html`Deliver by ${fmtDate(a.delivery_due)}` : html`<span class="muted">No delivery date</span>`;
}

function lateCell(ctx, a) {
  if (a.age.paymentOverdueDays) return badge(ctx, 'overdue', `${plural(a.age.paymentOverdueDays, 'day')} overdue`);
  if (a.age.deliveryLateDays) return badge(ctx, 'todo', `Delivery ${plural(a.age.deliveryLateDays, 'day')} late`);
  return html`<span class="muted">—</span>`;
}

export function list(ctx, { rows, filter, summary, clients, clientId, q }) {
  const href = (f) => {
    const p = new URLSearchParams();
    if (f !== 'all') p.set('f', f);
    if (clientId) p.set('client', String(clientId));
    if (q) p.set('q', q);
    const s = p.toString();
    return `/contracts${s ? `?${s}` : ''}`;
  };
  const listed = rows.reduce((s, a) => s + (a.age.outstanding ?? 0), 0);
  const listedOverdue = rows.filter((a) => a.age.paymentOverdueDays).reduce((s, a) => s + (a.age.outstanding ?? 0), 0);
  const noAmount = rows.filter((a) => a.age.open && a.crac_date && !a.paid_on && a.age.outstanding == null).length;
  const body = rows.map((a) => [
    html`<a href="/contracts/${a.id}"><strong>${a.contract_no}</strong></a><div class="muted small">${a.client_name}${a.bid_number ? ` · ${a.bid_number}` : ''}</div>`,
    a.buyer || '—',
    a.invoice_paise != null || a.value_paise != null ? inr(a.invoice_paise ?? a.value_paise) : html`<span class="muted">—</span>`,
    statusBadge(ctx, a.status),
    nextText(a),
    lateCell(ctx, a),
  ]);
  return html`${pageHead(tr(ctx, 'Contracts'), {
    sub: 'Orders your clients won: delivery, CRAC, bill and buyer payment. Payment is due a set number of days after the CRAC.',
    actions: linkBtn('/contracts/new', tr(ctx, 'Add contract')),
  })}
  <div class="stats">
    ${stat('Awaiting delivery', summary.delivery, { href: '/contracts?f=delivery', tone: summary.deliveryLate ? 'warn' : '' })}
    ${stat('Awaiting CRAC', summary.crac, { href: '/contracts?f=crac' })}
    ${stat('Awaiting payment', summary.payment, { href: '/contracts?f=payment' })}
    ${stat('Payment overdue', summary.overdue, { href: '/contracts?f=overdue', tone: summary.overdue ? 'bad' : '' })}
    ${stat('Outstanding from buyers', inr(summary.outstandingPaise), { href: '/contracts?f=payment' })}
    ${stat('Overdue amount', inr(summary.overduePaise), { href: '/contracts?f=overdue', tone: summary.overduePaise ? 'bad' : '' })}
  </div>
  ${tabs(
    Object.entries(FILTERS).map(([k, l]) => [k, l, href(k)]),
    filter,
  )}
  <form method="get" action="/contracts" class="searchbar">
    ${filter !== 'all' ? html`<input type="hidden" name="f" value="${filter}">` : ''}
    <select name="client" aria-label="Client">${options([['', 'All clients'], ...clients.map((c) => [c.id, c.legal_name])], clientId || '')}</select>
    <input type="search" name="q" value="${q}" placeholder="Contract no., buyer, client or bid" aria-label="Search contracts">
    <button class="btn ghost" type="submit">${tr(ctx, 'Search')}</button>
  </form>
  ${table([tr(ctx, 'Contract'), tr(ctx, 'Buyer'), tr(ctx, 'Amount'), tr(ctx, 'Status'), tr(ctx, 'Next'), tr(ctx, 'Overdue')], body, {
    empty:
      filter === 'all' && !q && !clientId
        ? html`No contracts yet. When a client wins an order, set their stage on the bid to “Won” and press “${tr(ctx, 'Add contract')}”, or <a href="/contracts/new">add a contract</a> directly. Nivida then tracks delivery, CRAC and the buyer's payment.`
        : html`No contracts match. <a href="/contracts">Show all contracts</a>`,
  })}
  ${rows.length ? html`<p class="small ct-total">Outstanding in this list: <strong>${inr(listed)}</strong>${listedOverdue ? html` · overdue <strong class="tone-bad">${inr(listedOverdue)}</strong>` : ''}${noAmount ? html` <span class="muted">(${plural(noAmount, 'contract')} awaiting payment ${noAmount === 1 ? 'has' : 'have'} no amount yet)</span>` : ''}</p>` : ''}`;
}

export function contractForm(ctx, { values = {}, action, title, back, clients = null, client = null, source = null, existing = [], error = null, daysHint = '', today }) {
  const v = values;
  const date = (name, opts = {}) => input(name, v[name] || '', { type: 'date', ...opts });
  const money = (name) => input(name, v[name] || '', { inputmode: 'decimal', placeholder: 'in ₹' });
  return html`${pageHead(title, { back })}
  ${error ? notice(error, 'error') : ''}
  ${source ? notice(html`From bid <strong>${source.bid_number || `#${source.bid_id}`}</strong> won by <strong>${source.client_name}</strong>.${source.stage !== 'won' ? html` <span class="small">(The client's stage on this bid is not "Won" yet.)</span>` : ''}`, 'info') : ''}
  ${existing.length ? notice(html`Already recorded for this bid: ${existing.map((e, i) => html`${i ? ', ' : ''}<a href="/contracts/${e.id}">${e.contract_no}</a>`)}. Add another only if the buyer placed a separate contract.`, 'warn') : ''}
  ${form(
    ctx,
    action,
    html`${source ? html`<input type="hidden" name="bid_client_id" value="${source.id}">` : ''}
    <fieldset class="fs"><legend>Contract</legend><div class="grid2">
      ${clients ? field('Client', html`<select name="client_id" required>${options([['', 'Choose…'], ...clients.map((c) => [c.id, c.legal_name])], v.client_id)}</select>`) : field('Client', html`<input type="text" value="${client?.legal_name || source?.client_name || ''}" disabled>`)}
      ${field('GeM contract number', input('contract_no', v.contract_no, { required: true, max: 60, placeholder: 'GEMC-511687712345678' }))}
      ${field('Contract date', date('contract_date', { required: true, max: today }))}
      ${field('Buyer', input('buyer', v.buyer, { required: true, max: 200, placeholder: 'Organisation, department' }))}
      ${field('Buyer contact', input('buyer_contact', v.buyer_contact, { max: 200, placeholder: 'Name, designation, phone or email' }), { hint: 'Paying authority or consignee, for follow-up.' })}
      ${field('Contract value (₹)', money('value'))}
      ${field('Delivery due by', date('delivery_due'))}
      ${field('ePBG due by', date('epbg_due'), { hint: 'Last date to submit the performance security, if the contract asks for one.' })}
    </div></fieldset>
    <fieldset class="fs"><legend>Delivery and CRAC</legend><div class="grid2">
      ${field('Delivered on', date('delivered_on', { max: today }))}
      ${field('CRAC date', date('crac_date', { max: today }), { hint: 'Consignee Receipt & Acceptance Certificate. Payment is counted from this date.' })}
    </div></fieldset>
    <fieldset class="fs"><legend>Bill</legend><div class="grid2">
      ${field('Invoice / bill number', input('invoice_no', v.invoice_no, { max: 60 }))}
      ${field('Invoice date', date('invoice_date', { max: today }))}
      ${field('Invoice amount (₹)', money('invoice_amount'))}
    </div></fieldset>
    <fieldset class="fs"><legend>Payment</legend><div class="grid2">
      ${field('Payment days after CRAC', input('payment_days', v.payment_days, { type: 'number', min: 0, max: 365, step: 1 }), { hint: daysHint })}
      ${field('Payment received on', date('paid_on', { max: today }))}
      ${field('Amount received (₹)', money('paid_amount'), { hint: 'Leave empty if the full bill was paid.' })}
    </div></fieldset>
    ${field('Notes', textarea('notes', v.notes, { rows: 3, max: 2000 }), { hint: 'Never store portal passwords or OTPs here.' })}
    ${button(tr(ctx, 'Save'))}`,
  )}`;
}

function flow(a) {
  const dates = { awarded: a.contract_date, delivered: a.delivered_on, crac: a.crac_date, invoiced: a.crac_date && a.invoice_no ? a.invoice_date || a.crac_date : null, paid: a.paid_on, closed: null };
  // A contract closed early (e.g. cancelled) shows the steps it never reached as skipped, not done.
  const closed = a.status === 'closed';
  const reached = FLOW.indexOf(closed ? deriveStatus(a) : a.status);
  const at = closed ? FLOW.indexOf('closed') : reached;
  return html`<ol class="flow" aria-label="Contract progress">${FLOW.map((s, i) => {
    const cls = i === at ? 'current' : i <= reached || (!closed && i < at) ? 'done' : closed && i < at ? 'skipped' : '';
    return html`<li class="${cls}"${i === at ? raw(' aria-current="step"') : ''}><span class="flow-name">${AWARD_STATUS[s]}</span>${(i <= reached || i === at) && dates[s] ? html`<span class="flow-date">${fmtDate(dates[s])}</span>` : ''}</li>`;
  })}</ol>`;
}

function nextStepCard(ctx, a, today) {
  const url = `/contracts/${a.id}/update`;
  const due = a.invoice_paise ?? a.value_paise;
  if (a.status === 'closed') return card('Closed', form(ctx, `/contracts/${a.id}/reopen`, html`<p class="small">This contract is closed; it has no reminders.</p>${button('Reopen', { cls: 'btn small ghost' })}`));
  if (a.status === 'awarded')
    return card('Next: record delivery', form(ctx, url, html`${field('Delivered on', input('delivered_on', today, { type: 'date', required: true, max: today }))}${button('Save delivery', { cls: 'btn small' })}`));
  if (a.status === 'delivered')
    return card('Next: record the CRAC', form(ctx, url, html`${field('CRAC date', input('crac_date', today, { type: 'date', required: true, max: today }), { hint: `Payment falls due ${a.payment_days} days after this date.` })}${button('Save CRAC', { cls: 'btn small' })}`));
  if (a.status === 'crac')
    return card(
      'Next: record the bill',
      form(
        ctx,
        url,
        html`${field('Invoice / bill number', input('invoice_no', a.invoice_no || '', { required: true, max: 60 }))}${field('Invoice date', input('invoice_date', a.invoice_date || today, { type: 'date', max: today }))}${field('Invoice amount (₹)', input('invoice_amount', a.invoice_paise != null ? paiseToInput(a.invoice_paise) : a.value_paise != null ? paiseToInput(a.value_paise) : '', { inputmode: 'decimal' }))}${button('Save bill', { cls: 'btn small' })}`,
      ),
    );
  if (a.status === 'invoiced')
    return card(
      'Next: record the payment',
      form(
        ctx,
        url,
        html`${field('Payment received on', input('paid_on', today, { type: 'date', required: true, max: today, min: a.crac_date }))}${field('Amount received (₹)', input('paid_amount', due != null ? paiseToInput(due) : '', { inputmode: 'decimal' }))}${button('Save payment', { cls: 'btn small' })}`,
      ),
    );
  return card('Paid', form(ctx, `/contracts/${a.id}/close`, html`<p class="small">Close the contract when nothing is left to follow up (ePBG released, warranty over).</p>${button('Close contract', { cls: 'btn small ghost' })}`));
}

export function detail(ctx, { a, deadlines, today }) {
  const g = a.age;
  const due = a.invoice_paise ?? a.value_paise;
  const kv = (label, value) => html`<li><span>${label}</span><span>${value ?? '—'}</span></li>`;
  const d = (s) => (s ? fmtDate(s) : '—');
  return html`${pageHead(a.contract_no, {
    back: ['/contracts', tr(ctx, 'Contracts')],
    sub: html`<a href="/clients/${a.client_id}">${a.client_name}</a> · ${a.buyer || 'Buyer not set'} · ${statusBadge(ctx, a.status)}`,
    actions: html`${linkBtn(`/contracts/${a.id}/edit`, tr(ctx, 'Edit'), 'btn ghost')}${a.crac_date && !a.paid_on && a.status !== 'closed' ? linkBtn(`/contracts/${a.id}/grievance`, 'Payment delay help', g.paymentOverdueDays ? 'btn' : 'btn ghost') : ''}${linkBtn(`/invoices/new?client=${a.client_id}`, 'Bill this client', 'btn ghost')}`,
  })}
  ${g.paymentOverdueDays ? notice(html`<strong>Payment is ${plural(g.paymentOverdueDays, 'day')} overdue</strong> (due ${fmtDate(a.payment_due)}${g.outstanding != null ? html`, ${inr(g.outstanding)} pending` : ''}). <a href="/contracts/${a.id}/grievance">Draft a GeM incident and a CPGRAMS grievance</a>.`, 'error') : ''}
  ${g.deliveryLateDays ? notice(html`Delivery was due ${fmtDate(a.delivery_due)}: ${plural(g.deliveryLateDays, 'day')} late. Late delivery can attract liquidated damages under the contract.`, 'warn') : ''}
  ${g.shortPaid ? notice(html`The buyer paid ${inr(a.paid_paise)}, ${inr(g.shortPaid)} less than the bill. Check for deductions (TDS, liquidated damages) on the payment advice.`, 'warn') : ''}
  ${flow(a)}
  <div class="grid-side ct-layout">
    <div class="ct-next">${nextStepCard(ctx, a, today)}</div>
    <div class="ct-main">${card(
      tr(ctx, 'Contract'),
      html`<ul class="plain kv">
        ${kv('Client', html`<a href="/clients/${a.client_id}">${a.client_name}</a>`)}
        ${kv('Bid', a.bid_id ? html`<a href="/bids/${a.bid_id}">${a.bid_number || `Bid #${a.bid_id}`}</a>` : '—')}
        ${kv('Contract date', d(a.contract_date))}
        ${kv(tr(ctx, 'Buyer'), a.buyer)}
        ${kv('Buyer contact', a.buyer_contact)}
        ${kv('Contract value', a.value_paise != null ? inr(a.value_paise) : '—')}
        ${kv('Delivery due by', d(a.delivery_due))}
        ${kv('Delivered on', d(a.delivered_on))}
        ${kv('CRAC date', d(a.crac_date))}
        ${kv('Invoice / bill', a.invoice_no ? `${a.invoice_no}${a.invoice_date ? ` · ${fmtDate(a.invoice_date)}` : ''}${a.invoice_paise != null ? ` · ${inr(a.invoice_paise)}` : ''}` : '—')}
        ${kv('Payment terms', `${a.payment_days} days after CRAC`)}
        ${kv('Payment due', a.payment_due ? html`${fmtDate(a.payment_due)}${g.daysToPayment != null ? html` <span class="muted small">(${inDays(g.daysToPayment)})</span>` : ''}` : 'after CRAC')}
        ${kv('Payment received', a.paid_on ? `${fmtDate(a.paid_on)}${(a.paid_paise ?? due) != null ? ` · ${inr(a.paid_paise ?? due)}` : ''}` : '—')}
        ${kv('ePBG due by', d(a.epbg_due))}
      </ul>${a.notes ? html`<p class="small ct-notes">${a.notes}</p>` : ''}`,
    )}</div>
    <aside class="ct-side" aria-label="Reminders and actions">
      ${card(
        tr(ctx, 'Deadlines'),
        deadlines.length
          ? html`<ul class="plain">${deadlines.map((x) => html`<li>${x.title.split(':')[0]}: <strong>${fmtDate(x.due_at)}</strong>${x.done_at ? html` <span class="muted small">(done)</span>` : ''}</li>`)}</ul><p class="muted small">Reminders go out 7 days, 3 days and 1 day before.</p>`
          : html`<p class="muted small">No open reminders for this contract.</p>`,
      )}
      ${card(
        'Manage',
        html`${a.status !== 'closed' && a.status !== 'paid' ? html`<details class="add-box"><summary>Close without payment</summary>${form(ctx, `/contracts/${a.id}/close`, html`${field('Why', input('reason', '', { required: true, max: 300, placeholder: 'e.g. order cancelled by the buyer' }))}${button('Close contract', { cls: 'btn small ghost' })}`)}</details>` : ''}
        ${form(ctx, `/contracts/${a.id}/delete`, button('Delete this contract', { cls: 'btn small ghost danger' }), { confirm: 'Delete this contract and its reminders?' })}`,
      )}
    </aside>
  </div>`;
}

export function grievancePage(ctx, { a, drafts }) {
  const copyBlock = (label, text, rows = 14) => html`<div class="draft">
    <div class="row-between"><span class="label">${label}</span><button class="btn small" type="button" data-copy="${text}">Copy</button></div>
    <textarea class="draft-text" readonly rows="${rows}" aria-label="${label}">${text}</textarea>
  </div>`;
  const head = pageHead('Payment delay help', { back: [`/contracts/${a.id}`, a.contract_no], sub: html`${a.client_name} · ${a.buyer || ''}` });
  const what = notice(
    html`<strong>What this is:</strong> ready-to-copy drafts for (1) a <strong>GeM incident</strong> raised against the buyer for non-payment and (2) a <strong>CPGRAMS grievance</strong> (Centralised Public Grievance Redress and Monitoring System, pgportal.gov.in) to the buyer's ministry or department. These are complaints on the portal and to the government department. They are <strong>not a legal claim</strong>.`,
    'info',
  );
  const who = html`<p class="small">The seller files these from <strong>their own GeM login</strong> and <strong>their own CPGRAMS account</strong>. Nivida does not file anything and never needs the seller's password or OTP. Check every date and amount against the contract and the GeM order page before filing.</p>`;
  if (!drafts) return html`${head}${what}${notice('Record the CRAC date first. Payment falls due only after the consignee issues the CRAC.', 'warn')}${who}`;
  if (a.paid_on) return html`${head}${notice(html`This contract was paid on ${fmtDate(a.paid_on)}. There is nothing to raise.`, 'ok')}`;
  if (a.status === 'closed') return html`${head}${notice('This contract is closed. Reopen it if the payment is still pending.', 'info')}`;
  const g = drafts.age;
  return html`${head}${what}
  ${!g.paymentOverdueDays ? notice(html`Payment is not overdue yet: it is due on ${fmtDate(a.payment_due)}. Raise an incident only after the due date has passed.`, 'warn') : ''}
  ${g.paymentOverdueDays ? notice(html`Payment due ${fmtDate(a.payment_due)}: <strong>${plural(g.paymentOverdueDays, 'day')} overdue</strong>${drafts.amount != null ? html`, ${inr(drafts.amount)} pending` : ''}.`, 'error') : ''}
  ${who}
  ${card(
    '1. GeM incident against the buyer',
    html`<p class="small">From the seller's GeM account, raise an incident against the buyer for this contract (choose the payment-related category), paste the text below and note the incident number.</p>
    ${copyBlock('Subject', drafts.incident.subject, 2)}
    ${copyBlock('Description', drafts.incident.body, 18)}`,
  )}
  ${card(
    '2. CPGRAMS grievance',
    html`<p class="small">If the incident does not get the payment released, the seller can lodge a grievance on CPGRAMS (pgportal.gov.in) from their own account. Address it to the buyer's ministry or department: <strong>${drafts.cpgrams.ministry}</strong>. Fill in the GeM incident number before you submit.</p>
    ${copyBlock('Subject', drafts.cpgrams.subject, 2)}
    ${copyBlock('Grievance description', drafts.cpgrams.body, 16)}
    <p class="muted small">${drafts.cpgrams.body.length} characters. The portal limits the length of the description; shorten it if the portal asks.</p>`,
  )}`;
}

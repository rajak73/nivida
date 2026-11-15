// The firm's invoices to its clients: list, new invoice, printable white-label invoice, client statement.
import { html, raw, form, field, input, button, linkBtn, table, badge, card, stat, pageHead, notice, tabs, fmtDate, inr, tr } from './ui.js';
import { pct } from '../lib/money.js';
import { stateName } from '../lib/gstin.js';
import { STATUS_FILTERS, KIND_TITLE, MAX_LINES, rupeesInWords } from '../services/clientbilling.js';

const options = (pairs, selected) => pairs.map(([v, l]) => html`<option value="${v}"${String(v) === String(selected ?? '') ? raw(' selected') : ''}>${l}</option>`);

export function list(ctx, { rows, status, summary, clients, clientId, q }) {
  const href = (s) => {
    const p = new URLSearchParams();
    if (s !== 'all') p.set('status', s);
    if (clientId) p.set('client', String(clientId));
    if (q) p.set('q', q);
    const str = p.toString();
    return `/invoices${str ? `?${str}` : ''}`;
  };
  const csvHref = `/invoices.csv${status !== 'all' ? `?status=${status}` : ''}`;
  const body = rows.map((i) => [
    html`<a href="/invoices/${i.id}"><strong>${i.number}</strong></a>`,
    fmtDate(i.invoice_date),
    html`<a href="/clients/${i.client_id}/statement">${i.client_name}</a>`,
    html`<span class="${i.status === 'void' ? 'muted strike' : ''}">${inr(i.total_paise)}</span>`,
    html`${badge(ctx, i.status)}${i.status === 'paid' && i.paid_on ? html` <span class="muted small">${fmtDate(i.paid_on)}</span>` : ''}`,
  ]);
  return html`${pageHead(tr(ctx, 'Invoices'), {
    sub: 'Your fee invoices to your seller clients. Clients pay you directly by UPI or bank transfer; the money never passes through Nivida.',
    actions: html`${linkBtn('/invoices/new', tr(ctx, 'New invoice'))}${linkBtn(csvHref, tr(ctx, 'Export CSV'), 'btn ghost')}`,
  })}
  <div class="stats">
    ${stat('Unpaid invoices', summary.unpaid, { href: '/invoices?status=unpaid', tone: summary.unpaid ? 'warn' : '' })}
    ${stat('Unpaid amount', inr(summary.unpaidPaise), { href: '/invoices?status=unpaid' })}
    ${stat(`Billed in FY ${summary.fy}`, inr(summary.billedThisFyPaise))}
    ${stat(`Received in FY ${summary.fy}`, inr(summary.paidThisFyPaise))}
  </div>
  ${tabs(
    Object.entries(STATUS_FILTERS).map(([k, l]) => [k, l, href(k)]),
    status,
  )}
  <form method="get" action="/invoices" class="searchbar">
    ${status !== 'all' ? html`<input type="hidden" name="status" value="${status}">` : ''}
    <select name="client" aria-label="Client">${options([['', 'All clients'], ...clients.map((c) => [c.id, c.legal_name])], clientId || '')}</select>
    <input type="search" name="q" value="${q}" placeholder="Invoice number or client" aria-label="Search invoices">
    <button class="btn ghost" type="submit">${tr(ctx, 'Search')}</button>
  </form>
  ${table([tr(ctx, 'Number'), tr(ctx, 'Date'), tr(ctx, 'Client'), tr(ctx, 'Total'), tr(ctx, 'Status')], body, {
    empty: status === 'all' && !q && !clientId ? html`No invoices yet. <a href="/invoices/new">Bill a client for your fees</a>: GST is worked out for you and the invoice carries your own UPI QR code.` : html`No invoices match. <a href="/invoices">Show all invoices</a>`,
  })}`;
}

function regimeText(regime) {
  if (regime.kind === 'plain') return 'No GST: your firm has no GSTIN in Settings, so this will be an "Invoice" without tax.';
  if (regime.kind === 'bos') return 'No GST: your GST rate on fees is 0%, so this will be a "Bill of Supply".';
  const half = pct(regime.rateBp / 2);
  return regime.interState
    ? `Tax Invoice with IGST ${pct(regime.rateBp)}: the client is in ${stateName(regime.clientState)}, outside your state (${stateName(regime.firmState)}).`
    : `Tax Invoice with CGST ${half} + SGST ${half}: the client is in your state (${stateName(regime.firmState)}).`;
}

export function newPage(ctx, { clients, client = null, bids = [], regime = null, regimeError = null, firm, values = {}, error = null, today }) {
  const head = pageHead('New invoice', { back: ['/invoices', 'Invoices'], sub: 'Bill a seller client for your consulting fees. Numbers run in order per financial year and are never reused.' });
  if (!client)
    return html`${head}${error ? notice(error, 'error') : ''}
    ${card(
      'Who are you billing?',
      clients.length
        ? html`<form method="get" action="/invoices/new" class="form">${field('Client', html`<select name="client" required>${options([['', 'Choose…'], ...clients.map((c) => [c.id, c.legal_name])], '')}</select>`)}${button('Continue')}</form>`
        : html`<p>Add a client first.</p>${linkBtn('/clients/new', tr(ctx, 'Add client'))}`,
    )}`;
  const desc = [].concat(values.description ?? []);
  const amt = [].concat(values.amount ?? []);
  const bid = [].concat(values.bid_id ?? []);
  const n = Math.min(MAX_LINES, Math.max(5, desc.length + 2));
  const bidOpts = [['', 'No bid'], ...bids.map((b) => [b.id, `${b.bid_number || `Bid #${b.id}`}${b.title ? ` · ${b.title.slice(0, 40)}` : ''}`])];
  const rows = Array.from({ length: n }, (_, i) => [
    input('description[]', desc[i] || '', { max: 200, placeholder: i === 0 ? 'e.g. Bid preparation and submission fee' : '', label: `Description, line ${i + 1}` }),
    input('amount[]', amt[i] || '', { inputmode: 'decimal', placeholder: '₹', label: `Amount in rupees before GST, line ${i + 1}` }),
    html`<select name="bid_id[]" aria-label="Bid for line ${i + 1}">${options(bidOpts, bid[i] || '')}</select>`,
  ]);
  const warnings = [
    !firm.legal_name || !firm.address ? html`Add your firm's legal name and address in <a href="/settings">Settings</a>; they are printed on the invoice.` : null,
    !firm.upi_vpa ? html`Add your UPI ID in <a href="/settings">Settings</a> to print a UPI QR code so the client can pay you directly.` : null,
  ].filter(Boolean);
  return html`${head}
  ${error ? notice(error, 'error') : ''}
  ${warnings.map((w) => notice(w, 'warn'))}
  ${regimeError ? notice(html`${regimeError} <a href="/clients/${client.id}/edit">Edit the client</a>.`, 'error') : regime ? notice(regimeText(regime), 'info') : ''}
  ${form(
    ctx,
    '/invoices/new',
    html`<input type="hidden" name="client_id" value="${client.id}">
    <div class="grid2">
      ${field('Bill to', html`<input type="text" value="${client.legal_name}${client.gstin ? ` · ${client.gstin}` : ''}" disabled>`, { hint: html`<a href="/invoices/new">Choose another client</a>` })}
      ${field('Invoice date', input('invoice_date', values.invoice_date || today, { type: 'date', required: true, max: today }))}
    </div>
    ${table(['Description', 'Amount (₹, before GST)', 'Bid (optional)'], rows, { cls: 'table inv-form-lines' })}
    <p class="muted small">Leave unused lines empty. GST is added per line at the rate in your Settings (SAC ${firm.sac_code}).</p>
    ${button('Create invoice')}`,
  )}`;
}

export function invoicePage(ctx, { inv, doc, qr, today }) {
  const s = doc.seller;
  const b = doc.buyer;
  const tax = doc.kind === 'tax';
  const half = pct(doc.rateBp / 2);
  const cols = ['#', 'Description', ...(doc.kind !== 'plain' ? ['SAC'] : []), 'Amount', ...(tax ? (doc.interState ? [`IGST ${pct(doc.rateBp)}`] : [`CGST ${half}`, `${doc.sgstName} ${half}`]) : []), ...(tax ? ['Total'] : [])];
  const lineRows = doc.lines.map((l, i) => {
    const total = l.amount_paise + (l.cgst_paise || 0) + (l.sgst_paise || 0) + (l.igst_paise || 0);
    return html`<tr><td>${i + 1}</td><td>${l.description}${l.bid_number ? html`<div class="r-small">Bid ${l.bid_number}</div>` : ''}</td>${doc.kind !== 'plain' ? html`<td>${doc.sac}</td>` : ''}<td class="num">${inr(l.amount_paise)}</td>${
      tax ? (doc.interState ? html`<td class="num">${inr(l.igst_paise || 0)}</td>` : html`<td class="num">${inr(l.cgst_paise || 0)}</td><td class="num">${inr(l.sgst_paise || 0)}</td>`) : ''
    }${tax ? html`<td class="num">${inr(total)}</td>` : ''}</tr>`;
  });
  const actions = html`<div class="r-actions no-print">
    <a href="/invoices">← Invoices</a>
    <button class="btn small" type="button" data-print>Print / save as PDF</button>
    <a class="btn small ghost" href="/clients/${inv.client_id}/statement">Client statement</a>
    ${
      inv.status === 'unpaid'
        ? html`<details class="add-box"><summary>Mark paid</summary>${form(ctx, `/invoices/${inv.id}/paid`, html`${field('Received on', input('paid_on', today, { type: 'date', required: true, max: today, min: inv.invoice_date }))}${field('Reference (UTR / cheque no.)', input('paid_ref', '', { max: 80 }))}${button('Mark paid', { cls: 'btn small' })}`)}</details>
        <details class="add-box"><summary>Void</summary>${form(ctx, `/invoices/${inv.id}/void`, html`${field('Reason', input('reason', '', { required: true, max: 300, placeholder: 'e.g. wrong amount, re-issued' }))}${button('Void invoice', { cls: 'btn small ghost danger' })}<p class="muted small">A void invoice keeps its number.</p>`, { confirm: 'Void this invoice? It keeps its number and cannot be paid.' })}</details>`
        : ''
    }
    ${inv.status === 'paid' ? form(ctx, `/invoices/${inv.id}/unpaid`, button('Mark unpaid', { cls: 'btn small ghost' }), { cls: 'inline', confirm: 'Remove the payment from this invoice?' }) : ''}
    ${!doc.firm.upi_vpa && inv.status === 'unpaid' ? html`<span class="muted small">Add your UPI ID in <a href="/settings">Settings</a> to print a UPI QR code.</span>` : ''}
    <span class="muted small">Payments go straight to your own UPI ID or bank account; this service never handles the money.</span>
  </div>`;
  return html`<div class="inv">
  ${actions}
  <header class="inv-head">
    <div class="inv-from">
      <div class="r-firm">${s.legal_name || s.name}</div>
      ${s.legal_name && s.name && s.legal_name !== s.name ? html`<div class="r-small">${s.name}</div>` : ''}
      ${s.address ? html`<div class="r-small inv-address">${s.address}</div>` : ''}
      ${doc.kind !== 'plain' && s.gstin ? html`<div class="r-small">GSTIN: <strong>${s.gstin}</strong>${s.state_code ? ` · State: ${stateName(s.state_code)} (${s.state_code})` : ''}</div>` : ''}
      ${s.phone || s.email ? html`<div class="r-small">${[s.phone, s.email].filter(Boolean).join(' · ')}</div>` : ''}
    </div>
    <div class="inv-meta">
      <h1 class="inv-title">${doc.title}</h1>
      <table class="r-meta">
        <tr><th>Invoice no.</th><td><strong>${inv.number}</strong></td></tr>
        <tr><th>Date</th><td>${fmtDate(inv.invoice_date)}</td></tr>
        ${doc.placeOfSupply && doc.kind === 'tax' ? html`<tr><th>Place of supply</th><td>${doc.placeOfSupply}</td></tr>` : ''}
      </table>
    </div>
  </header>
  ${inv.status === 'paid' ? html`<p class="inv-stamp paid">PAID on ${fmtDate(inv.paid_on)}${inv.paid_ref ? ` · Ref. ${inv.paid_ref}` : ''}</p>` : ''}
  ${inv.status === 'void' ? html`<p class="inv-stamp void">VOID${doc.voided?.reason ? ` — ${doc.voided.reason}` : ''}</p>` : ''}
  <section class="inv-to">
    <h2>Bill to</h2>
    <div><strong>${b.legal_name}</strong></div>
    ${b.gstin ? html`<div class="r-small">GSTIN: ${b.gstin}</div>` : ''}
    ${b.state_code ? html`<div class="r-small">State: ${stateName(b.state_code)} (${b.state_code})</div>` : ''}
  </section>
  <div class="table-wrap"><table class="r-table inv-lines">
    <thead><tr>${cols.map((c, i) => html`<th class="${i >= (doc.kind !== 'plain' ? 3 : 2) ? 'num' : ''}">${c}</th>`)}</tr></thead>
    <tbody>${lineRows}</tbody>
  </table></div>
  <table class="inv-totals">
    <tr><th>${tax ? 'Taxable value' : 'Amount'}</th><td class="num">${inr(inv.taxable_paise)}</td></tr>
    ${tax && !doc.interState ? html`<tr><th>CGST @ ${half}</th><td class="num">${inr(inv.cgst_paise)}</td></tr><tr><th>${doc.sgstName} @ ${half}</th><td class="num">${inr(inv.sgst_paise)}</td></tr>` : ''}
    ${tax && doc.interState ? html`<tr><th>IGST @ ${pct(doc.rateBp)}</th><td class="num">${inr(inv.igst_paise)}</td></tr>` : ''}
    <tr class="inv-grand"><th>Total</th><td class="num">${inr(inv.total_paise)}</td></tr>
  </table>
  <p class="inv-words">${rupeesInWords(inv.total_paise)}</p>
  ${doc.kind === 'bos' ? html`<p class="r-small">Bill of Supply: no GST is charged on this supply.</p>` : ''}
  ${doc.kind === 'plain' ? html`<p class="r-small">The supplier is not registered under GST; no GST is charged.</p>` : ''}
  ${
    qr
      ? html`<section class="inv-pay">
    ${raw(qr)}
    <div>
      <div><strong>Pay by UPI</strong></div>
      <div class="r-small">Scan with any UPI app to pay <strong>${inr(inv.total_paise)}</strong> to ${s.legal_name || s.name}.</div>
      <div class="r-small">UPI ID: <strong>${doc.firm.upi_vpa}</strong> · Note: ${inv.number}</div>
      <div class="r-small no-print"><a href="${doc.upi}">Open in a UPI app</a></div>
    </div>
  </section>`
      : ''
  }
  <footer class="r-foot">Computer-generated ${KIND_TITLE[doc.kind].toLowerCase()}.${s.email || s.phone ? ` Questions: ${[s.email, s.phone].filter(Boolean).join(', ')}.` : ''}</footer>
</div>`;
}

export function statementPage(ctx, { st, firm, today }) {
  const c = st.client;
  const rows = st.entries.map((e) => {
    const no = html`<a href="/invoices/${e.invoice.id}">${e.invoice.number}</a>`;
    const what =
      e.kind === 'payment'
        ? html`Payment received for ${no}${e.invoice.paid_ref ? ` · Ref. ${e.invoice.paid_ref}` : ''}`
        : e.kind === 'void'
          ? html`<span class="muted">Invoice ${no} (void, ${inr(e.invoice.total_paise)} not counted)</span>`
          : html`Invoice ${no}`;
    return html`<tr><td>${fmtDate(e.date)}</td><td>${what}</td><td class="num">${e.debit ? inr(e.debit) : ''}</td><td class="num">${e.credit ? inr(e.credit) : ''}</td><td class="num">${inr(e.balance)}</td></tr>`;
  });
  return html`<div class="inv">
  <div class="r-actions no-print">
    <a href="/invoices?client=${c.id}">← Invoices</a>
    <button class="btn small" type="button" data-print>Print / save as PDF</button>
    <a class="btn small ghost" href="/invoices/new?client=${c.id}">New invoice</a>
  </div>
  <header class="inv-head">
    <div class="inv-from">
      <div class="r-firm">${firm.legal_name || firm.name}</div>
      ${firm.address ? html`<div class="r-small inv-address">${firm.address}</div>` : ''}
      ${firm.gstin ? html`<div class="r-small">GSTIN: ${firm.gstin}</div>` : ''}
    </div>
    <div class="inv-meta"><h1 class="inv-title">Statement of account</h1><div class="r-small">As on ${fmtDate(today)}</div></div>
  </header>
  <section class="inv-to"><h2>Client</h2><div><strong>${c.legal_name}</strong></div>${c.gstin ? html`<div class="r-small">GSTIN: ${c.gstin}</div>` : ''}</section>
  ${
    rows.length
      ? html`<div class="table-wrap"><table class="r-table inv-lines"><thead><tr><th>Date</th><th>Particulars</th><th class="num">Billed</th><th class="num">Received</th><th class="num">Balance</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : html`<p class="muted">No invoices for this client yet.</p>`
  }
  <table class="inv-totals">
    <tr><th>Total billed</th><td class="num">${inr(st.billed)}</td></tr>
    <tr><th>Total received</th><td class="num">${inr(st.received)}</td></tr>
    <tr class="inv-grand"><th>Outstanding</th><td class="num">${inr(st.outstanding)}</td></tr>
  </table>
  ${firm.upi_vpa && st.outstanding > 0 ? html`<p class="r-small">Pay by UPI to <strong>${firm.upi_vpa}</strong> (${firm.legal_name || firm.name}), quoting the invoice number.</p>` : ''}
</div>`;
}

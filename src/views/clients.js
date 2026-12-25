import { html, raw, form, field, input, textarea, select, checkbox, button, linkBtn, table, badge, card, pageHead, notice, tabs, fmtDate, inr, tr, daysFromToday, dueText } from './ui.js';
import { STATE_OPTIONS, stateName } from '../lib/gstin.js';
import { DOC_TYPES, docLabel } from '../extract/taxonomy.js';
import { MSE_CLASSES, BIZ_TYPES, fyLabel } from '../services/clients.js';
import { STAGES } from '../services/bids.js';
import { lastFinancialYears } from '../services/checks.js';
import { maskPhone } from '../services/consent.js';
import { IMPORT_COLUMNS } from '../services/vault.js';

// Arrays, not objects: state codes look like numbers, and an object would reorder them by code (Bihar first, "Choose…" in the middle).
const STATES = [['', 'Choose…'], ...STATE_OPTIONS.map((s) => [s.code, s.name])];
const STATE_PAIRS = STATE_OPTIONS.map((s) => [s.code, s.name]);
const LANGS = { en: 'English', hi: 'हिन्दी (Hindi)', gu: 'ગુજરાતી (Gujarati)' };

export function list(ctx, { clients, q, archived, usage }) {
  const rows = clients.map((c) => [
    html`<a href="/clients/${c.id}"><strong>${c.legal_name}</strong></a>${c.trade_name ? html`<div class="muted small">${c.trade_name}</div>` : ''}`,
    c.gstin || '—',
    html`${MSE_CLASSES[c.mse_class]} · ${BIZ_TYPES[c.biz_type]}`,
    c.vault_consent === 1
      ? badge(ctx, 'met', tr(ctx, 'Given'))
      : c.vault_consent === 0
        ? badge(ctx, 'missing', tr(ctx, 'Refused'))
        : c.consent_pending
          ? badge(ctx, 'todo', tr(ctx, 'Link sent'))
          : html`<a href="/clients/${c.id}" class="small">${tr(ctx, 'Send consent link')}</a>`,
    c.doc_count ? html`${String(c.doc_count)}${c.expired_docs ? html` ${badge(ctx, 'expired', `${c.expired_docs} ${tr(ctx, 'expired')}`)}` : ''}` : html`<a href="/clients/${c.id}?tab=documents" class="small">Add documents</a>`,
    c.next_expiry ? html`${fmtDate(c.next_expiry)}${daysFromToday(c.next_expiry) <= 45 ? html` ${badge(ctx, 'todo', tr(ctx, 'Expires soon'))}` : ''}` : '—',
  ]);
  const empty = archived
    ? 'No archived clients.'
    : q
      ? html`No client matches “${q}”. <a href="/clients">Show all clients</a>`
      : html`No clients yet. <a href="/clients/new">Add your first seller client</a>: their GSTIN, Udyam number and contact mobile are enough to start.`;
  return html`${pageHead(tr(ctx, 'Clients'), {
    sub: `${usage.clients} of ${usage.clientLimit} active clients on your plan.`,
    actions: html`${linkBtn('/clients/new', tr(ctx, 'Add client'))}${linkBtn('/clients/import', tr(ctx, 'Import documents (CSV)'), 'btn ghost')}`,
  })}
  <form method="get" action="/clients" class="searchbar"><input type="search" name="q" value="${q}" placeholder="Name or GSTIN" aria-label="Search clients">${archived ? html`<input type="hidden" name="archived" value="1">` : ''}<button class="btn ghost" type="submit">${tr(ctx, 'Search')}</button>
  <a href="${archived ? '/clients' : '/clients?archived=1'}" class="small">${archived ? tr(ctx, 'Show active clients') : tr(ctx, 'Show archived')}</a></form>
  ${table([tr(ctx, 'Seller'), 'GSTIN', tr(ctx, 'Type'), tr(ctx, 'Consent'), tr(ctx, 'Documents'), tr(ctx, 'Next expiry')], rows, { empty })}`;
}

export function clientForm(ctx, { client = {}, action, title, error = null }) {
  const c = client;
  const offices = new Set(String(c.office_states || '').split(',').filter(Boolean));
  return html`${pageHead(title, { back: c.id ? [`/clients/${c.id}`, c.legal_name] : ['/clients', tr(ctx, 'Clients')] })}
  ${error ? notice(error, 'error') : ''}
  ${form(
    ctx,
    action,
    html`<div class="grid2">
    ${field('Legal name (as on GST)', input('legal_name', c.legal_name, { required: true, max: 160 }))}
    ${field('Trade name', input('trade_name', c.trade_name, { max: 160 }))}
    ${field('GSTIN', input('gstin', c.gstin, { max: 15, placeholder: '24ABCDE1234F1Z5' }), { hint: 'Sets the state and the masked PAN automatically.' })}
    ${field('PAN (only the last 4 characters are kept)', input('pan', '', { max: 10, placeholder: c.pan_masked || 'ABCDE1234F' }))}
    ${field('State', select('state_code', STATES, c.state_code || ''))}
    ${field('Udyam number', input('udyam_no', c.udyam_no, { max: 19, placeholder: 'UDYAM-GJ-01-0123456' }))}
    ${field('MSE class', select('mse_class', MSE_CLASSES, c.mse_class || 'none'), { hint: 'As on the Udyam certificate. Decides EMD and turnover relaxations.' })}
    ${field('Business type', select('biz_type', BIZ_TYPES, c.biz_type || 'service'), { hint: 'Traders do not get the MSE EMD exemption.' })}
    ${field('DPIIT startup number', input('dpiit_no', c.dpiit_no, { max: 12, placeholder: 'DIPP12345' }))}
    ${field('Incorporated on', input('incorporated_on', c.incorporated_on, { type: 'date' }), { hint: 'For the turnover rule for firms younger than 3 years.' })}
    ${field('Contact person', input('contact_name', c.contact_name, { max: 80 }))}
    ${field('Contact mobile', input('contact_phone', c.contact_phone, { type: 'tel', max: 14 }), { hint: 'Consent OTPs go to this number.' })}
    ${field('Contact email', input('contact_email', c.contact_email, { type: 'email', max: 254 }))}
    ${field('Report language', select('lang', LANGS, c.lang || 'en'))}
    </div>
    ${checkbox('is_oem', 'This seller is the OEM (manufacturer) of the products it offers', !!c.is_oem)}
    ${field('States with an office or service centre', select('office_states', STATE_PAIRS, [...offices], { multiple: true, size: 6 }), { hint: 'On a computer, hold Ctrl (⌘ on a Mac) to choose several. Used for "office in the state" clauses.' })}
    ${field('Product / service categories', input('categories', c.categories, { max: 300, placeholder: 'e.g. office furniture, AMC of computers' }), { hint: 'Separate with commas. Bids for these items are matched to this client.' })}
    ${field('Notes', textarea('notes', c.notes, { rows: 3, max: 2000 }), { hint: 'Never store portal passwords or OTPs here.' })}
    ${button(tr(ctx, 'Save'))}`,
  )}`;
}

function consentCard(ctx, client, consent, consentLink) {
  const st = (p) =>
    consent[p]?.granted ? badge(ctx, 'met', 'Given') : consent[p] ? badge(ctx, 'missing', 'Not given') : consentLink ? badge(ctx, 'todo', 'Link sent, waiting') : badge(ctx, 'todo', 'Not asked');
  const waText = consentLink ? `Please confirm consent so we can keep your bid documents safely: ${consentLink}` : '';
  const sendForm = (label) =>
    form(ctx, `/clients/${client.id}/consent`, html`${field('Seller mobile for the OTP', input('phone', client.contact_phone, { type: 'tel', max: 14, required: true, inputmode: 'tel' }), { hint: "The seller's own number, not your team's." })}${button(label, { cls: 'btn small' })}`);
  return card(
    tr(ctx, 'Consent'),
    html`<p class="small">Sellers confirm by OTP on their own phone. Until the vault consent is given you can keep the profile but not documents.</p>
    <ul class="plain kv"><li><span>Document vault</span>${st('vault')}</li><li><span>WhatsApp reminders</span>${st('whatsapp')}</li><li><span>Price memory</span>${st('price_memory')}</li></ul>
    ${consent.vault?.at ? html`<p class="muted small">Last confirmed ${fmtDate(consent.vault.at)} from ${maskPhone(consent.vault.phone)}.</p>` : ''}
    ${
      consentLink
        ? html`<p class="small"><strong>Next:</strong> send this link to the seller. They open it on their phone and confirm with the OTP.</p>
           <div class="copy-box"><code>${consentLink}</code><button class="btn small" type="button" data-copy="${consentLink}">Copy</button>
           <a class="btn small ghost" href="https://wa.me/${client.contact_phone ? `91${client.contact_phone}` : ''}?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener">Share on WhatsApp</a></div>
           <p class="muted small">Share it from your own phone. The link is valid for 7 days.</p>`
        : consent.vault?.granted
          ? html`<details class="add-box"><summary>Ask again (to add WhatsApp or price memory)</summary>${sendForm('Send a new consent link')}</details>`
          : sendForm(tr(ctx, 'Send consent link'))
    }`,
  );
}

export function detail(ctx, { client, tab, consent, consentLink, documents, turnover, experience, bids, matchingBids = [], invoices = [] }) {
  const base = `/clients/${client.id}`;
  const owner = ctx.actor?.user?.role === 'owner';
  const head = pageHead(client.legal_name, {
    back: ['/clients', tr(ctx, 'Clients')],
    sub: html`${client.gstin || 'No GSTIN'} · ${MSE_CLASSES[client.mse_class]}${client.udyam_no ? ` (${client.udyam_no})` : ''} · ${BIZ_TYPES[client.biz_type]}${client.is_oem && client.biz_type !== 'manufacturer' ? ' · OEM' : ''}${client.archived_at ? html` · <span class="badge muted">Archived</span>` : ''}`,
    actions: html`${linkBtn(`${base}/edit`, tr(ctx, 'Edit'), 'btn ghost')}${linkBtn(`${base}/export`, tr(ctx, 'Export data'), 'btn ghost')}`,
  });
  const t = tabs(
    [
      ['overview', tr(ctx, 'Overview'), base],
      ['documents', `${tr(ctx, 'Documents')} (${documents.length})`, `${base}?tab=documents`],
      ['track', tr(ctx, 'Turnover & experience'), `${base}?tab=track`],
      ['bids', `${tr(ctx, 'Bids')} (${bids.length}${matchingBids.length ? ` + ${matchingBids.length} ${tr(ctx, 'matching')}` : ''})`, `${base}?tab=bids`],
    ],
    tab,
  );
  // The one thing to do next on this client, so a new consultant never has to guess.
  const next = !consent.vault?.granted
    ? consentLink
      ? null
      : notice(html`<strong>Next:</strong> send ${client.legal_name} the consent link (below). You can add their documents once they confirm by OTP.`, 'info')
    : !documents.length
      ? notice(html`<strong>Next:</strong> <a href="${base}?tab=documents">add their documents</a> (GST, Udyam, ISO, turnover certificate…), then <a href="/bids">check them against a bid</a>.`, 'info')
      : null;
  let body;
  if (tab === 'documents') body = documentsTab(ctx, client, documents, consent);
  else if (tab === 'track') body = trackTab(ctx, client, turnover, experience, documents);
  else if (tab === 'bids') body = bidsTab(ctx, client, bids, matchingBids);
  else
    body = html`${next || ''}<div class="grid2">
      ${consentCard(ctx, client, consent, consentLink)}
      ${card(
        tr(ctx, 'Profile'),
        html`<ul class="plain kv">
        <li><span>State</span><span>${client.state_code ? stateName(client.state_code) : '—'}</span></li>
        <li><span>Offices / service centres</span><span>${String(client.office_states || '').split(',').filter(Boolean).map(stateName).join(', ') || '—'}</span></li>
        <li><span>PAN</span><span>${client.pan_masked || '—'}</span></li>
        <li><span>DPIIT</span><span>${client.dpiit_no || '—'}</span></li>
        <li><span>Contact</span><span>${[client.contact_name, client.contact_phone, client.contact_email].filter(Boolean).join(' · ') || '—'}</span></li>
        <li><span>Categories</span><span>${client.categories || '—'}</span></li>
        <li><span>Report language</span><span>${LANGS[client.lang]}</span></li>
        </ul>${client.notes ? html`<p class="small">${client.notes}</p>` : ''}`,
        { actions: html`<a href="${base}/edit" class="small">${tr(ctx, 'Edit')}</a>` },
      )}
      ${card(
        tr(ctx, 'Danger zone'),
        html`<div class="row-actions">${form(ctx, `${base}/${client.archived_at ? 'restore' : 'archive'}`, button(client.archived_at ? tr(ctx, 'Restore client') : tr(ctx, 'Archive'), { cls: 'btn ghost' }), { cls: 'inline' })}
        ${owner ? form(ctx, `${base}/erase`, html`${button('Erase all data for this client', { cls: 'btn danger' })}`, { cls: 'inline', confirm: 'Delete this client, all documents and files permanently? Invoices you issued are kept.' }) : ''}</div>
        <p class="muted small">Archive a client you no longer work with: it frees a place on your plan and keeps the data. ${owner ? 'Erase when the seller asks you to delete their data (DPDP).' : 'Only the firm owner can erase a client’s data.'}</p>`,
      )}
    </div>`;
  return html`${head}${t}${body}`;
}

function documentsTab(ctx, client, documents, consent) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = documents.map((d) => [
    html`<strong>${d.title}</strong><div class="muted small">${docLabel(d.doc_type)}${d.meta?.oem ? ` · OEM: ${d.meta.oem}` : ''}${d.ref_no ? ` · ${d.ref_no}` : ''}</div>`,
    d.issued_on ? fmtDate(d.issued_on) : '—',
    d.expires_on
      ? html`${fmtDate(d.expires_on)} ${d.expires_on < today ? badge(ctx, 'expired') : daysFromToday(d.expires_on) <= 45 ? badge(ctx, 'todo', tr(ctx, 'Expires soon')) : ''}`
      : html`<span class="muted">No expiry</span>`,
    d.file_id ? html`<a href="/documents/${d.id}/file" target="_blank" rel="noopener">${d.mime === 'application/pdf' ? 'Open PDF' : 'Open image'}</a>` : html`<a href="/documents/${d.id}/edit" class="small">Upload the file</a>`,
    html`<span class="row-links"><a href="/documents/${d.id}/edit">${tr(ctx, 'Edit')}</a>${form(ctx, `/documents/${d.id}/delete`, button(tr(ctx, 'Delete'), { cls: 'linklike danger' }), { cls: 'inline', confirm: 'Delete this document and its file?' })}</span>`,
  ]);
  if (!consent.vault?.granted)
    return html`${notice(html`<strong>No vault consent yet.</strong> Send ${client.legal_name} the consent link from the <a href="/clients/${client.id}">Overview</a> tab. Documents can be added once they confirm by OTP.`, 'warn')}`;
  return html`<div class="grid-side">
    <div>${table([tr(ctx, 'Document'), 'Issued', tr(ctx, 'Expires'), 'File', ''], rows, { empty: 'No documents yet. Add the first one with the form: GST and Udyam certificates are a good start.' })}</div>
    ${card(tr(ctx, 'Add document'), documentForm(ctx, `/clients/${client.id}/documents`, {}))}
  </div>`;
}

export function documentForm(ctx, action, d = {}, { submit = 'Save' } = {}) {
  const types = Object.fromEntries([['', 'Choose…'], ...Object.entries(DOC_TYPES).map(([k, v]) => [k, `${v.group}: ${v.label}`])]);
  return form(
    ctx,
    action,
    html`${field('Type', select('doc_type', types, d.doc_type || '', { required: true }))}
    ${field('Title', input('title', d.title, { max: 160, placeholder: 'e.g. ISO 9001:2015 — Bureau Veritas' }), { hint: 'Optional. The type is used if you leave it empty.' })}
    ${field('Certificate / reference number', input('ref_no', d.ref_no, { max: 80 }))}
    <div class="grid2">${field('Issued on', input('issued_on', d.issued_on, { type: 'date' }))}${field('Valid until', input('expires_on', d.expires_on, { type: 'date' }), { hint: 'Leave empty if it never expires. You get a reminder before this date.' })}</div>
    ${field('OEM (for authorisations)', input('oem', d.meta?.oem, { max: 80 }))}
    ${field('Products / scope', input('products', d.meta?.products, { max: 200 }))}
    ${field(d.file_id ? 'Replace file (PDF or image)' : 'File (PDF or image)', input('file', '', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp' }), { hint: 'Up to 20 MB. Mask Aadhaar numbers before uploading.' })}
    ${button(submit)}`,
    { multipart: true },
  );
}

function trackTab(ctx, client, turnover, experience, documents) {
  const fys = lastFinancialYears(new Date().toISOString(), 4).concat(lastFinancialYears(new Date().toISOString(), 4).length ? [] : []);
  const t = new Map(turnover.map((x) => [x.fy, x.amount_paise]));
  const expDocs = Object.fromEntries([['', 'No linked document'], ...documents.filter((d) => ['experience_certificate', 'work_order'].includes(d.doc_type)).map((d) => [d.id, d.title])]);
  return html`<div class="grid2">
  ${card(
    'Turnover (₹)',
    form(
      ctx,
      `/clients/${client.id}/turnover`,
      html`${fys.map((fy, i) => html`<input type="hidden" name="fy[]" value="${fy}">${field(`FY ${fy}`, input('amount[]', t.has(fy) ? String(t.get(fy) / 100) : '', { inputmode: 'decimal', placeholder: 'e.g. 5800000' }))}`)}
      <p class="muted small">Enter audited turnover in rupees. Bids use the average of the last 3 completed financial years.</p>${button(tr(ctx, 'Save'))}`,
    ),
  )}
  ${card(
    'Past orders (experience)',
    html`${table(
      ['Buyer', 'Period', 'Value', ''],
      experience.map((e) => [
        html`${e.buyer}${e.govt ? '' : html` <span class="muted small">(private)</span>`}${e.description ? html`<div class="muted small">${e.description}</div>` : ''}`,
        `${e.start_date ? fmtDate(e.start_date) : '?'} – ${e.end_date ? fmtDate(e.end_date) : 'ongoing'}`,
        e.value_paise ? inr(e.value_paise) : '—',
        form(ctx, `/clients/${client.id}/experience/${e.id}/delete`, button(tr(ctx, 'Delete'), { cls: 'linklike danger' }), { cls: 'inline' }),
      ]),
      { empty: 'No orders recorded yet.' },
    )}
    <details class="add-box"><summary>Add an order</summary>${form(
      ctx,
      `/clients/${client.id}/experience`,
      html`${field('Buyer (department / PSU / company)', input('buyer', '', { required: true, max: 160 }))}
      ${field('Buyer type', select('govt', [['1', 'Government / PSU buyer'], ['0', 'Private buyer']], '1'), { hint: 'Most GeM bids count only government and PSU orders.' })}
      ${field('What was supplied', input('description', '', { max: 300 }))}
      <div class="grid2">${field('From', input('start_date', '', { type: 'date', required: true }))}${field('To', input('end_date', '', { type: 'date' }))}</div>
      ${field('Order value (₹)', input('value', '', { inputmode: 'decimal' }))}
      ${field('Supporting document', select('document_id', expDocs, ''))}
      ${button('Add order')}`,
    )}</details>`,
  )}
  </div>`;
}

function bidsTab(ctx, client, bids, matching) {
  const fits = matching.length
    ? card(
        tr(ctx, 'Open bids matching this client'),
        html`<p class="muted small">By this client's categories: ${client.categories}</p>
        ${table(
          [tr(ctx, 'Bid'), tr(ctx, 'Closes'), tr(ctx, 'Matches'), ''],
          matching.map((b) => [
            html`<a href="/bids/${b.id}">${b.bid_number || `Bid #${b.id}`}</a><div class="muted small">${(b.title || '').slice(0, 120)}</div>`,
            dueText(b.bid_end_at),
            b.matched.join(', '),
            form(ctx, `/bids/${b.id}/clients`, html`<input type="hidden" name="client_ids[]" value="${client.id}">${button(tr(ctx, 'Check this client'), { cls: 'btn small' })}`, { cls: 'inline' }),
          ]),
        )}`,
      )
    : '';
  return html`${fits}${table(
    [tr(ctx, 'Bid'), tr(ctx, 'Closes'), tr(ctx, 'Verdict'), tr(ctx, 'Stage')],
    bids.map((b) => [
      html`<a href="/bids/${b.bid_id}/clients/${b.id}">${b.bid_number || `Bid #${b.bid_id}`}</a><div class="muted small">${(b.title || '').slice(0, 120)}</div>`,
      b.bid_end_at ? fmtDate(b.bid_end_at) : '—',
      b.verdict ? badge(ctx, b.verdict) : '—',
      STAGES[b.stage],
    ]),
    { empty: html`This client is not on any bid yet. Open a bid and use “${tr(ctx, 'Check all clients')}”. <a href="/bids">Go to bids</a>` },
  )}`;
}

export function importPage(ctx, { result = null } = {}) {
  return html`${pageHead('Import document details', { back: ['/clients', tr(ctx, 'Clients')], sub: 'Add certificate details (not files) for many clients at once, so expiry alerts and checks work straight away. Upload the files later.' })}
  ${
    result
      ? notice(html`Added ${result.added} document${result.added === 1 ? '' : 's'}.${result.errors.length ? html` ${result.errors.length} row(s) were skipped:<ul>${result.errors.slice(0, 50).map((e) => html`<li>Row ${e.row}: ${e.error}</li>`)}</ul>` : ''}`, result.errors.length ? 'warn' : 'ok')
      : ''
  }
  ${card(
    'CSV columns',
    html`<p><code>${IMPORT_COLUMNS.join(',')}</code></p>
    <p class="small">Match clients by <code>client_gstin</code> (or exact <code>client_name</code>). <code>doc_type</code> is one of the keys below (or its label). Dates as 2026-03-31 or 31-03-2026. Clients must have given vault consent.</p>
    <details><summary>Document type keys</summary><ul class="cols">${Object.entries(DOC_TYPES).map(([k, v]) => html`<li><code>${k}</code> — ${v.label}</li>`)}</ul></details>
    <p><a href="/clients/import/template.csv">Download a template</a></p>`,
  )}
  ${form(ctx, '/clients/import', html`${field('CSV file', input('file', '', { type: 'file', accept: '.csv,text/csv', required: true }))}${button('Import')}`, { multipart: true })}`;
}

export const IMPORT_TEMPLATE = `${IMPORT_COLUMNS.join(',')}\n24ABCDE1234F1Z5,,iso_9001,ISO 9001:2015 certificate,IN-QMS-1234,2024-04-01,2027-03-31\n,Shree Ganesh Enterprises,udyam_certificate,Udyam registration,UDYAM-GJ-01-0123456,2021-07-10,\n`;

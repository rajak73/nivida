import { html, raw, form, field, input, select, textarea, button, linkBtn, table, badge, card, pageHead, notice, tabs, fmtDate, fmtDateTime, dueText, inr, tr, cite, srOnly, isPast } from './ui.js';
import { STAGES } from '../services/bids.js';
import { VERDICT_LABEL } from '../services/checks.js';
import { FIELD_NAMES } from '../extract/diff.js';
import { config, featureOn } from '../config.js';
import { MAX_PDF_PAGES } from '../extract/pdftext.js';
import { MARKS, lineId, labelOf } from '../services/checklist.js';
import { coverageBlock } from './coverage.js';
import { FILE_KINDS } from '../extract/coverage.js';

const GROUPS = {
  eligibility: 'Eligibility',
  documents: 'Documents',
  emd: 'EMD',
  prepare: 'Prepare for this bid',
  actions: 'Actions and dates',
  review: 'Read and decide',
  info: 'Good to know',
  conditions: 'Contract conditions',
};
const GROUP_ORDER = Object.keys(GROUPS);

export function list(ctx, { bids, status, q }) {
  const labelMode = !featureOn('clientList');
  const lastCell = (b) =>
    labelMode
      ? html`${labelOf(b)}<div class="small">${b.mark_go || b.mark_no_go ? html`${b.mark_go ? badge(ctx, 'go', `${b.mark_go} ${tr(ctx, 'Go')}`) : ''} ${b.mark_no_go ? badge(ctx, 'no_go', `${b.mark_no_go} ${tr(ctx, 'No-go')}`) : ''}` : html`<a href="/bids/${b.id}">Not marked yet</a>`}</div>`
      : b.client_count
        ? html`${b.go_count ? badge(ctx, 'go', `${b.go_count} ${tr(ctx, 'Go')}`) : ''} ${b.check_count ? badge(ctx, 'check', `${b.check_count} ${tr(ctx, 'Check')}`) : ''} ${b.nogo_count ? badge(ctx, 'no_go', `${b.nogo_count} ${tr(ctx, 'No-go')}`) : ''}`
        : html`<a href="/bids/${b.id}" class="small">${tr(ctx, 'Check all clients')}</a>`;
  const rows = bids.map((b) => [
    html`<a href="/bids/${b.id}"><strong>${b.bid_number || `Bid #${b.id}`}</strong></a><div class="muted small">${(b.title || '').slice(0, 90)}</div>`,
    b.buyer || '—',
    dueText(b.bid_end_at),
    lastCell(b),
  ]);
  const empty = q
    ? html`No bid matches “${q}”.`
    : status === 'open'
      ? labelMode
        ? html`No open bids. <a href="/bids/new">Upload a bid PDF</a> you downloaded from GeM to get its checklist.`
        : html`No open bids. <a href="/bids/new">Upload a bid PDF</a> you downloaded from GeM to check your clients against it.`
      : status === 'closed'
        ? 'No closed bids yet. Bids move here when you set their status to Closed.'
        : 'No archived bids.';
  return html`${pageHead(tr(ctx, 'Bids'), { actions: linkBtn('/bids/new', tr(ctx, 'Upload a bid')) })}
  ${tabs(
    [
      ['open', tr(ctx, 'Open'), '/bids'],
      ['closed', tr(ctx, 'Closed'), '/bids?status=closed'],
      ['archived', tr(ctx, 'Archived'), '/bids?status=archived'],
    ],
    status,
  )}
  <form method="get" action="/bids" class="searchbar"><input type="hidden" name="status" value="${status}"><input type="search" name="q" value="${q}" placeholder="Bid number, item or buyer" aria-label="Search bids"><button class="btn ghost" type="submit">${tr(ctx, 'Search')}</button></form>
  ${table([tr(ctx, 'Bid number'), tr(ctx, 'Buyer'), tr(ctx, 'Bid closes'), labelMode ? 'Label and marks' : tr(ctx, 'Clients')], rows, { empty })}`;
}

const mb = (bytes) => Math.round(bytes / (1024 * 1024));
/** The size limits of an upload, in words. Shown wherever files are chosen. */
export const packLimits = () =>
  `Limits: each PDF up to ${mb(config.maxUploadBytes)} MB and ${MAX_PDF_PAGES} pages; up to ${config.pack.maxFiles} files and ${mb(config.pack.maxTotalBytes)} MB in one upload. Only PDF files are read. A scanned page is not read and is listed as such.`;

export function uploadPage(ctx, { usage, error = null }) {
  return html`${pageHead(tr(ctx, 'Upload a bid'), { back: ['/bids', tr(ctx, 'Bids')], sub: 'One bid pack is one bid: the main bid PDF you downloaded from GeM, the buyer’s attached files and any corrigendum. Upload them together, or add files later on the bid page. You get one checklist for the pack.' })}
  ${error ? notice(error, 'error') : ''}
  ${card(
    null,
    form(
      ctx,
      '/bids/new',
      html`${field('Main bid PDF', input('file', '', { type: 'file', accept: 'application/pdf', required: true }), { hint: 'The "Bid Document" PDF from the bid page on GeM.' })}
      ${field('Other files of this bid (optional)', input('others', '', { type: 'file', accept: 'application/pdf', multiple: true }), { hint: 'The buyer’s ATC file, specification, scope of work, and any corrigendum. Choose several files at once. The amended bid document of a corrigendum becomes a new version and you see what changed.' })}
      <p class="limits small" id="pack-limits">${packLimits()}</p>
      ${featureOn('clientList') ? '' : field('Label for this bid (optional)', input('label', '', { max: 60, placeholder: 'Client A' }), { hint: 'Any words that tell you whose bid this is, such as "Client A". No client details are needed. Leave it empty and the bid is labelled "Client A".' })}
      ${button('Read this bid pack', { cls: 'btn big' })}
      <p class="muted small">${usage.plan === 'trial' ? `Free trial: ${usage.used} of ${usage.included} bid packs used.` : `This month: ${usage.used} of ${usage.included} bid packs used${usage.overage ? `, ${usage.overage} extra at ${inr(usage.overagePaise)} each` : ''}.`} A pack counts once, however many files or corrigenda it has.</p>`,
      { multipart: true },
    ),
  )}`;
}

export function requirementList(ctx, reqs, { showConditions = false } = {}) {
  const groups = GROUP_ORDER.filter((g) => g !== 'conditions' || showConditions)
    .map((g) => [g, reqs.filter((r) => r.group === g)])
    .filter(([, items]) => items.length);
  return html`${groups.length && !showConditions ? html`<p class="legend small muted"><span class="must" aria-hidden="true">●</span> ${tr(ctx, 'Mandatory')} · <span class="opt" aria-hidden="true">○</span> ${tr(ctx, 'Optional')} or for information · Tap a page reference to read the clause.</p>` : ''}${groups.map(
    ([g, items]) => html`<section class="req-group" id="group-${g}"><h3>${GROUPS[g]} <span class="muted">(${items.length})</span></h3>
    <ul class="reqs">${items.map(
      (r) => html`<li class="req">
        <div class="req-title">${r.mandatory ? html`<span class="must" title="Mandatory" aria-hidden="true">●</span>${srOnly('Mandatory: ')}` : html`<span class="opt" title="Optional or informational" aria-hidden="true">○</span>${srOnly('Optional: ')}`} ${r.title}${r.confidence === 'low' ? html` <span class="badge warn" title="Nivida is not sure it read this clause correctly">Verify</span>` : ''}${r.source === 'ai' ? html` <span class="badge muted" title="Read by the AI pass">AI</span>` : ''}</div>
        ${r.detail ? html`<div class="req-detail">${r.detail}</div>` : ''}
        ${citeBlock(r.cites)}
      </li>`,
    )}</ul></section>`,
  )}`;
}

/** Page and clause references; tapping them shows the quoted clause text. */
function citeBlock(cites = []) {
  if (!cites.length) return '';
  return html`<details class="cites"><summary>${cites.map((c, i) => html`${i ? ' · ' : ''}${cite(c)}`)}</summary>${cites.map((c) => html`<blockquote><span class="cite-ref">${c.file ? `${c.file} · ` : ''}p.${c.page} · ${c.ref}</span>${c.quote}</blockquote>`)}</details>`;
}

function summaryFields(parsed) {
  const f = parsed.fields || {};
  const keys = ['bid_end', 'bid_open', 'offer_validity', 'item_category', 'total_quantity', 'contract_period', 'estimated_value', 'bidder_turnover', 'oem_turnover', 'experience_years', 'past_performance', 'mse_relaxation', 'startup_relaxation', 'emd_amount', 'epbg_percent', 'mii_compliance', 'mse_purchase_preference', 'ra_enabled', 'bid_type', 'evaluation_method', 'payment_timelines', 'inspection_required'];
  return html`<dl class="facts">${keys
    .filter((k) => f[k]?.value)
    .map((k) => html`<div><dt>${FIELD_NAMES[k] || label(k)}</dt><dd>${factValue(k, f[k].value)} <span class="cite">p.${f[k].page}</span></dd></div>`)}</dl>`;
}

const label = (k) => k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ');
/** Bid PDFs print amounts as bare rupees ("1482134") and units as "Lakh (s)"; show them the way consultants write them. */
function factValue(k, v) {
  const s = String(v).slice(0, 220);
  if (['emd_amount', 'estimated_value'].includes(k) && /^\d{1,13}(\.\d+)?$/.test(s.trim())) return inr(Math.round(Number(s) * 100));
  if (k === 'past_performance' && /^\d{1,3}$/.test(s.trim())) return `${s.trim()}% of the bid quantity`;
  return s.replace(/\s*\((s|S)\)/g, 's').replace(/Lakhs/g, 'lakh').replace(/Years/g, 'years').replace(/Year\b/g, 'year');
}

/** The four facts a consultant reads first, shown above everything else (also on a phone). */
function glance(ctx, bid, parsed) {
  const f = parsed.fields || {};
  const item = (k, l, v) => (v ? html`<div class="glance-item"><dt>${l}</dt><dd>${v}</dd></div>` : '');
  return html`<dl class="glance">
    ${item('end', tr(ctx, 'Bid closes'), bid.bid_end_at ? dueText(bid.bid_end_at) : f.bid_end?.value || '—')}
    ${item('emd', 'EMD', f.emd_amount?.value ? factValue('emd_amount', f.emd_amount.value) : /^no/i.test(f.emd_required?.value || '') ? 'Not required' : '')}
    ${item('turnover', 'Minimum turnover', f.bidder_turnover?.value ? factValue('bidder_turnover', f.bidder_turnover.value) : '')}
    ${item('experience', 'Experience', f.experience_years?.value ? factValue('experience_years', f.experience_years.value) : '')}
    ${item('ra', 'Reverse auction', f.ra_enabled?.value ? factValue('ra_enabled', f.ra_enabled.value) : '')}
  </dl>`;
}

function clientGap(ctx, c) {
  const ch = c.check;
  if (!ch) return html`<span class="muted small">—</span>`;
  if (ch.missing?.length)
    return html`<span class="small"><strong class="tone-bad">${ch.missing.length} missing:</strong> ${ch.missing.slice(0, 3).join('; ')}${ch.missing.length > 3 ? ` +${ch.missing.length - 3} more` : ''}</span>`;
  if (ch.counts?.review) return html`<span class="small">${ch.counts.review} to read and confirm</span>`;
  if (ch.todo?.length) return html`<span class="small">${ch.todo.length} to prepare</span>`;
  return html`<span class="muted small">Nothing missing</span>`;
}

/**
 * The checklist of a bid that has no client record (client list switched off): one list under a free-text label.
 * Every line starts at Check and cites its page; the user marks it Go or No-go after checking.
 */
function labelChecklist(ctx, bid, cl, coverage) {
  const base = `/bids/${bid.id}`;
  const markBadge = (m) => badge(ctx, m, tr(ctx, MARKS[m]));
  const line = (l) => html`<li class="check-item m-${l.mark}" id="${lineId(l.key)}">
      <div class="check-head">${markBadge(l.mark)} <strong>${l.title}</strong>${l.mandatory ? '' : html` <span class="muted small">(${tr(ctx, 'Optional').toLowerCase()})</span>`}${l.confidence === 'low' ? html` <span class="badge warn" title="This clause may not have been read correctly">Verify</span>` : ''}${l.source === 'ai' ? html` <span class="badge muted" title="Read by the AI model">AI</span>` : ''}</div>
      ${l.detail ? html`<div class="muted small">${l.detail}</div>` : ''}
      ${l.note ? html`<div class="small mark-note">${l.by && !l.auto ? `${l.by}: ` : ''}${l.note}</div>` : ''}
      ${citeBlock(l.cites)}
      ${l.locked ? html`<p class="small mark-note"><strong>This line stays at Check.</strong> It clears by itself when the file is uploaded and every page of it can be read. Use “Add files to this pack” on this page.</p>` : form(
        ctx,
        `${base}/marks`,
        html`<input type="hidden" name="req_key" value="${l.key}">${input('note', l.marked && !l.auto ? l.note : '', { max: 300, placeholder: 'Your note (optional, shown on the client note)', label: `Note on “${l.title}”` })}
        <span class="mark-buttons">${Object.entries(MARKS).map(([m, text]) => html`<button class="btn small ${l.marked && l.mark === m ? '' : 'ghost'}" type="submit" name="mark" value="${m}"${l.marked && l.mark === m ? raw(' aria-pressed="true"') : ''}>${text}</button>`)}</span>`,
        { cls: 'mark-form' },
      )}
    </li>`;
  const body = html`${coverageBlock(coverage, { level: 3 })}${form(ctx, `${base}/label`, html`${field('Label for this bid', input('label', bid.client_label || '', { max: 60, placeholder: 'Client A' }), { hint: 'Any words that tell you whose bid this is. No client details are needed.' })}${button(tr(ctx, 'Save'), { cls: 'btn small ghost' })}`, { cls: 'form label-form' })}
    <p class="legend small muted">Every line starts at <strong>Check</strong>, because this account holds no client papers to compare with. Read the cited page, then mark the line <strong>Go</strong> or <strong>No-go</strong>. Tap a page reference to read the clause.</p>
    <p class="check-summary">${markBadge(cl.mark)} <span class="small">${cl.counts.go} ${MARKS.go} · ${cl.counts.check} ${MARKS.check} · ${cl.counts.no_go} ${MARKS.no_go}</span></p>
    ${cl.sections.map(
      (x) => html`<section class="check-group" id="section-${x.id}"><h3>${x.title} <span class="muted">(${x.lines.length})</span> ${x.mark ? markBadge(x.mark) : ''}</h3>
      ${x.lines.length ? html`<ul class="checks">${x.lines.map(line)}</ul>` : html`<p class="muted small">Nothing was found for this section in the files that were read. That does not mean the bid asks for nothing here: read the bid document.</p>`}</section>`,
    )}
    ${cl.notes.length ? html`<section class="check-group" id="section-notes"><h3>Good to know <span class="muted">(${cl.notes.length})</span></h3><ul class="reqs">${cl.notes.map((r) => html`<li class="req"><div class="req-title">${r.title}</div>${r.detail ? html`<div class="req-detail">${r.detail}</div>` : ''}${citeBlock(r.cites)}</li>`)}</ul></section>` : ''}`;
  return card(`Checklist for ${cl.label}`, body, { actions: html`<a href="${base}/note" class="btn small">Client note</a> <a href="${base}?conditions=1#group-conditions" class="small">Show contract conditions</a>`, id: 'checklist' });
}

export function detail(ctx, { bid, doc, reqs, clients, allClients, conflict, versions, attachments, checklist = null, coverage = null }) {
  const parsed = doc.parsed;
  const base = `/bids/${bid.id}`;
  const onBid = new Set(clients.map((c) => c.client_id));
  // Clients whose categories match the bid's item come first, A-Z within a tie.
  const addable = allClients.filter((c) => !onBid.has(c.id)).sort((a, b) => b.matched.length - a.matched.length);
  const matching = addable.filter((c) => c.matched.length);
  const latest = versions[versions.length - 1];
  const clientRows = clients.map((c) => [
    html`<a href="${base}/clients/${c.id}"><strong>${c.legal_name}</strong></a>`,
    c.verdict ? badge(ctx, c.verdict, tr(ctx, VERDICT_LABEL[c.verdict])) : '—',
    clientGap(ctx, c),
    STAGES[c.stage],
    c.checked_version !== bid.current_version ? badge(ctx, 'todo', tr(ctx, 'Re-check')) : '',
  ]);
  const closedButOpen = bid.status === 'open' && isPast(bid.bid_end_at);
  const clientsBody = !allClients.length
    ? html`<p class="empty">You have no clients yet. <a href="/clients/new">Add a seller client</a>, then come back and check them against this bid.</p>`
    : html`${table([tr(ctx, 'Client'), tr(ctx, 'Verdict'), tr(ctx, 'Missing'), tr(ctx, 'Stage'), ''], clientRows, { empty: html`No clients checked yet. Press “${tr(ctx, 'Check all clients')}” to check every active client against this bid in one go.` })}
        <div class="row-actions">
          ${matching.length ? form(ctx, `${base}/clients`, html`${matching.map((c) => html`<input type="hidden" name="client_ids[]" value="${c.id}">`)}${button(`${tr(ctx, 'Check matching clients')} (${matching.length})`)}`, { cls: 'inline' }) : ''}
          ${form(ctx, `${base}/check-all`, button(tr(ctx, 'Check all clients'), { cls: clients.length || matching.length ? 'btn ghost' : 'btn' }), { cls: 'inline' })}
          ${addable.length ? html`<details class="add-box"><summary>${tr(ctx, 'Add clients')}</summary>${form(ctx, `${base}/clients`, html`${field('Choose clients', select('client_ids', addable.map((c) => [c.id, c.matched.length ? `${c.legal_name} (matches ${c.matched.join(', ')})` : c.legal_name]), [], { multiple: true, size: Math.min(8, addable.length) }), { hint: 'On a computer, hold Ctrl (⌘ on a Mac) to choose several.' })}${button(tr(ctx, 'Check these clients'), { cls: 'btn small' })}`)}</details>` : ''}
        </div>
        ${matching.length ? html`<p class="muted small">Matching by product / service categories: ${matching.map((c) => `${c.legal_name} (${c.matched.join(', ')})`).join(' · ')}</p>` : ''}`;
  return html`${pageHead(bid.bid_number || `Bid #${bid.id}`, {
    back: ['/bids', tr(ctx, 'Bids')],
    sub: html`${bid.title || ''}${bid.buyer ? html` · ${bid.buyer}` : ''}${bid.status !== 'open' ? html` · <span class="badge muted">${tr(ctx, bid.status === 'closed' ? 'Closed' : 'Archived')}</span>` : ''}`,
    actions: html`${linkBtn(`${base}/source`, tr(ctx, 'Open PDF'), 'btn ghost')}`,
  })}
  ${glance(ctx, bid, parsed)}
  ${notice(html`<strong>${tr(ctx, 'Verify before you submit')}.</strong> Nivida reads the bid automatically. Every item is cited to its page and clause — check the official document, attachments and any corrigendum before submitting.`, 'info')}
  ${closedButOpen ? notice(html`This bid closed on ${fmtDateTime(bid.bid_end_at)}. ${checklist ? 'When you are done with it,' : "Record each client's stage (submitted, won, lost), then"} ${form(ctx, `${base}/status`, html`<input type="hidden" name="status" value="closed">${button('move it to Closed', { cls: 'linklike' })}`, { cls: 'inline' })} so it leaves your open list.`, 'warn') : ''}
  ${(parsed.warnings || []).map((w) => notice(html`${w}${/attach|separate file/i.test(w) ? html` <a href="#pack-files">Add them to this pack</a>` : ''}`, 'warn'))}
  ${
    conflict.conflict
      ? notice(
          html`<strong>${conflict.clients.length} of your clients are on this bid</strong> (${conflict.clients.map((c) => c.legal_name).join(', ')}). They compete with each other: keep their prices and strategy separate and do not coordinate bids (Competition Act, 2002, s.3).
          ${conflict.ack ? html`<span class="muted small">Acknowledged by ${conflict.ack.user_name} on ${fmtDate(conflict.ack.created_at)}.</span>` : form(ctx, `${base}/conflict-ack`, button('I understand', { cls: 'btn small' }), { cls: 'inline' })}`,
          'warn',
        )
      : ''
  }
  <div class="grid-side">
    <div>
      ${
        checklist
          ? labelChecklist(ctx, bid, checklist, coverage)
          : html`${coverageBlock(coverage)}${card(`${tr(ctx, 'Clients on this bid')} (${clients.length})`, clientsBody)}
      ${card(`${tr(ctx, 'Requirements')} (${reqs.filter((r) => r.group !== 'conditions').length})`, requirementList(ctx, reqs), {
        actions: html`<a href="${base}?conditions=1#group-conditions" class="small">Show contract conditions</a>`,
      })}`
      }
    </div>
    <aside aria-label="Bid details and files">
      ${card(tr(ctx, 'Key facts'), summaryFields(parsed))}
      ${card(
        tr(ctx, 'Versions'),
        html`<ol class="versions">${versions.map((v) => html`<li>v${v.version_no} · ${fmtDate(v.created_at)}${v.changes ? html` · <a href="${base}/versions/${v.version_no}">${JSON.parse(v.changes).total} change(s)</a>` : ' · original'}</li>`)}</ol>
        ${latest?.changes ? html`<p class="small"><a href="${base}/versions/${latest.version_no}">${tr(ctx, 'What changed')} in v${latest.version_no} →</a></p>` : ''}
        ${form(ctx, `${base}/versions`, html`${field('Amended bid PDF (corrigendum)', input('file', '', { type: 'file', accept: 'application/pdf', required: true }), { hint: checklist ? 'Free. You see what changed, and your marks on lines that changed go back to Check.' : 'Free. You see what changed and every client is re-checked.' })}${button(tr(ctx, 'Upload corrigendum'), { cls: 'btn small' })}`, { multipart: true })}`,
      )}
      ${card(
        'Files in this pack',
        html`<p class="small muted">One pack is one bid: it counts once, however many files or corrigenda it has.</p>
        <ul class="plain pack-files">
          <li><strong>${coverage?.files[0]?.name || 'Main bid PDF'}</strong> <span class="muted small">(main bid PDF, ${doc.pages} pages${versions.length > 1 ? `, version ${bid.current_version}` : ''})</span></li>
          ${attachments.map(
            (a) => html`<li><strong>${a.name || a.file_name || a.label}</strong> <span class="muted small">(${a.pages} pages${a.parsed.scanned ? ', scanned — check by hand' : ''})</span>
            ${form(ctx, `${base}/files/${a.id}/kind`, html`${select('kind', Object.entries(FILE_KINDS).map(([k, v]) => [k, v.charAt(0).toUpperCase() + v.slice(1)]), a.kind, { label: `What ${a.name || a.label} is` })}${button(tr(ctx, 'Save'), { cls: 'btn small ghost' })}`, { cls: 'kind-form' })}</li>`,
          )}
        </ul>
        ${parsed.attachments?.length ? html`<p class="small">The bid refers to: ${parsed.attachments.join(', ')}</p>` : ''}
        ${form(ctx, `${base}/files`, html`${field('Add files to this pack', input('files', '', { type: 'file', accept: 'application/pdf', multiple: true, required: true }), { hint: 'The buyer’s ATC file, specification, scope of work or a corrigendum. Choose several at once. Free. The amended bid document of a corrigendum becomes a new version.' })}<p class="limits small">${packLimits()}</p>${button('Add to this pack', { cls: 'btn small' })}`, { multipart: true })}
        <details class="add-box"><summary>Add one file with your own label</summary>
        ${form(ctx, `${base}/attachments`, html`${field('Attachment PDF', input('file', '', { type: 'file', accept: 'application/pdf', required: true }), { hint: 'The buyer\'s ATC, scope of work or specification file. Free.' })}${field('What is this file?', select('kind', [['', 'Work it out from the name'], ...Object.entries(FILE_KINDS).map(([k, v]) => [k, v.charAt(0).toUpperCase() + v.slice(1)])], ''), { hint: 'The buyer’s special terms stay at Check until the buyer’s ATC file is uploaded and read.' })}${field('Label', input('label', '', { max: 120, placeholder: 'e.g. Buyer ATC document' }))}${button(tr(ctx, 'Upload attachment'), { cls: 'btn small' })}`, { multipart: true })}</details>`,
        { id: 'pack-files' },
      )}
      ${card(
        tr(ctx, 'Something wrong?'),
        form(
          ctx,
          `${base}/feedback`,
          html`${field('What is wrong', select('kind', [['missed', 'A requirement was missed'], ['wrong', 'A requirement is wrong'], ['other', 'Something else']], 'missed'))}${field('Details', textarea('note', '', { rows: 2, max: 1000, placeholder: 'e.g. ATC 4 asks for a NSIC certificate' }))}${button(tr(ctx, 'Send report'), { cls: 'btn small ghost' })}`,
        ),
      )}
      ${card(
        tr(ctx, 'Bid status'),
        html`${form(ctx, `${base}/status`, html`${field(tr(ctx, 'Status'), select('status', [['open', tr(ctx, 'Open')], ['closed', tr(ctx, 'Closed')], ['archived', tr(ctx, 'Archived')]], bid.status), { hint: 'Closed and archived bids leave the open list and the dashboard.' })}${button(tr(ctx, 'Save'), { cls: 'btn small ghost' })}`)}`,
      )}
    </aside>
  </div>`;
}

const SECTIONS = [
  ['missing', 'Missing or expired', ['missing', 'expired'], 'bad'],
  ['read', 'Read and confirm', ['review'], 'warn'],
  ['prepare', 'Prepare for this bid', ['todo'], 'warn'],
  ['ok', 'Already in place', ['met', 'exempt', 'na'], 'ok'],
  ['info', 'Good to know', ['info'], 'muted'],
];
const REPORT_LANG = { en: 'English', hi: 'हिन्दी', gu: 'ગુજરાતી' };

export function clientCheck(ctx, { bid, bc, client, documents, check, consentPrices, coverage = null }) {
  const base = `/bids/${bid.id}/clients/${bc.id}`;
  const items = check.items.filter((i) => i.group !== 'conditions');
  const docOptions = [['', 'No document'], ...documents.map((d) => [d.id, `${d.title}${d.expires_on ? ` (until ${d.expires_on})` : ''}`])];
  // Mandatory items first; only mandatory missing items block the bid, so they are what the count says.
  const sections = SECTIONS.map(([id, title, statuses, tone]) => {
    const list = items.filter((i) => statuses.includes(i.status)).sort((a, b) => Number(b.mandatory) - Number(a.mandatory));
    const must = list.filter((i) => i.mandatory).length;
    const count = id === 'missing' && must !== list.length ? `${must} + ${list.length - must} ${tr(ctx, 'Optional').toLowerCase()}` : String(list.length);
    const optionalOnly = id === 'missing' && !must;
    return { id, title, tone: optionalOnly ? 'muted' : tone, items: list, count, chip: id === 'missing' && must ? must : list.length };
  }).filter((x) => x.items.length);
  const item = (i) => html`<li class="check-item s-${i.status}">
          <div class="check-head">${badge(ctx, i.status)} <strong>${i.title}</strong>${i.mandatory ? '' : html` <span class="muted small">(${tr(ctx, 'Optional').toLowerCase()})</span>`}</div>
          ${i.reason && i.reason !== `Not in the vault: ${i.title}.` ? html`<div class="small">${i.reason}</div>` : ''}
          ${i.detail ? html`<div class="muted small">${i.detail}</div>` : ''}
          ${i.docs?.length ? html`<div class="small">Using: ${i.docs.map((d, k) => html`${k ? ', ' : ''}<a href="/documents/${d.id}/file" target="_blank" rel="noopener">${d.title}</a>${d.expires_on ? ` (until ${fmtDate(d.expires_on)})` : ''}`)}</div>` : ''}
          ${citeBlock(i.cites)}
          ${i.locked ? html`<p class="small"><strong>This line cannot be marked away.</strong> It clears by itself when the file is uploaded on the bid page and every page of it can be read.</p>` : html`<details class="override"><summary>${i.override ? tr(ctx, 'Change your override') : tr(ctx, 'Override: mark it yourself')}</summary>${form(
            ctx,
            `${base}/override`,
            html`<input type="hidden" name="req_key" value="${i.key}">${select('status', [['met', tr(ctx, 'Met')], ['missing', tr(ctx, 'Missing')], ['na', tr(ctx, 'Not applicable')], ...(i.override ? [['clear', 'Remove override']] : [])], i.override?.status || 'met', { label: `Mark “${i.title}” as` })}
            ${select('document_id', docOptions, '', { label: 'Document that covers it' })}${input('note', i.override?.note || '', { max: 300, placeholder: 'Why (shown in the audit log)', label: 'Why' })}${button(tr(ctx, 'Save'), { cls: 'btn small ghost' })}`,
          )}</details>`}
        </li>`;
  return html`${pageHead(client.legal_name, {
    back: [`/bids/${bid.id}`, bid.bid_number || `Bid #${bid.id}`],
    sub: html`${badge(ctx, check.verdict, tr(ctx, VERDICT_LABEL[check.verdict]))} checked against v${bc.checked_version} on ${fmtDateTime(bc.checked_at)} · ${tr(ctx, 'Bid closes')} ${dueText(bid.bid_end_at)}`,
    actions: html`${linkBtn(`${base}/report`, `${tr(ctx, 'Client report')} (${REPORT_LANG[client.lang] || client.lang})`, 'btn')}${linkBtn(`/clients/${client.id}?tab=documents`, tr(ctx, 'Client documents'), 'btn ghost')}`,
  })}
  <nav class="check-summary" aria-label="Checklist summary">${sections.map((x) => html`<a href="#${x.id}" class="sum-chip ${x.tone}"><strong>${x.chip}</strong> ${tr(ctx, x.title)}</a>`)}</nav>
  ${check.missing.length ? notice(html`<strong>${check.missing.length} required ${check.missing.length === 1 ? 'item is' : 'items are'} missing or expired</strong>, so this client cannot bid yet. Add them in the <a href="/clients/${client.id}?tab=documents">client's documents</a> (the check runs again by itself), or mark an item yourself with “${tr(ctx, 'Override')}” if you have it outside Nivida.`, 'error') : check.verdict === 'go' ? notice(html`<strong>Nothing required is missing.</strong> Prepare the items under “${tr(ctx, 'Prepare for this bid')}” and send the client their report.`, 'ok') : ''}
  <div class="grid-side">
    <div>${card(
      tr(ctx, 'Checklist'),
      html`${coverageBlock(coverage, { level: 3 })}${sections.map((x) => html`<section class="check-group" id="${x.id}"><h3>${tr(ctx, x.title)} <span class="muted">(${x.count})</span></h3><ul class="checks">${x.items.map(item)}</ul></section>`)}`,
    )}</div>
    <aside aria-label="Stage and result">
      ${card(
        tr(ctx, 'Stage'),
        form(ctx, `${base}/stage`, html`${select('stage', STAGES, bc.stage, { label: tr(ctx, 'Stage') })}${button(tr(ctx, 'Save'), { cls: 'btn small' })}${bc.stage === 'tech_rejected' && bc.rejected_at ? html`<p class="small">Representation window closes ${fmtDateTime(new Date(new Date(bc.rejected_at).getTime() + 48 * 3600000).toISOString())}.</p>` : ''}`),
      )}
      ${card(
        tr(ctx, 'Result'),
        form(
          ctx,
          `${base}/result`,
          html`<p class="muted small">Fill in after the bid opens.</p>${field('Rank (1 = L1)', input('rank', bc.result_rank ?? '', { type: 'number', min: 1, max: 999, inputmode: 'numeric' }))}
          ${consentPrices ? html`${field('L1 price (₹)', input('l1', bc.l1_price_paise != null ? String(bc.l1_price_paise / 100) : '', { inputmode: 'decimal' }))}${field('Our price (₹)', input('own', bc.own_price_paise != null ? String(bc.own_price_paise / 100) : '', { inputmode: 'decimal' }))}` : html`<p class="muted small">Prices are stored only after the seller allows price memory in their consent.</p>`}
          ${field('Note', input('note', bc.result_note || '', { max: 300 }))}${button(tr(ctx, 'Save'), { cls: 'btn small' })}`,
        ),
      )}
      ${bc.stage === 'won' ? card('Won the order?', html`<p class="small">Track delivery, CRAC and payment.</p>${linkBtn(`/contracts/new?bid_client=${bc.id}`, tr(ctx, 'Add contract'), 'btn small')}`) : ''}
      ${card('', form(ctx, `${base}/remove`, button('Remove from this bid', { cls: 'btn small ghost danger' }), { confirm: 'Remove this client from the bid?' }))}
    </aside>
  </div>`;
}

/** Shows only the words that changed in a long clause, with a little context around them. */
function wordDiff(from, to) {
  const A = String(from || '').split(/(\s+)/);
  const B = String(to || '').split(/(\s+)/);
  let i = 0;
  while (i < A.length && i < B.length && A[i] === B[i]) i++;
  let j = 0;
  while (j < A.length - i && j < B.length - i && A[A.length - 1 - j] === B[B.length - 1 - j]) j++;
  const pre = A.slice(0, i).join('');
  const del = A.slice(i, A.length - j).join('');
  const ins = B.slice(i, B.length - j).join('');
  const post = A.slice(A.length - j).join('');
  const head = pre.length > 160 ? `…${pre.slice(-140)}` : pre;
  const tail = post.length > 160 ? `${post.slice(0, 140)}…` : post;
  return html`${head}${del.trim() ? html`<del>${del}</del>` : ''}${ins.trim() ? html`<ins>${ins}</ins>` : ''}${tail}`;
}

export function versionDiff(ctx, { bid, version, diff, labelMode = false }) {
  return html`${pageHead(`${tr(ctx, 'What changed')} in v${version.version_no}`, {
    back: [`/bids/${bid.id}`, bid.bid_number],
    sub: `Uploaded ${fmtDateTime(version.created_at)}. ${labelMode ? 'Your marks on lines that changed went back to Check.' : 'Every client on this bid was re-checked.'}`,
    actions: html`${linkBtn(`/bids/${bid.id}`, labelMode ? 'Back to the checklist →' : `${tr(ctx, 'Clients on this bid')} →`, 'btn')}${linkBtn(`/bids/${bid.id}/source`, tr(ctx, 'Open PDF'), 'btn ghost')}`,
  })}
  ${diff.total ? notice(html`<del>Struck out</del> = removed, <ins>underlined</ins> = added. Read each change in the corrigendum PDF before you advise your clients.`, 'info') : notice('No differences in the fields and clauses Nivida reads. Read the corrigendum yourself to be sure.', 'warn')}
  ${diff.fields.length ? card('Bid details', table(['Field', 'Before', 'Now', 'Page'], diff.fields.map((f) => [f.label, html`<del>${f.from}</del>`, html`<ins>${f.to}</ins>`, f.page ? `p.${f.page}` : '']))) : ''}
  ${diff.requirements.added.length || diff.requirements.removed.length ? card('Requirements', html`${diff.requirements.added.map((r) => html`<p><ins>New: ${r.title}</ins></p>`)}${diff.requirements.removed.map((r) => html`<p><del>Removed: ${r.title}</del></p>`)}`) : ''}
  ${diff.atc.added.length ? card(`New ATC clauses (${diff.atc.added.length})`, html`<ul class="diff-list">${diff.atc.added.map((c) => html`<li><span class="cite">p.${c.page} · ATC ${c.no} ${c.category ? `(${c.category})` : ''}</span><br><ins>${c.text}</ins></li>`)}</ul>`) : ''}
  ${diff.atc.changed.length ? card(`Changed ATC clauses (${diff.atc.changed.length})`, html`<ul class="diff-list">${diff.atc.changed.map((c) => html`<li><span class="cite">p.${c.page} · ATC ${c.no}</span><br>${wordDiff(c.from, c.to)}<details class="cites"><summary>Full old and new text</summary><blockquote><span class="cite-ref">Before</span>${c.from}</blockquote><blockquote><span class="cite-ref">Now</span>${c.to}</blockquote></details></li>`)}</ul>`) : ''}
  ${diff.atc.removed.length ? card(`Removed ATC clauses (${diff.atc.removed.length})`, html`<ul class="diff-list">${diff.atc.removed.map((c) => html`<li><del>${c.text}</del></li>`)}</ul>`) : ''}
  ${diff.attachmentsAdded.length ? card('New attachments referred to', html`<p>${diff.attachmentsAdded.join(', ')}</p><p class="small"><a href="/bids/${bid.id}#pack-files">Add them to the pack on the bid page</a> so they are checked too.</p>`) : ''}`;
}

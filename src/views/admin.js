// Platform admin console (role 'admin', no firm). Admins see firms, billing and operations data, never sellers' vault files.
import { html, form, field, input, select, button, linkBtn, table, badge, card, stat, pageHead, notice, tabs, fmtDate, fmtDateTime, inr } from './ui.js';
import { config } from '../config.js';
import { stateName } from '../lib/gstin.js';
import { planStatusBadge, invoiceBadge, invoiceKind, markPaidForm, voidForm, invoiceDocument } from './billing.js';
import { monthLabel } from '../services/billing.js';

const planLabel = (k) => (config.plans[k] || { label: k }).label;
const PLAN_OPTIONS = Object.fromEntries(Object.entries(config.plans).map(([k, p]) => [k, p.label]));
const STATUS_LABEL = { active: 'Active', past_due: 'Payment overdue', suspended: 'Paused', cancelled: 'Cancelled' };
const KIND_LABEL = { missed: 'Missed requirement', wrong: 'Wrong requirement', other: 'Other' };

export function maskRecipient(channel, r) {
  const s = String(r || '');
  if (channel === 'email') {
    const [u, d] = s.split('@');
    return d ? `${u.slice(0, 2)}***@${d}` : '***';
  }
  return s.length > 4 ? `${'*'.repeat(Math.min(6, s.length - 4))}${s.slice(-4)}` : '****';
}

export function overview(ctx, { s, byPlan, recent, warnings }) {
  const statuses = ['active', 'past_due', 'suspended', 'cancelled'];
  const planKeys = Object.keys(config.plans);
  const cell = (p, st) => byPlan.find((r) => r.plan === p && r.status === st)?.n || 0;
  return html`${pageHead('Admin overview', { sub: `${monthLabel(s.period)} · all figures exclude GST`, actions: linkBtn('/admin/account', 'My admin login', 'btn ghost') })}
  ${warnings.map((w) => notice(w, 'warn'))}
  <div class="stats">
    ${stat('Firms', s.firms, { href: '/admin/firms' })}
    ${stat('Paying firms', s.paying, { href: '/admin/firms?plan=paid' })}
    ${stat('MRR', inr(s.mrr))}
    ${stat('Analyses this month', s.analyses)}
    ${stat('Bids (this month)', `${s.bids} (${s.bidsMonth})`)}
    ${stat('Active clients', s.clients)}
    ${stat('Unpaid invoices', `${s.unpaid} · ${inr(s.unpaidPaise)}`, { href: '/admin/invoices', tone: s.overdue ? 'bad' : s.unpaid ? 'warn' : '' })}
    ${stat('Collected this month', inr(s.collected), { href: '/admin/invoices?status=paid' })}
    ${stat('Outbox failures', s.outboxFailed, { href: '/admin/outbox', tone: s.outboxFailed ? 'bad' : '' })}
    ${stat('Open feedback', s.feedback, { href: '/admin/feedback', tone: s.feedback ? 'warn' : '' })}
    ${stat('Trials ended unpaid', s.trialsEnded, { href: '/admin/firms?plan=trial' })}
    ${stat('New firms this month', s.newFirms)}
  </div>
  <div class="grid2">
    ${card(
      'Firms by plan and status',
      table(
        ['Plan', ...statuses.map((x) => STATUS_LABEL[x]), 'Total'],
        planKeys.map((p) => [html`<a href="/admin/firms?plan=${p}">${planLabel(p)}</a>`, ...statuses.map((st) => String(cell(p, st))), String(statuses.reduce((n, st) => n + cell(p, st), 0))]),
      ),
    )}
    ${card(
      'Latest signups',
      table(
        ['Firm', 'Plan', 'Joined'],
        recent.map((f) => [html`<a href="/admin/firms/${f.id}">${f.name}</a>`, html`${planLabel(f.plan)} ${planStatusBadge(ctx, f)}`, fmtDate(f.created_at)]),
        { empty: 'No firms yet.' },
      ),
    )}
  </div>`;
}

export function firmsList(ctx, { firms, q, planFilter }) {
  const rows = firms.map((f) => [
    html`<a href="/admin/firms/${f.id}"><strong>${f.name}</strong></a><div class="muted small">${f.owner_email || f.email || ''}${f.gstin ? ` · ${f.gstin}` : ''}</div>`,
    html`${planLabel(f.plan)}${f.pending_plan ? html`<div class="muted small">chose ${planLabel(f.pending_plan)}</div>` : ''}`,
    planStatusBadge(ctx, f),
    f.plan === 'trial' ? fmtDate(f.trial_ends_at) : f.period_end ? `renews ${fmtDate(f.period_end)}` : '—',
    String(f.clients),
    String(f.analyses || 0),
    f.unpaid ? badge(ctx, 'unpaid', `${f.unpaid} unpaid`) : '—',
    fmtDate(f.created_at),
  ]);
  return html`${pageHead('Firms', { sub: `${firms.length} shown` })}
  <form method="get" action="/admin/firms" class="searchbar"><input type="search" name="q" value="${q}" placeholder="Name, email, GSTIN or referral code" aria-label="Search firms">
  ${select('plan', { '': 'All plans', paid: 'Paying (Starter or Pro)', ...PLAN_OPTIONS }, planFilter, { label: 'Plan' })}<button class="btn ghost" type="submit">Search</button></form>
  ${table(['Firm', 'Plan', 'Status', 'Trial end / renewal', 'Clients', 'Analyses (month)', 'Invoices', 'Joined'], rows, { empty: 'No firms match.' })}`;
}

export function firmDetail(ctx, { firm, users, usage, invoices, counts, referrer, referred, auditRows }) {
  const base = `/admin/firms/${firm.id}`;
  const actions = html`<div class="grid2">
    ${card(
      'Trial and plan',
      html`${firm.plan === 'trial' ? form(ctx, `${base}/extend-trial`, html`${field('Extend the trial by (days)', input('days', '14', { type: 'number', min: 1, max: 180, required: true }))}${button('Extend trial', { cls: 'btn small' })}`) : ''}
      ${form(ctx, `${base}/plan`, html`${field('Change plan now (no invoice)', select('plan', PLAN_OPTIONS, firm.plan))}${button('Change plan', { cls: 'btn small ghost' })}`, { confirm: 'Change this firm’s plan at once, without an invoice?' })}
      ${form(ctx, `${base}/credit`, html`${field('Add free months (referral credit)', input('months', '1', { type: 'number', min: 1, max: 12, required: true }))}${button('Add credit', { cls: 'btn small ghost' })}`)}`,
    )}
    ${card(
      'Access',
      firm.admin_suspended_at || firm.plan_status === 'suspended' || firm.plan_status === 'past_due'
        ? html`<p class="small">${firm.admin_suspended_at ? `Paused by an admin on ${fmtDate(firm.admin_suspended_at)}.` : `Status: ${STATUS_LABEL[firm.plan_status]} (unpaid invoice).`} Reactivating gives 7 days before unpaid invoices can pause the account again.</p>${form(ctx, `${base}/reactivate`, button('Reactivate', { cls: 'btn small' }))}`
        : html`<p class="small">Pausing makes the firm read-only (they keep read access and exports).</p>${form(ctx, `${base}/suspend`, html`${field('Reason', input('reason', '', { required: true, max: 300 }))}${button('Pause (read-only)', { cls: 'btn small danger' })}`, { confirm: 'Pause this firm? They become read-only.' })}`,
    )}
  </div>`;
  return html`${pageHead(firm.name, { back: ['/admin/firms', 'Firms'], sub: html`${planLabel(firm.plan)} ${planStatusBadge(ctx, firm)} · joined ${fmtDate(firm.created_at)}`, actions: linkBtn(`/admin/audit?firm=${firm.id}`, 'Audit log', 'btn ghost') })}
  <div class="grid2">
    ${card(
      'Details',
      html`<ul class="plain kv">
      <li><span>Legal name</span><span>${firm.legal_name || '—'}</span></li>
      <li><span>GSTIN</span><span>${firm.gstin || '—'}</span></li>
      <li><span>State</span><span>${firm.state_code ? `${stateName(firm.state_code)} (${firm.state_code})` : '—'}</span></li>
      <li><span>Email / phone</span><span>${firm.email || '—'} ${firm.phone ? `· ${firm.phone}` : ''}</span></li>
      <li><span>Trial ends</span><span>${fmtDate(firm.trial_ends_at)}</span></li>
      <li><span>Paid period</span><span>${firm.plan !== 'trial' && firm.period_start ? `${fmtDate(firm.period_start)} → ${fmtDate(firm.period_end)}` : '—'}</span></li>
      <li><span>Chosen, awaiting payment</span><span>${firm.pending_plan ? planLabel(firm.pending_plan) : '—'}</span></li>
      <li><span>Scheduled change</span><span>${firm.next_plan ? planLabel(firm.next_plan) : '—'}</span></li>
      <li><span>Free months</span><span>${firm.referral_credit_months}</span></li>
      <li><span>Referral code</span><span>${firm.referral_code || '—'}</span></li>
      <li><span>Referred by</span><span>${referrer ? html`<a href="/admin/firms/${referrer.id}">${referrer.name}</a>` : '—'}${firm.referral_rewarded_at ? ` (credited ${fmtDate(firm.referral_rewarded_at)})` : ''}</span></li>
      <li><span>Firms it referred</span><span>${referred}</span></li>
      <li><span>Clients / bids / documents</span><span>${counts.clients} / ${counts.bids} / ${counts.documents}</span></li>
      </ul>`,
    )}
    ${card(
      'Team',
      table(
        ['Name', 'Email', 'Role', 'Last login'],
        users.map((u) => [html`${u.name}${u.active ? '' : html` <span class="badge muted">Inactive</span>`}`, u.email, { owner: 'Owner', staff: 'Team member', admin: 'Admin' }[u.role] || u.role, u.last_login_at ? fmtDateTime(u.last_login_at) : '—']),
      ),
    )}
  </div>
  ${actions}
  <div class="grid2">
    ${card('Usage', table(['Month', 'Analyses'], usage.map((u) => [monthLabel(u.period), String(u.analyses)]), { empty: 'No analyses yet.' }))}
    ${card(
      'Invoices',
      table(
        ['Number', 'Date', 'Kind', 'Amount', 'Status'],
        invoices.map((i) => [html`<a href="/admin/invoices/${i.id}">${i.number}</a>`, fmtDate(i.created_at), invoiceKind(i.kind), inr(i.total_paise), invoiceBadge(ctx, i)]),
        { empty: 'No invoices yet.' },
      ),
    )}
  </div>
  ${card('Recent activity', auditTable(auditRows), { actions: html`<a class="small" href="/admin/audit?firm=${firm.id}">Full audit log</a>` })}`;
}

export function invoicesList(ctx, { invoices, status }) {
  const rows = invoices.map((i) => [
    html`<a href="/admin/invoices/${i.id}">${i.number}</a><div class="muted small">${fmtDate(i.created_at)} · ${invoiceKind(i.kind)}</div>`,
    html`<a href="/admin/firms/${i.firm_id}">${i.firm_name}</a>`,
    html`${i.description}`,
    inr(i.total_paise),
    html`${invoiceBadge(ctx, i)}${i.status === 'paid' ? html`<div class="muted small">${fmtDate(i.paid_on)} · ${i.paid_ref || ''}</div>` : ''}`,
    i.status === 'unpaid' && i.total_paise > 0 ? html`<details class="add-box"><summary>Mark paid / void</summary>${markPaidForm(ctx, i)}${voidForm(ctx, i)}</details>` : '',
  ]);
  return html`${pageHead('Invoices', { sub: 'Our invoices to firms. Unpaid first. Bank and UPI payments are marked paid here; Razorpay payments are marked automatically.' })}
  ${tabs(
    [
      ['', 'All', '/admin/invoices'],
      ['unpaid', 'Unpaid', '/admin/invoices?status=unpaid'],
      ['paid', 'Paid', '/admin/invoices?status=paid'],
      ['void', 'Void', '/admin/invoices?status=void'],
    ],
    status,
  )}
  ${table(['Invoice', 'Firm', 'For', 'Total', 'Status', ''], rows, { empty: 'No invoices.' })}`;
}

export function invoiceAdmin(ctx, { inv, firm }) {
  const actionsCard =
    inv.status === 'unpaid' && inv.total_paise > 0
      ? card('Record payment', html`${markPaidForm(ctx, inv)}<hr>${voidForm(ctx, inv)}`, { cls: 'no-print' })
      : '';
  return html`<div class="no-print">${notice(html`Firm: <a href="/admin/firms/${firm.id}">${firm.name}</a>`, 'info')}</div>${actionsCard}${invoiceDocument(ctx, { inv, back: ['/admin/invoices', 'Invoices'] })}`;
}

export function feedbackList(ctx, { items, status }) {
  const rows = items.map((f) => [
    html`${fmtDate(f.created_at)}<div class="muted small">${f.firm_name || '—'}${f.user_name ? ` · ${f.user_name}` : ''}</div>`,
    f.bid_doc_id ? html`<a href="/admin/bid-docs/${f.bid_doc_id}/source" target="_blank" rel="noopener">${f.bid_number || `Document #${f.bid_doc_id}`}</a>` : '—',
    html`${KIND_LABEL[f.kind] || f.kind}${f.req_key ? html`<div class="muted small"><code>${f.req_key}</code></div>` : ''}`,
    html`<span class="pre">${f.note}</span>`,
    f.status === 'open' ? form(ctx, `/admin/feedback/${f.id}/resolve`, button('Mark resolved', { cls: 'btn small ghost' }), { cls: 'inline' }) : html`<span class="muted small">Resolved ${fmtDate(f.resolved_at)}</span>`,
  ]);
  return html`${pageHead('Extraction feedback', { sub: 'Requirements users reported as missed or wrong. Open the bid document, fix the reader or rules, and add the bid to the back-test set.' })}
  ${tabs(
    [
      ['open', 'Open', '/admin/feedback'],
      ['resolved', 'Resolved', '/admin/feedback?status=resolved'],
    ],
    status,
  )}
  ${table(['Reported', 'Bid document', 'What', 'Note', ''], rows, { empty: status === 'open' ? 'No open reports.' : 'Nothing resolved yet.' })}`;
}

export function outboxList(ctx, { items, status }) {
  const rows = items.map((m) => [
    html`${fmtDateTime(m.created_at)}<div class="muted small">#${m.id}</div>`,
    html`${m.channel} · <code>${m.template}</code>`,
    maskRecipient(m.channel, m.recipient),
    m.firm_id ? html`<a href="/admin/firms/${m.firm_id}">${m.firm_name || `#${m.firm_id}`}</a>` : '—',
    html`${m.status} · ${m.attempts} tries${m.status === 'queued' ? html`<div class="muted small">next ${fmtDateTime(m.send_after)}</div>` : ''}`,
    m.error ? html`<span class="small">${String(m.error).slice(0, 200)}</span>` : '—',
    m.status === 'failed' && m.template !== 'consent_otp' ? form(ctx, `/admin/outbox/${m.id}/retry`, button('Retry', { cls: 'btn small ghost' }), { cls: 'inline' }) : m.template === 'consent_otp' && m.status === 'failed' ? html`<span class="muted small">OTPs expire; not retried</span>` : '',
  ]);
  return html`${pageHead('Outbox', { sub: 'Emails, SMS and WhatsApp messages that failed or are waiting. Message contents are not shown (they can contain OTPs).' })}
  ${tabs(
    [
      ['failed', 'Failed', '/admin/outbox'],
      ['queued', 'Queued', '/admin/outbox?status=queued'],
    ],
    status,
  )}
  ${table(['Created', 'Message', 'To', 'Firm', 'Status', 'Last error', ''], rows, { empty: status === 'failed' ? 'No failed messages.' : 'Nothing waiting.' })}`;
}

function auditTable(rows) {
  return table(
    ['When', 'Firm', 'Who', 'Action', 'Entity', 'Details', 'IP'],
    rows.map((a) => [
      fmtDateTime(a.created_at),
      a.firm_id ? html`<a href="/admin/firms/${a.firm_id}">${a.firm_name || `#${a.firm_id}`}</a>` : '—',
      a.user_id ? html`${a.user_name || `#${a.user_id}`}${a.user_role === 'admin' ? html` <span class="badge muted">admin</span>` : ''}` : html`<span class="muted">system</span>`,
      html`<code>${a.action}</code>`,
      a.entity ? `${a.entity}${a.entity_id ? ` #${a.entity_id}` : ''}` : '—',
      a.meta ? html`<span class="small">${String(a.meta).slice(0, 240)}</span>` : '',
      a.ip || '',
    ]),
    { empty: 'No activity.' },
  );
}

export function auditList(ctx, { rows, firm, firmId, action }) {
  return html`${pageHead('Audit log', { sub: firm ? html`Latest 300 entries for <a href="/admin/firms/${firm.id}">${firm.name}</a> · <a href="/admin/audit">all firms</a>` : 'Latest 300 entries' })}
  <form method="get" action="/admin/audit" class="searchbar">${input('firm', firmId || '', { type: 'number', min: 1, placeholder: 'Firm ID', label: 'Firm ID' })}${input('action', action, { placeholder: 'Action starts with… (e.g. admin.)', max: 60, label: 'Action starts with' })}<button class="btn ghost" type="submit">Filter</button></form>
  ${auditTable(rows)}`;
}

export function accountPage(ctx) {
  const u = ctx.actor.user;
  return html`${pageHead('My admin login', { back: ['/admin', 'Overview'], sub: u.email })}
  ${card(
    'Change password',
    form(
      ctx,
      '/admin/account/password',
      html`${field('Current password', input('current', '', { type: 'password', required: true, autocomplete: 'current-password' }))}${field('New password', input('password', '', { type: 'password', required: true, autocomplete: 'new-password' }), { hint: 'At least 10 characters.' })}${button('Change password')}`,
    ),
  )}
  <p class="muted small">To add another admin, or if you forget this password, run <code>npm run create-admin -- email@example.com</code> on the server.</p>`;
}

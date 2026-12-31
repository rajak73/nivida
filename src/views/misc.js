import { html, raw, form, field, input, select, textarea, checkbox, button, linkBtn, table, badge, card, stat, pageHead, notice, tabs, fmtDate, fmtDateTime, dueText, inr, tr, isPast } from './ui.js';
import { STAGES } from '../services/bids.js';
import { STATE_OPTIONS } from '../lib/gstin.js';
import { LANGS } from '../web/i18n.js';
import { config, featureOn } from '../config.js';
import { labelOf } from '../services/checklist.js';

const KIND_LABEL = {
  bid_end: 'Bid closes',
  bid_open: 'Bid opens',
  prebid: 'Pre-bid',
  representation: 'ATC objections',
  hard_copy: 'Hard copies',
  rejection_representation: 'Rejection appeal',
  doc_expiry: 'Document expiry',
  delivery: 'Delivery',
  payment: 'Payment due',
  epbg: 'ePBG',
  manual: 'Reminder',
};

/** Where a deadline row leads: the bid, the contract, or the client's documents for an expiring certificate. */
const deadlineHref = (d) => (d.bid_id ? `/bids/${d.bid_id}` : d.award_id ? `/contracts/${d.award_id}` : d.client_id ? `/clients/${d.client_id}${d.kind === 'doc_expiry' ? '?tab=documents' : ''}` : '/deadlines');

export function dashboard(ctx, { stats, deadlines, bids, expiring, usage, onboarding }) {
  const firm = ctx.actor.firm;
  const today = new Date().toISOString().slice(0, 10);
  const clientList = featureOn('clientList');
  const verdictBadges = (b) =>
    !clientList
      ? html`${labelOf(b)}${b.mark_go || b.mark_no_go ? html` ${b.mark_go ? badge(ctx, 'go', `${b.mark_go} ${tr(ctx, 'Go')}`) : ''} ${b.mark_no_go ? badge(ctx, 'no_go', `${b.mark_no_go} ${tr(ctx, 'No-go')}`) : ''}` : ''}`
      : b.client_count
      ? html`${b.go_count ? badge(ctx, 'go', `${b.go_count} ${tr(ctx, 'Go')}`) : ''} ${b.check_count ? badge(ctx, 'check', `${b.check_count} ${tr(ctx, 'Check')}`) : ''} ${b.nogo_count ? badge(ctx, 'no_go', `${b.nogo_count} ${tr(ctx, 'No-go')}`) : ''}`
      : html`<a href="/bids/${b.id}" class="small">${tr(ctx, 'Check all clients')}</a>`;
  return html`${pageHead(`${tr(ctx, 'Dashboard')}`, { sub: firm.name, actions: linkBtn('/bids/new', tr(ctx, 'Upload a bid')) })}
  ${
    onboarding.length
      ? card(
          tr(ctx, 'Get set up'),
          html`<ol class="steps">${onboarding.map((s) => html`<li class="${s.done ? 'done' : ''}">${s.done ? html`<span aria-hidden="true">✓ </span><span class="sr-only">Done: </span>` : ''}${s.href && !s.done ? html`<a href="${s.href}">${tr(ctx, s.label)}</a>` : tr(ctx, s.label)}</li>`)}</ol>`,
        )
      : ''
  }
  <div class="stats">
    ${stat(tr(ctx, 'Bids closing in 7 days'), stats.closingSoon, { href: '/bids', tone: stats.closingSoon ? 'warn' : '' })}
    ${stat(tr(ctx, 'Open bids'), stats.openBids, { href: '/bids' })}
    ${clientList ? stat(tr(ctx, 'Clients'), stats.clients, { href: '/clients' }) : ''}
    ${clientList ? stat(tr(ctx, 'Documents expiring (45 days)'), stats.expiring, { href: '/deadlines?kind=doc_expiry', tone: stats.expiring ? 'warn' : '' }) : ''}
    ${featureOn('contracts') ? stat(tr(ctx, 'Buyer payments overdue'), stats.paymentsOverdue, { href: '/contracts?f=overdue', tone: stats.paymentsOverdue ? 'bad' : '' }) : ''}
    ${featureOn('invoices') ? stat(tr(ctx, 'Unpaid client invoices'), stats.unpaidInvoices, { href: '/invoices?status=unpaid', tone: stats.unpaidInvoices ? 'warn' : '' }) : ''}
  </div>
  <div class="grid2">
    ${card(
      tr(ctx, 'Upcoming deadlines'),
      table(
        [tr(ctx, 'When'), tr(ctx, 'What')],
        deadlines.slice(0, 10).map((d) => [dueText(d.due_at), html`<a href="${deadlineHref(d)}">${d.title}</a>`]),
        { empty: 'Nothing due in the next 30 days.' },
      ),
      { actions: html`<a href="/deadlines" class="small">${tr(ctx, 'All deadlines')}</a>` },
    )}
    ${card(
      tr(ctx, 'Latest bids'),
      table(
        [tr(ctx, 'Bid'), tr(ctx, 'Closes'), clientList ? tr(ctx, 'Clients') : 'Label and marks'],
        bids.slice(0, 8).map((b) => [
          html`<a href="/bids/${b.id}">${b.bid_number || `#${b.id}`}</a><div class="muted small">${(b.title || '').slice(0, 60)}</div>`,
          b.bid_end_at ? html`${fmtDate(b.bid_end_at)}${isPast(b.bid_end_at) ? html` <span class="badge muted">${tr(ctx, 'Closed')}</span>` : ''}` : '—',
          verdictBadges(b),
        ]),
        { empty: clientList ? html`No open bids yet. <a href="/bids/new">Upload a bid PDF</a> to check your clients against it.` : html`No open bids yet. <a href="/bids/new">Upload a bid PDF</a> to get its checklist.` },
      ),
      { actions: html`<a href="/bids" class="small">${tr(ctx, 'Bids')}</a>` },
    )}
    ${
      clientList
        ? card(
            tr(ctx, 'Expiring documents'),
            table(
              [tr(ctx, 'Document'), tr(ctx, 'Client'), tr(ctx, 'Expires')],
              expiring.slice(0, 8).map((d) => [d.title, html`<a href="/clients/${d.client_id}?tab=documents">${d.client_name}</a>`, html`${fmtDate(d.expires_on)}${d.expires_on < today ? html` ${badge(ctx, 'expired')}` : ''}`]),
              { empty: 'No documents expire in the next 45 days.' },
            ),
          )
        : ''
    }
    ${card(
      tr(ctx, 'Plan'),
      html`<p><strong>${usage.planLabel}</strong>${usage.trialEndsAt ? html` · trial ends ${fmtDate(usage.trialEndsAt)}` : ''}</p>
      <p class="small">${usage.plan === 'trial' ? `${usage.used} of ${usage.included} trial analyses used.` : `${usage.used} of ${usage.included} analyses used this month${usage.overage ? ` (${usage.overage} extra)` : ''}.`}${clientList ? ` ${usage.clients} of ${usage.clientLimit} clients.` : ''}</p>
      ${linkBtn('/billing', tr(ctx, 'Plan & billing'), 'btn small ghost')}`,
    )}
  </div>`;
}

export function deadlinesPage(ctx, { deadlines, kind }) {
  const rows = deadlines
    .filter((d) => !kind || d.kind === kind)
    .map((d) => [
      dueText(d.due_at),
      html`<span class="badge muted">${KIND_LABEL[d.kind] || d.kind}</span>`,
      html`<a href="${deadlineHref(d)}">${d.title}</a>${d.client_name ? html`<div class="muted small">${d.client_name}</div>` : ''}`,
      form(ctx, `/deadlines/${d.id}/done`, button(tr(ctx, 'Mark done'), { cls: 'btn small ghost' }), { cls: 'inline' }),
    ]);
  const clientList = featureOn('clientList');
  const contracts = featureOn('contracts');
  const empty = kind
    ? 'Nothing of this type is due in the next 60 days.'
    : clientList
      ? html`Nothing due in the next 60 days. Dates appear here by themselves when you <a href="/bids/new">upload a bid</a>, add documents with a "valid until" date${contracts ? ', or add a contract' : ''}.`
      : html`Nothing due in the next 60 days. Dates appear here by themselves when you <a href="/bids/new">upload a bid</a>. You can also add your own reminder below.`;
  const sub = `Bid dates, objection windows${clientList ? ', hard-copy delivery, document expiry' : ' and hard-copy delivery'}${contracts ? ' and contract dates' : ''} for the next 60 days. Reminders go out 7 days, 3 days, 1 day and 6 hours before.`;
  return html`${pageHead(tr(ctx, 'Deadlines'), { sub })}
  ${tabs(
    [
      ['', tr(ctx, 'All'), '/deadlines'],
      ['bid_end', tr(ctx, 'Bid closing'), '/deadlines?kind=bid_end'],
      ...(clientList ? [['doc_expiry', tr(ctx, 'Expiry'), '/deadlines?kind=doc_expiry']] : []),
      ...(contracts ? [['payment', tr(ctx, 'Payments'), '/deadlines?kind=payment']] : []),
    ],
    kind || '',
  )}
  ${table([tr(ctx, 'When'), tr(ctx, 'Type'), tr(ctx, 'What'), ''], rows, { empty })}
  ${card(
    tr(ctx, 'Add a reminder'),
    form(ctx, '/deadlines', html`<div class="grid2">${field(tr(ctx, 'What'), input('title', '', { required: true, max: 200, placeholder: 'e.g. Collect the renewed ISO certificate from Patel Steel' }))}${field(tr(ctx, 'When'), input('due_at', '', { type: 'datetime-local', required: true }), { hint: 'India time (IST).' })}</div>${button(tr(ctx, 'Add'), { cls: 'btn small' })}`),
  )}`;
}

export function notifications(ctx, { items }) {
  return html`${pageHead(tr(ctx, 'Notifications'))}
  ${items.length ? form(ctx, '/notifications/read', button('Mark all as read', { cls: 'btn small ghost' })) : ''}
  ${table(
    ['When', 'What'],
    items.map((n) => [fmtDateTime(n.created_at), html`${n.read_at ? '' : html`<span class="dot-unread" aria-label="unread"></span> `}${n.link ? html`<a href="${n.link}">${n.title}</a>` : n.title}`]),
    { empty: 'No notifications.' },
  )}`;
}

export function priceMemory(ctx, { rows, q }) {
  return html`${pageHead(tr(ctx, 'Price memory'), { sub: 'Results and prices recorded on your bids (prices only for clients who allowed price memory). Visible only to your firm.' })}
  <form method="get" action="/prices" class="searchbar"><input type="search" name="q" value="${q}" placeholder="Item, buyer or client" aria-label="Search price memory"><button class="btn ghost" type="submit">${tr(ctx, 'Search')}</button></form>
  ${table(
    ['Bid', 'Client', 'Result', 'Rank', 'L1 price', 'Our price'],
    rows.map((r) => [
      html`${r.bid_number}<div class="muted small">${(r.title || '').slice(0, 70)}${r.buyer ? ` · ${r.buyer}` : ''}</div>`,
      r.legal_name,
      STAGES[r.stage] || r.stage,
      r.result_rank ? `L${r.result_rank}` : '—',
      r.l1_price_paise != null ? inr(r.l1_price_paise) : '—',
      r.own_price_paise != null ? inr(r.own_price_paise) : '—',
    ]),
    { empty: 'No results recorded yet. Record the rank and prices on a client\'s page of a bid after the bid opens.' },
  )}`;
}

// An array, not an object: state codes look like numbers, and objects would reorder them by code.
const STATES = [['', 'Choose…'], ...STATE_OPTIONS.map((s) => [s.code, s.name])];
const ROLE_LABEL = { owner: 'Owner', staff: 'Team member', admin: 'Admin' };

export function settings(ctx, { tab, firm, users, usage, referralLink, inviteLink }) {
  const owner = ctx.actor.user.role === 'owner';
  const me = ctx.actor.user;
  // Invoice details and the extra report line belong to switched parts; their stored values are kept while hidden.
  const invoices = featureOn('invoices');
  const t = tabs(
    [
      ['firm', tr(ctx, 'Firm profile'), '/settings'],
      ['team', tr(ctx, 'Team'), '/settings?tab=team'],
      ['me', tr(ctx, 'My account'), '/settings?tab=me'],
      ['refer', tr(ctx, 'Refer a firm'), '/settings?tab=refer'],
      ['billing', tr(ctx, 'Plan & billing'), '/billing'],
    ],
    tab,
  );
  let body;
  if (tab === 'team')
    body = html`${table(
      ['Name', 'Email', 'Role', 'Last login', ''],
      users.map((u) => [
        u.name,
        u.email,
        html`${ROLE_LABEL[u.role] || u.role}${u.active ? '' : html` <span class="badge muted">Inactive</span>`}`,
        u.last_login_at ? fmtDate(u.last_login_at) : '—',
        owner && u.id !== me.id ? form(ctx, `/settings/team/${u.id}/${u.active ? 'deactivate' : 'activate'}`, button(u.active ? 'Deactivate' : 'Activate', { cls: 'btn small ghost' }), { cls: 'inline' }) : '',
      ]),
    )}
    ${owner ? card('Invite a team member', html`${inviteLink ? notice(html`Invite link (also emailed): <code>${inviteLink}</code>`, 'ok') : ''}${form(ctx, '/settings/team/invite', html`${field('Email', input('email', '', { type: 'email', required: true, max: 254 }), { hint: 'They get an email with a link to set their own password. Team members can do everything except change the firm profile, invite people, choose a plan or erase a client.' })}${button('Send invite', { cls: 'btn small' })}`)}`) : ''}`;
  else if (tab === 'me')
    body = html`<div class="grid2">${card(
      tr(ctx, 'My details'),
      form(
        ctx,
        '/settings/me',
        html`${field(tr(ctx, 'Name'), input('name', me.name, { required: true, max: 80, autocomplete: 'name' }))}${field(tr(ctx, 'Mobile'), input('phone', me.phone, { type: 'tel', max: 14, inputmode: 'tel', autocomplete: 'tel' }), { hint: 'For WhatsApp reminders.' })}${field(tr(ctx, 'Language'), select('lang', LANGS, me.lang), { hint: 'Menus and buttons. Client reports have their own language, set on each client.' })}
        ${checkbox('wa_opt_in', tr(ctx, 'Send me deadline reminders on WhatsApp'), !!me.wa_opt_in)}${button(tr(ctx, 'Save'))}`,
      ),
    )}${card(tr(ctx, 'Change password'), form(ctx, '/settings/password', html`${field(tr(ctx, 'Current password'), input('current', '', { type: 'password', required: true, autocomplete: 'current-password' }))}${field(tr(ctx, 'New password'), input('password', '', { type: 'password', required: true, autocomplete: 'new-password' }), { hint: 'At least 10 characters.' })}${button(tr(ctx, 'Change password'))}`))}</div>`;
  else if (tab === 'refer')
    body = card(
      'Refer another consultant',
      html`<p>When a firm you refer pays for its first month, you both get one month free.</p><p class="copy-box"><code>${referralLink}</code> <button class="btn small" type="button" data-copy="${referralLink}">Copy</button></p><p class="small">Your code: <strong>${firm.referral_code}</strong>${firm.referral_credit_months ? ` · ${firm.referral_credit_months} free month(s) earned` : ''}</p>`,
    );
  else
    body = owner
      ? form(
          ctx,
          '/settings/firm',
          html`<p class="muted small">A client note carries only your firm name and phone. Our product name is not on it.</p><div class="grid2">
      ${field('Firm name (shown on client notes)', input('name', firm.name, { required: true, max: 120 }))}
      ${field('Phone (shown on client notes)', input('phone', firm.phone, { type: 'tel', max: 14 }))}
      ${invoices ? field('Legal name (for invoices)', input('legal_name', firm.legal_name, { max: 160 })) : ''}
      ${invoices ? field('GSTIN', input('gstin', firm.gstin, { max: 15, placeholder: '24ABCDE1234F1Z5' }), { hint: 'Leave empty if your firm is not GST-registered: invoices then carry no GST.' }) : ''}
      ${invoices ? field('State', select('state_code', STATES, firm.state_code || '')) : ''}
      ${field('Email', input('email', firm.email, { type: 'email', max: 254 }), { hint: featureOn('noteFirmDetails') ? '' : 'Not shown on client notes.' })}
      ${invoices ? field('Your UPI ID (clients pay you directly)', input('upi_vpa', firm.upi_vpa, { max: 100, placeholder: 'yourfirm@okhdfcbank' })) : ''}
      ${invoices ? field('Invoice number prefix', input('invoice_prefix', firm.invoice_prefix, { max: 8 })) : ''}
      ${invoices ? field('GST rate on your fees', select('fee_gst_rate_bp', { 1800: '18%', 1200: '12%', 500: '5%', 0: 'Not registered / exempt (0%)' }, String(firm.fee_gst_rate_bp))) : ''}
      ${invoices ? field('SAC code for your fees', input('sac_code', firm.sac_code, { max: 8 })) : ''}
      </div>
      ${invoices ? field('Address', textarea('address', firm.address, { rows: 2, max: 400 })) : ''}
      ${featureOn('noteFirmDetails') ? field('Line under your name on client notes', input('brand_note', firm.brand_note, { max: 200, placeholder: 'e.g. GeM registration, bidding and compliance — Rajkot' })) : ''}
      ${button(tr(ctx, 'Save'))}`,
        )
      : notice('Only the firm owner can change the firm profile.', 'info');
  return html`${pageHead(tr(ctx, 'Settings'))}${t}${body}`;
}

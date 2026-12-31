import { config, featureOn } from '../config.js';
import { html, raw, tr, notice, csrfField } from './ui.js';
import { writeBlockReason } from '../services/plans.js';

export const LOGO = raw(
  '<svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="7" fill="currentColor"/><path d="M10 22V10l12 12V10" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
);

export function homeFor(actor) {
  if (!actor) return '/';
  return actor.user.role === 'admin' ? '/admin' : '/dashboard';
}

/** Menu entries that belong to a switched part (config.features); hidden while the part is off. */
const SWITCHED_NAV = { clients: 'clientList', contracts: 'contracts', invoices: 'invoices' };

function firmNav(ctx, active) {
  const items = [
    ['dashboard', 'Dashboard', '/dashboard'],
    ['bids', 'Bids', '/bids'],
    ['clients', 'Clients', '/clients'],
    ['deadlines', 'Deadlines', '/deadlines'],
    ['contracts', 'Contracts', '/contracts'],
    ['invoices', 'Invoices', '/invoices'],
    ['settings', 'Settings', '/settings'],
  ].filter(([k]) => !SWITCHED_NAV[k] || featureOn(SWITCHED_NAV[k]));
  return items.map(([k, label, href]) => html`<a href="${href}" class="${active === k ? 'active' : ''}"${active === k ? raw(' aria-current="page"') : ''}>${tr(ctx, label)}</a>`);
}

function adminNav(active) {
  const items = [
    ['admin', 'Overview', '/admin'],
    ['firms', 'Firms', '/admin/firms'],
    ['invoices', 'Invoices', '/admin/invoices'],
    ['feedback', 'Extraction feedback', '/admin/feedback'],
    ['outbox', 'Outbox', '/admin/outbox'],
    ['audit', 'Audit log', '/admin/audit'],
  ];
  return items.map(([k, label, href]) => html`<a href="${href}" class="${active === k ? 'active' : ''}"${active === k ? raw(' aria-current="page"') : ''}>${label}</a>`);
}

/**
 * `brand` puts the consultant's own name in the title and drops our description (client-facing pages).
 * `lang`, `description`, `noindex` and `offerNav` are used by the offer page (src/views/offer.js).
 */
export function render(ctx, { title, body, bare = false, active = ctx.active, brand = null, lang = null, description = null, noindex = false, offerNav = null }) {
  const a = ctx.actor;
  const unread = a?.firm ? ctx.db.prepare('SELECT COUNT(*) n FROM notifications WHERE firm_id = ? AND read_at IS NULL').get(a.firm.id).n : 0;
  const block = a?.firm ? writeBlockReason(a.firm) : null;
  const trialDays = a?.firm?.plan === 'trial' && a.firm.trial_ends_at ? Math.ceil((new Date(a.firm.trial_ends_at) - Date.now()) / 86400000) : null;
  const flash = ctx.flash ? notice(ctx.flash.text, ctx.flash.type === 'ok' ? 'ok' : 'error') : '';
  // Account messages are for the logged-in user. A bare page is a document that gets printed and handed to
  // someone else (a client note, an invoice), so there they are shown on screen only.
  const accountNotice = block ? notice(html`${block} <a href="/billing">Go to billing</a>`, 'error') : trialDays !== null && trialDays <= 7 && trialDays >= 0 ? notice(html`Your free trial ends in ${trialDays} day${trialDays === 1 ? '' : 's'}. <a href="/billing">Choose a plan</a>`, 'warn') : '';
  const doc = html`<!doctype html>
<html lang="${lang || (ctx.lang === 'hi' ? 'hi' : 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title ? `${title} · ` : ''}${brand || 'Nivida'}</title>
${brand ? '' : html`<meta name="description" content="${description || 'Nivida: the bid desk for government-tender consultants in India.'}">`}${noindex ? raw('\n<meta name="robots" content="noindex">') : ''}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/styles.css">
<script src="/static/app.js" defer></script>
</head>
<body class="${bare ? 'bare' : ''}">
<a class="skip" href="#main">${tr(ctx, 'Skip to content')}</a>
${
  bare
    ? ''
    : html`<header class="topbar">
  <div class="wrap topbar-inner">
    <a class="brand" href="${a ? (a.user.role === 'admin' ? '/admin' : '/dashboard') : '/'}">${LOGO}<span>Nivida</span></a>
    ${
      a
        ? html`<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="mainnav">${tr(ctx, 'Menu')}</button>
    <nav id="mainnav" class="mainnav" aria-label="Main">${a.user.role === 'admin' ? adminNav(active) : firmNav(ctx, active)}</nav>
    <div class="userbox">
      ${a.firm ? html`<a class="bell" href="/notifications" title="${tr(ctx, 'Notifications')}" aria-label="${tr(ctx, 'Notifications')}${unread ? ` (${unread})` : ''}">🔔${unread ? html`<span class="dot">${unread > 99 ? '99+' : unread}</span>` : ''}</a>` : ''}
      <form method="post" action="/logout" class="inline">${csrfField(ctx)}<button class="linklike" type="submit">${tr(ctx, 'Log out')}</button></form>
    </div>`
        : offerNav
          ? html`<nav class="mainnav open offer-nav" aria-label="Main">${offerNav.map(([label, href, cls]) => html`<a${cls ? raw(` class="${cls}"`) : ''} href="${href}">${label}</a>`)}</nav>`
          : html`<nav class="mainnav open" aria-label="Main"><a href="/#how">How it works</a><a href="/pricing">Pricing</a><a href="/login">Log in</a><a class="btn small" href="/signup">Start free trial</a></nav>`
    }
  </div>
</header>`
}
<main id="main" class="wrap main">
${bare ? html`<div class="no-print">${accountNotice}${flash}</div>` : html`${accountNotice}${flash}`}
${body}
</main>
${
  bare
    ? ''
    : html`<footer class="footer"><div class="wrap footer-inner">
  <div><strong>Nivida</strong> · run by ${config.operator.legalName || config.operator.name}</div>
  <nav aria-label="Footer"><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/grievance">Grievance officer</a><a href="${config.offer.v2 ? '/#price' : '/pricing'}">Pricing</a><a href="mailto:${config.operator.email}">Support</a></nav>
  <div class="muted small">Nivida is not affiliated with the Government e-Marketplace or any government body. Always verify requirements in the official bid document before you submit.</div>
</div></footer>`
}
</body>
</html>`;
  return doc.toString();
}

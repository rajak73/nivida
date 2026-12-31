// The offer v2 landing page (text in src/content/offer.js), in three versions: /?v=en, /?v=hi, /?v=hi-latn.
import { config } from '../config.js';
import { html } from './ui.js';
import { OFFER_VERSIONS, offerText, offerValues, offerProblems, tokensIn } from '../content/offer.js';

const SPLIT = /(\[[A-Z][A-Z ]{1,40}\])/;
const IS_TOKEN = /^\[[A-Z][A-Z ]{1,40}\]$/;

/** One line of offer text with its placeholders filled; an unfilled one is marked (drafts only). */
function line(text, values) {
  return String(text)
    .split(SPLIT)
    .map((part) => {
      if (!IS_TOKEN.test(part)) return part;
      const v = values[part];
      if (!v) return html`<mark class="ph">${part}</mark>`;
      if (part === '[TERMS LINK]') return html`<a href="${v}">${v}</a>`;
      return v;
    });
}

export const offerVersion = (v) => (Object.hasOwn(OFFER_VERSIONS, String(v || '').toLowerCase()) ? String(v).toLowerCase() : 'en');

/**
 * Returns { status, title, body, opts } for the layout.
 * A real (non-demo) server never shows this page with a placeholder in it or while it promises something
 * that is not built: it answers 503 with a short note instead. Demo mode shows a marked draft for proofreading.
 */
export function offerPage(c = config, versionParam = 'en') {
  const version = offerVersion(versionParam);
  const t = offerText(version, { aiOn: c.ai.enabled });
  const values = offerValues(c, version);
  const problems = offerProblems(c);
  const nav = [
    [t.ui.price, `/?v=${version}#price`],
    [t.ui.limits, `/?v=${version}#limits`],
    [t.ui.login, '/login'],
  ];

  if (problems.length && !c.demo) {
    return {
      status: 503,
      title: 'Not published yet',
      body: html`<section class="offer"><h1>This page is not published yet.</h1><p>Please come back later.</p></section>`,
      opts: { noindex: true, offerNav: [[t.ui.login, '/login']] },
    };
  }

  const draft = problems.length > 0;
  const langs = html`<nav class="offer-langs" aria-label="${t.ui.versions}">${Object.entries(OFFER_VERSIONS).map(([k, v]) =>
    k === version ? html`<strong lang="${v.lang}" aria-current="true">${v.label}</strong>` : html`<a lang="${v.lang}" hreflang="${v.lang}" href="/?v=${k}">${v.label}</a>`,
  )}</nav>`;
  const section = (s) => {
    const items = s.items.map((i) => html`<li>${line(i, values)}</li>`);
    return html`<section id="${s.id}" class="offer-section${s.id === 'limits' ? ' offer-limits' : ''}">
  <h2>${line(s.title, values)}</h2>
  ${s.ordered ? html`<ol>${items}</ol>` : html`<ul>${items}</ul>`}
</section>`;
  };
  const body = html`<article class="offer" lang="${t.lang}">
${langs}
${draft ? html`<div class="notice warn offer-draft" role="status"><strong>${t.draft}</strong><details><summary lang="en">${problems.length} to fix before this page can be published</summary><ul>${problems.map((p) => html`<li lang="en">${p}</li>`)}</ul></details></div>` : ''}
<header class="offer-head">
  <p class="eyebrow">${t.audience}</p>
  <h1>${t.headline}</h1>
  <p class="lead">${t.lead}</p>
  <div class="hero-actions"><a class="btn big" href="/signup">${t.ui.cta}</a><a class="btn ghost big" href="#limits">${t.ui.limits}</a></div>
  <p class="muted small">${t.ui.ctaNote}</p>
</header>
${t.sections.map(section)}
</article>`;

  // Last check on the finished page: outside a demo draft no placeholder may be left in it.
  if (!c.demo && tokensIn(body.toString()).length) {
    return { status: 503, title: 'Not published yet', body: html`<section class="offer"><h1>This page is not published yet.</h1></section>`, opts: { noindex: true, offerNav: [[t.ui.login, '/login']] } };
  }
  return {
    status: 200,
    title: '',
    body,
    opts: { lang: t.lang, description: `${t.headline} ${t.lead}`, noindex: draft, offerNav: [...nav, [t.ui.cta, '/signup', 'btn small']] },
  };
}

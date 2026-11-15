// White-label client report: carries only the consultant firm's brand (panel: "branded only as the consultant's").
import { html, fmtDate, fmtDateTime } from './ui.js';
import { localTitle, localReason } from './report-i18n.js';

const S = {
  en: {
    title: 'Bid readiness report',
    for: 'For',
    bid: 'Bid',
    buyer: 'Buyer',
    closes: 'Bid closes',
    verdict: { go: 'Ready to bid', no_go: 'Not ready yet', check: 'Ready, a few points to confirm' },
    missing: 'Documents or conditions missing',
    todo: 'To prepare for this bid',
    review: 'Points to confirm',
    ok: 'Already in place',
    page: 'page',
    optional: 'optional',
    prepared: 'Prepared by',
    note: 'This report is prepared from the bid document and the documents you have shared with us. Please confirm with us before the bid is submitted.',
    status: { met: 'Available', missing: 'Missing', expired: 'Expired', exempt: 'Exempt', todo: 'To prepare', review: 'To confirm', na: 'Not applicable', info: 'Note' },
    wa: (r) => `${r.firm}: ${r.client}, bid ${r.bid} closes ${r.closes}. ${r.verdictText}.${r.missing.length ? ` Missing: ${r.missing.join('; ')}.` : ''}${r.todo.length ? ` To prepare: ${r.todo.join('; ')}.` : ''}`,
  },
  hi: {
    title: 'बोली तैयारी रिपोर्ट',
    for: 'किसके लिए',
    bid: 'बोली',
    buyer: 'खरीदार',
    closes: 'बोली बंद होने का समय',
    verdict: { go: 'बोली के लिए तैयार', no_go: 'अभी तैयार नहीं', check: 'तैयार, कुछ बातें पक्की करनी हैं' },
    missing: 'जो दस्तावेज़ या शर्तें अभी नहीं हैं',
    todo: 'इस बोली के लिए तैयार करना है',
    review: 'पक्का करने वाली बातें',
    ok: 'पहले से मौजूद',
    page: 'पृष्ठ',
    optional: 'वैकल्पिक',
    prepared: 'तैयार करने वाले',
    note: 'यह रिपोर्ट बोली दस्तावेज़ और आपके दिए दस्तावेज़ों से बनी है। बोली जमा होने से पहले हमसे पुष्टि कर लें।',
    status: { met: 'उपलब्ध', missing: 'नहीं है', expired: 'समाप्त', exempt: 'छूट', todo: 'तैयार करें', review: 'पक्का करें', na: 'लागू नहीं', info: 'ध्यान दें' },
    wa: (r) => `${r.firm}: ${r.client}, बोली ${r.bid} बंद होगी ${r.closes}. ${r.verdictText}.${r.missing.length ? ` नहीं है: ${r.missing.join('; ')}.` : ''}${r.todo.length ? ` तैयार करें: ${r.todo.join('; ')}.` : ''}`,
  },
  gu: {
    title: 'બિડ તૈયારી રિપોર્ટ',
    for: 'કોના માટે',
    bid: 'બિડ',
    buyer: 'ખરીદનાર',
    closes: 'બિડ બંધ થવાનો સમય',
    verdict: { go: 'બિડ માટે તૈયાર', no_go: 'હજુ તૈયાર નથી', check: 'તૈયાર, થોડી બાબતો પાકી કરવાની છે' },
    missing: 'જે દસ્તાવેજો કે શરતો હજુ નથી',
    todo: 'આ બિડ માટે તૈયાર કરવાનું',
    review: 'પાકી કરવાની બાબતો',
    ok: 'પહેલેથી ઉપલબ્ધ',
    page: 'પાનું',
    optional: 'વૈકલ્પિક',
    prepared: 'તૈયાર કરનાર',
    note: 'આ રિપોર્ટ બિડ દસ્તાવેજ અને તમે આપેલા દસ્તાવેજો પરથી બનાવેલો છે. બિડ જમા કરતાં પહેલાં અમારી સાથે ખાતરી કરી લો.',
    status: { met: 'ઉપલબ્ધ', missing: 'નથી', expired: 'મુદત પૂરી', exempt: 'છૂટ', todo: 'તૈયાર કરો', review: 'પાકું કરો', na: 'લાગુ નથી', info: 'નોંધ' },
    wa: (r) => `${r.firm}: ${r.client}, બિડ ${r.bid} બંધ થશે ${r.closes}. ${r.verdictText}.${r.missing.length ? ` નથી: ${r.missing.join('; ')}.` : ''}${r.todo.length ? ` તૈયાર કરો: ${r.todo.join('; ')}.` : ''}`,
  },
};

export function reportStrings(lang) {
  return S[lang] || S.en;
}

export function whatsappText({ firm, client, bid, check, lang }) {
  const T = reportStrings(lang);
  return T.wa({
    firm: firm.name,
    client: client.legal_name,
    bid: bid.bid_number || `#${bid.id}`,
    closes: bid.bid_end_at ? fmtDateTime(bid.bid_end_at) : '—',
    verdictText: T.verdict[check.verdict],
    missing: check.items.filter((i) => i.mandatory && (i.status === 'missing' || i.status === 'expired')).map((i) => localTitle(i, lang)),
    todo: check.items.filter((i) => i.status === 'todo').map((i) => localTitle(i, lang)),
  });
}

export function clientReport(ctx, { firm, client, bid, check, lang }) {
  const T = reportStrings(lang);
  const items = check.items.filter((i) => i.group !== 'conditions' && i.status !== 'info');
  // Reasons come from codes so they read in the seller's language and never show consultant-only words
  // ("vault") or the name of the team member who set an override.
  const reasonFor = (i) => localReason(i, lang);
  const sec = (title, all) => {
    // Required items first; optional ones are marked so the seller does not chase them first.
    const list = [...all].sort((a, b) => Number(b.mandatory) - Number(a.mandatory));
    return list.length
      ? html`<section class="r-sec"><h2>${title} <span class="r-count">(${list.length})</span></h2><table class="r-table"><tbody>${list.map(
          (i) => html`<tr><td class="r-st r-${i.status}">${T.status[i.status] || i.status}</td><td><strong>${localTitle(i, lang)}</strong>${i.mandatory ? '' : html` <span class="r-small">(${T.optional})</span>`}${reasonFor(i) ? html`<div class="r-small">${reasonFor(i)}</div>` : ''}<div class="r-cite">${i.cites.map((c, k) => html`${k ? ' · ' : ''}${T.page} ${c.page} (${c.ref})`)}</div></td></tr>`,
        )}</tbody></table></section>`
      : '';
  };
  const wa = whatsappText({ firm, client, bid, check, lang });
  const langLink = (k, label) => (k === lang ? html`<strong aria-current="true">${label}</strong>` : html`<a href="?lang=${k}" lang="${k}">${label}</a>`);
  return html`<div class="report" lang="${lang}">
  <div class="r-actions no-print" lang="en">
    <button class="btn" type="button" data-print>Print / save as PDF</button>
    <a class="btn ghost" href="https://wa.me/${client.contact_phone ? `91${client.contact_phone}` : ''}?text=${encodeURIComponent(wa)}" target="_blank" rel="noopener">Send summary on WhatsApp</a>
    <span class="muted small">Language: ${langLink('en', 'English')} · ${langLink('hi', 'हिन्दी')} · ${langLink('gu', 'ગુજરાતી')}</span>
  </div>
  <header class="r-head">
    <div><div class="r-firm">${firm.name}</div>${firm.brand_note ? html`<div class="r-small">${firm.brand_note}</div>` : ''}${firm.phone || firm.email ? html`<div class="r-small">${[firm.phone, firm.email].filter(Boolean).join(' · ')}</div>` : ''}</div>
    <div class="r-date">${fmtDate(new Date().toISOString())}</div>
  </header>
  <h1>${T.title}</h1>
  <table class="r-meta"><tbody>
    <tr><th>${T.for}</th><td>${client.legal_name}${client.gstin ? ` (${client.gstin})` : ''}</td></tr>
    <tr><th>${T.bid}</th><td>${bid.bid_number || `#${bid.id}`} — ${bid.title || ''}</td></tr>
    ${bid.buyer ? html`<tr><th>${T.buyer}</th><td>${bid.buyer}</td></tr>` : ''}
    <tr><th>${T.closes}</th><td>${bid.bid_end_at ? fmtDateTime(bid.bid_end_at) : '—'}</td></tr>
  </tbody></table>
  <p class="r-verdict r-v-${check.verdict}">${T.verdict[check.verdict]}</p>
  ${sec(T.missing, items.filter((i) => i.status === 'missing' || i.status === 'expired'))}
  ${sec(T.todo, items.filter((i) => i.status === 'todo'))}
  ${sec(T.review, items.filter((i) => i.status === 'review'))}
  ${sec(T.ok, items.filter((i) => ['met', 'exempt', 'na'].includes(i.status)))}
  <footer class="r-foot"><p>${T.note}</p><p>${T.prepared}: ${firm.legal_name || firm.name}${firm.gstin ? ` · GSTIN ${firm.gstin}` : ''}</p></footer>
</div>`;
}

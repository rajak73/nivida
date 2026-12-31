// The client note of a bid that has no client record (client list switched off): the bid's checklist, written
// for the consultant's own client. It goes out under the consultant's firm name and phone and nothing else.
// The product name must never appear in it: not in the body, the footer, the page title (which becomes the
// file name and the PDF title when the page is saved as PDF), the WhatsApp text or any link.
// test/note.test.js searches every output for the product name.
import { html, fmtDate, fmtDateTime } from './ui.js';
import { localTitle } from './report-i18n.js';
import { config, featureOn } from '../config.js';
import { coverageBlock } from './coverage.js';

export const NOTE_LANGS = { en: 'English', hi: 'हिन्दी', gu: 'ગુજરાતી' };

// Hindi and Gujarati below were written by an AI model. Until a native reader has checked a language and it is
// listed in NOTE_LANGS_CHECKED, the note screen says so to the consultant (aiWordingCaution).
const N = {
  en: {
    title: 'Bid check note',
    for: 'For',
    bid: 'Bid',
    buyer: 'Buyer',
    closes: 'Bid closes',
    mark: { go: 'Go', check: 'Check', no_go: 'No-go' },
    overall: {
      go: () => 'Go: every point below is marked as met',
      check: (n) => `Check: ${n} point${n === 1 ? '' : 's'} still to be checked`,
      no_go: (n) => `No-go: ${n} point${n === 1 ? '' : 's'} cannot be met as things stand`,
    },
    sections: { eligibility: 'Eligibility', turnover: 'Turnover', experience: 'Past experience', emd: 'EMD', documents: 'Documents to upload', special_terms: 'Buyer’s special terms', other: 'Other points' },
    page: 'page',
    optional: 'optional',
    ourNote: 'Our note',
    aiTag: 'AI',
    prepared: 'Prepared by',
    foot: 'This note is prepared from the bid files with the help of software. Please confirm with us before the bid is submitted.',
    ai: 'Points marked “AI” were read from the bid by an AI model.',
    toCheck: 'To check',
    more: (n) => `+${n} more`,
  },
  hi: {
    title: 'बोली जाँच नोट',
    for: 'किसके लिए',
    bid: 'बोली',
    buyer: 'खरीदार',
    closes: 'बोली बंद होने का समय',
    mark: { go: 'ठीक', check: 'जाँचना बाकी', no_go: 'पूरा नहीं' },
    overall: {
      go: () => 'ठीक: नीचे की हर बात पूरी मानी गई है',
      check: (n) => `जाँचना बाकी: ${n} बातें अभी जाँचनी हैं`,
      no_go: (n) => `पूरा नहीं: ${n} बातें अभी पूरी नहीं होतीं`,
    },
    sections: { eligibility: 'पात्रता', turnover: 'टर्नओवर', experience: 'पिछला अनुभव', emd: 'बयाना राशि (EMD)', documents: 'अपलोड करने के दस्तावेज़', special_terms: 'खरीदार की विशेष शर्तें', other: 'अन्य बातें' },
    page: 'पृष्ठ',
    optional: 'वैकल्पिक',
    ourNote: 'हमारी टिप्पणी',
    aiTag: 'AI',
    prepared: 'तैयार करने वाले',
    foot: 'यह नोट बोली की फ़ाइलों से सॉफ़्टवेयर की मदद से बना है। बोली जमा होने से पहले हमसे पुष्टि कर लें।',
    ai: '“AI” लिखी बातें बोली से एक AI मॉडल ने पढ़ी हैं।',
    toCheck: 'जाँचना बाकी',
    more: (n) => `+${n} और`,
  },
  gu: {
    title: 'બિડ તપાસ નોંધ',
    for: 'કોના માટે',
    bid: 'બિડ',
    buyer: 'ખરીદનાર',
    closes: 'બિડ બંધ થવાનો સમય',
    mark: { go: 'બરાબર', check: 'તપાસવાનું બાકી', no_go: 'પૂરું નથી' },
    overall: {
      go: () => 'બરાબર: નીચેની દરેક બાબત પૂરી ગણી છે',
      check: (n) => `તપાસવાનું બાકી: ${n} બાબતો હજુ તપાસવાની છે`,
      no_go: (n) => `પૂરું નથી: ${n} બાબતો હાલ પૂરી થતી નથી`,
    },
    sections: { eligibility: 'પાત્રતા', turnover: 'ટર્નઓવર', experience: 'અગાઉનો અનુભવ', emd: 'બાના રકમ (EMD)', documents: 'અપલોડ કરવાના દસ્તાવેજો', special_terms: 'ખરીદનારની ખાસ શરતો', other: 'અન્ય બાબતો' },
    page: 'પાનું',
    optional: 'વૈકલ્પિક',
    ourNote: 'અમારી નોંધ',
    aiTag: 'AI',
    prepared: 'તૈયાર કરનાર',
    foot: 'આ નોંધ બિડની ફાઇલો પરથી સોફ્ટવેરની મદદથી બનાવેલી છે. બિડ જમા કરતાં પહેલાં અમારી સાથે ખાતરી કરી લો.',
    ai: '“AI” લખેલી બાબતો બિડમાંથી AI મોડેલે વાંચી છે.',
    toCheck: 'તપાસવાનું બાકી',
    more: (n) => `+${n} વધુ`,
  },
};

export const noteStrings = (lang) => N[lang] || N.en;
export const noteLang = (lang, fallback = 'en') => (Object.hasOwn(NOTE_LANGS, String(lang)) ? String(lang) : fallback);

/**
 * Who a client note is from: the consultant's firm name and phone, and nothing else. The older extra lines
 * (tag line, email, legal name, GSTIN) come back only with FEATURE_NOTE_FIRM_DETAILS=1.
 */
export function noteIdentity(firm) {
  const extra = featureOn('noteFirmDetails');
  return {
    name: firm.name,
    phone: firm.phone || '',
    tagLine: extra ? firm.brand_note || '' : '',
    email: extra ? firm.email || '' : '',
    legal: extra ? `${firm.legal_name || firm.name}${firm.gstin ? ` · GSTIN ${firm.gstin}` : ''}` : '',
  };
}

/** The firm's lines at the top of a note. */
export function noteHead(firm) {
  const who = noteIdentity(firm);
  return html`<header class="r-head">
    <div><div class="r-firm">${who.name}</div>${who.tagLine ? html`<div class="r-small">${who.tagLine}</div>` : ''}${who.phone || who.email ? html`<div class="r-small">${[who.phone, who.email].filter(Boolean).join(' · ')}</div>` : ''}</div>
    <div class="r-date">${fmtDate(new Date().toISOString())}</div>
  </header>`;
}

/** "Prepared by" at the foot of a note. */
export function notePreparedBy(firm) {
  const who = noteIdentity(firm);
  return who.legal || [who.name, who.phone].filter(Boolean).join(' · ');
}

/** Shown to the consultant only (never printed): the wording of this language is an AI model's and is unchecked. */
export function aiWordingCaution(lang) {
  if (config.note.checkedLangs.includes(lang)) return '';
  return html`<p class="notice warn no-print" lang="en" role="status">The ${NOTE_LANGS[lang] || lang} wording of this note was written by an AI model. No native reader has checked it yet. Read it yourself before you send it.</p>`;
}

/** Buttons above a note: print, WhatsApp, the text to copy, the language. Never printed. */
export function noteActions({ text, lang, phone = '', back = null }) {
  const langLink = (k, label) => (k === lang ? html`<strong aria-current="true">${label}</strong>` : html`<a href="?lang=${k}" lang="${k}">${label}</a>`);
  return html`<div class="r-actions no-print" lang="en">
    ${back ? html`<a class="btn ghost" href="${back[0]}">← ${back[1]}</a>` : ''}
    <button class="btn" type="button" data-print>Print / save as PDF</button>
    <a class="btn ghost" href="https://wa.me/${phone ? `91${phone}` : ''}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Send summary on WhatsApp</a>
    <span class="muted small">Language: ${Object.entries(NOTE_LANGS).map(([k, label], i) => html`${i ? ' · ' : ''}${langLink(k, label)}`)}</span>
  </div>
  <details class="r-watext no-print" lang="en"><summary>Text for WhatsApp</summary><textarea readonly rows="7" aria-label="Text for WhatsApp">${text}</textarea><button class="btn small ghost" type="button" data-copy="${text}">Copy</button></details>
  <p class="muted small no-print" lang="en">To save as PDF, press “Print / save as PDF” and choose “Save as PDF”. If your browser adds its own header and footer (page address, date), switch “Headers and footers” off in the print window.</p>`;
}

const bidNo = (bid) => bid.bid_number || `#${bid.id}`;

/** Where a line of a note comes from: file name, page, and the row or clause. */
export const noteCite = (T, c) => `${c.file ? `${c.file}, ` : ''}${T.page} ${c.page} (${c.ref})`;

function overallText(T, checklist) {
  const n = checklist.mark === 'go' ? 0 : checklist.counts[checklist.mark];
  return T.overall[checklist.mark](n);
}

/** The short text for WhatsApp: firm name and phone, the bid, the overall mark, the open points. */
export function packNoteText({ firm, bid, checklist, lang }) {
  const T = noteStrings(lang);
  const who = noteIdentity(firm);
  const titles = (mark) => checklist.lines.filter((l) => l.mark === mark).map((l) => localTitle(l, lang));
  const short = (list, max = 6) => (list.length > max ? `${list.slice(0, max).join('; ')}; ${T.more(list.length - max)}` : list.join('; '));
  const noGo = titles('no_go');
  const check = titles('check');
  return [
    [who.name, who.phone].filter(Boolean).join(' · '),
    `${T.title}: ${checklist.label}`,
    `${T.bid}: ${bidNo(bid)}`,
    `${T.closes}: ${bid.bid_end_at ? fmtDateTime(bid.bid_end_at) : '—'}`,
    overallText(T, checklist),
    noGo.length ? `${T.mark.no_go}: ${short(noGo)}` : '',
    check.length ? `${T.toCheck}: ${short(check)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** The note itself. `checklist` is packChecklist() of the bid. */
export function packNote(ctx, { firm, bid, checklist, lang, coverage = null }) {
  const T = noteStrings(lang);
  const text = packNoteText({ firm, bid, checklist, lang });
  const anyAi = checklist.lines.some((l) => l.source === 'ai');
  const row = (l) => html`<tr><td class="r-st r-m-${l.mark}">${T.mark[l.mark]}</td><td><strong>${localTitle(l, lang)}</strong>${l.mandatory ? '' : html` <span class="r-small">(${T.optional})</span>`}${l.source === 'ai' ? html` <span class="r-small">[${T.aiTag}]</span>` : ''}${l.detail ? html`<div class="r-small" lang="en">${l.detail}</div>` : ''}${l.note && !l.auto ? html`<div class="r-small">${T.ourNote}: ${l.note}</div>` : ''}<div class="r-cite">${l.cites.map((c, k) => html`${k ? ' · ' : ''}${noteCite(T, c)}`)}</div></td></tr>`;
  const sec = (x) =>
    x.lines.length
      ? html`<section class="r-sec"><h2>${T.sections[x.id] || x.title} <span class="r-count">(${x.lines.length})</span></h2><table class="r-table"><tbody>${[...x.lines].sort((a, b) => Number(b.mandatory) - Number(a.mandatory)).map(row)}</tbody></table></section>`
      : '';
  return html`<div class="report note" lang="${lang}">
  ${noteActions({ text, lang, back: [`/bids/${bid.id}`, 'Back to the checklist'] })}
  ${aiWordingCaution(lang)}
  ${firm.phone ? '' : html`<p class="muted small no-print" lang="en">Your phone is not on this note yet. <a href="/settings">Add it in Settings</a>.</p>`}
  <table class="note-frame"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>
  ${noteHead(firm)}
  <h1>${T.title}</h1>
  <table class="r-meta"><tbody>
    <tr><th>${T.for}</th><td>${checklist.label}</td></tr>
    <tr><th>${T.bid}</th><td>${bidNo(bid)} — ${bid.title || ''}</td></tr>
    ${bid.buyer ? html`<tr><th>${T.buyer}</th><td>${bid.buyer}</td></tr>` : ''}
    <tr><th>${T.closes}</th><td>${bid.bid_end_at ? fmtDateTime(bid.bid_end_at) : '—'}</td></tr>
  </tbody></table>
  ${coverageBlock(coverage, { lang })}
  <p class="r-verdict r-v-${checklist.mark}">${overallText(T, checklist)}</p>
  ${checklist.sections.map(sec)}
  <footer class="r-foot"><p>${T.foot}${anyAi ? ` ${T.ai}` : ''}</p><p>${T.prepared}: ${notePreparedBy(firm)}</p></footer>
  </td></tr></tbody></table>
</div>`;
}

// The block "What we read and did not read", shown at the top of every checklist and every client note.
// The facts come from packCoverage() (src/extract/coverage.js); this file only words them.
import { html } from './ui.js';
import { FILE_KINDS } from '../extract/coverage.js';

// Hindi and Gujarati were written by an AI model (see aiWordingCaution in note.js).
const C = {
  en: {
    title: 'What we read and did not read',
    files: 'Files read',
    main: 'main bid PDF',
    kinds: FILE_KINDS,
    pages: (n) => `${n} page${n === 1 ? '' : 's'}`,
    allRead: 'all pages read',
    someRead: (r, t) => `${r} of ${t} pages read`,
    notChecked: 'pages were not checked for scans (read before this check existed): upload the file again',
    named: 'Other files the bid names',
    noneNamed: 'The main bid PDF names no other file of the buyer.',
    namedUnknown: 'Not known: the main bid PDF was read before this check existed. Upload it again.',
    onPage: (p) => `page ${p}`,
    uploaded: 'uploaded',
    missing: 'not uploaded, not read',
    notPdf: 'not a PDF: this kind of file is not read here',
    unread: 'Pages not read',
    unreadLine: (page, file) => `page ${page} of ${file} is a scan or image: not read`,
    onlyChars: (n) => `(only ${n} characters of text on it)`,
    noneUnread: 'Every page of the uploaded files had text that could be read.',
    corr: 'Corrigendum',
    corrNone: 'None uploaded. A bid PDF does not say whether the buyer issued a corrigendum later. Look at the bid page before you rely on this.',
    corrSome: (n) => `${n} uploaded. This list is made from the latest bid document.`,
    corrMention: (page, text) => `The bid text mentions a corrigendum on page ${page}: “${text}”`,
    std: (n) => `${n} link${n === 1 ? '' : 's'} to the portal’s standard terms and policy files ${n === 1 ? 'was' : 'were'} not opened and not read.`,
    special: 'Because of this, the buyer’s special terms stay at Check.',
  },
  hi: {
    title: 'हमने क्या पढ़ा और क्या नहीं पढ़ा',
    files: 'पढ़ी गई फ़ाइलें',
    main: 'मुख्य बोली PDF',
    kinds: { atc: 'खरीदार की ATC फ़ाइल', specification: 'विनिर्देश फ़ाइल', scope: 'कार्य-क्षेत्र (scope of work) फ़ाइल', boq: 'BOQ फ़ाइल', corrigendum: 'शुद्धिपत्र (corrigendum)', other: 'अन्य संलग्न फ़ाइल' },
    pages: (n) => `${n} पृष्ठ`,
    allRead: 'सभी पृष्ठ पढ़े गए',
    someRead: (r, t) => `${t} में से ${r} पृष्ठ पढ़े गए`,
    notChecked: 'पृष्ठों की स्कैन-जाँच नहीं हुई: फ़ाइल फिर से अपलोड करें',
    named: 'बोली में बताई गई अन्य फ़ाइलें',
    noneNamed: 'मुख्य बोली PDF में खरीदार की किसी और फ़ाइल का ज़िक्र नहीं है।',
    namedUnknown: 'पता नहीं: मुख्य बोली PDF इस जाँच से पहले पढ़ी गई थी। उसे फिर से अपलोड करें।',
    onPage: (p) => `पृष्ठ ${p}`,
    uploaded: 'अपलोड की गई',
    missing: 'अपलोड नहीं हुई, पढ़ी नहीं गई',
    notPdf: 'PDF नहीं है: इस तरह की फ़ाइल यहाँ नहीं पढ़ी जाती',
    unread: 'जो पृष्ठ नहीं पढ़े गए',
    unreadLine: (page, file) => `${file} का पृष्ठ ${page} स्कैन या चित्र है: पढ़ा नहीं गया`,
    onlyChars: (n) => `(उस पर केवल ${n} अक्षर का पाठ है)`,
    noneUnread: 'अपलोड की गई फ़ाइलों के हर पृष्ठ पर पढ़ने लायक पाठ था।',
    corr: 'शुद्धिपत्र (corrigendum)',
    corrNone: 'कोई अपलोड नहीं हुआ। बोली PDF से यह पता नहीं चलता कि खरीदार ने बाद में शुद्धिपत्र जारी किया या नहीं। बोली का पेज देख लें।',
    corrSome: (n) => `${n} अपलोड हुआ। यह सूची सबसे नए बोली दस्तावेज़ से बनी है।`,
    corrMention: (page, text) => `बोली के पाठ में पृष्ठ ${page} पर शुद्धिपत्र का ज़िक्र है: “${text}”`,
    std: (n) => `पोर्टल की मानक शर्तों और नीति फ़ाइलों के ${n} लिंक खोले नहीं गए और पढ़े नहीं गए।`,
    special: 'इसी कारण खरीदार की विशेष शर्तें “जाँचना बाकी” पर रहेंगी।',
  },
  gu: {
    title: 'અમે શું વાંચ્યું અને શું નથી વાંચ્યું',
    files: 'વાંચેલી ફાઇલો',
    main: 'મુખ્ય બિડ PDF',
    kinds: { atc: 'ખરીદનારની ATC ફાઇલ', specification: 'સ્પષ્ટીકરણ ફાઇલ', scope: 'કામના વ્યાપ (scope of work) ની ફાઇલ', boq: 'BOQ ફાઇલ', corrigendum: 'સુધારાપત્ર (corrigendum)', other: 'અન્ય જોડેલી ફાઇલ' },
    pages: (n) => `${n} પાનાં`,
    allRead: 'બધાં પાનાં વંચાયાં',
    someRead: (r, t) => `${t} માંથી ${r} પાનાં વંચાયાં`,
    notChecked: 'પાનાંની સ્કેન-તપાસ થઈ નથી: ફાઇલ ફરી અપલોડ કરો',
    named: 'બિડમાં જણાવેલી અન્ય ફાઇલો',
    noneNamed: 'મુખ્ય બિડ PDF માં ખરીદનારની બીજી કોઈ ફાઇલનો ઉલ્લેખ નથી.',
    namedUnknown: 'ખબર નથી: મુખ્ય બિડ PDF આ તપાસ પહેલાં વંચાઈ હતી. તેને ફરી અપલોડ કરો.',
    onPage: (p) => `પાનું ${p}`,
    uploaded: 'અપલોડ થઈ',
    missing: 'અપલોડ નથી થઈ, વંચાઈ નથી',
    notPdf: 'PDF નથી: આ પ્રકારની ફાઇલ અહીં વંચાતી નથી',
    unread: 'જે પાનાં વંચાયાં નથી',
    unreadLine: (page, file) => `${file} નું પાનું ${page} સ્કેન અથવા ચિત્ર છે: વંચાયું નથી`,
    onlyChars: (n) => `(તેના પર માત્ર ${n} અક્ષરનું લખાણ છે)`,
    noneUnread: 'અપલોડ કરેલી ફાઇલોના દરેક પાના પર વાંચી શકાય તેવું લખાણ હતું.',
    corr: 'સુધારાપત્ર (corrigendum)',
    corrNone: 'કોઈ અપલોડ થયું નથી. બિડ PDF પરથી ખબર પડતી નથી કે ખરીદનારે પછીથી સુધારાપત્ર બહાર પાડ્યું કે નહીં. બિડનું પેજ જોઈ લો.',
    corrSome: (n) => `${n} અપલોડ થયું. આ યાદી સૌથી નવા બિડ દસ્તાવેજ પરથી બની છે.`,
    corrMention: (page, text) => `બિડના લખાણમાં પાના ${page} પર સુધારાપત્રનો ઉલ્લેખ છે: “${text}”`,
    std: (n) => `પોર્ટલની પ્રમાણભૂત શરતો અને નીતિ ફાઇલોની ${n} લિંક ખોલી નથી અને વાંચી નથી.`,
    special: 'આ કારણે ખરીદનારની ખાસ શરતો “તપાસવાનું બાકી” પર રહેશે.',
  },
};

export const coverageStrings = (lang) => C[lang] || C.en;

const pageList = (pages) => (pages.length > 4 ? `${pages.slice(0, 4).join(', ')}…` : pages.join(', '));

/** The block itself. `cov` is coverageOf() of the bid; `level` is the heading level it sits under. */
export function coverageBlock(cov, { lang = 'en', level = 2 } = {}) {
  if (!cov) return '';
  const T = coverageStrings(lang);
  const head = (text) => (level === 2 ? html`<h2 class="cov-title">${text}</h2>` : html`<h3 class="cov-title">${text}</h3>`);
  const mainKnown = cov.files[0].checked;
  const file = (f) => {
    const what = f.kind === 'main' ? T.main : T.kinds[f.kind] || T.kinds.other;
    const read = !f.checked ? T.notChecked : f.unread.length ? T.someRead(f.pages - f.unread.length, f.pages) : T.allRead;
    return html`<li><strong>${f.name}</strong> — ${what}, ${T.pages(f.pages)}: <span class="${f.checked && !f.unread.length ? 'cov-ok' : 'cov-no'}">${read}</span></li>`;
  };
  const ref = (r) => {
    const ok = r.status === 'uploaded';
    return html`<li>${r.label}${r.fileName && r.fileName !== r.label ? html` <span class="cov-file">(${r.fileName})</span>` : ''}, ${T.onPage(pageList(r.pages))}: <span class="${ok ? 'cov-ok' : 'cov-no'}">${ok ? html`${T.uploaded}${r.matched ? html` (${r.matched})` : ''}` : T.missing}</span>${!ok && !r.readable ? html` <span class="cov-file">(${T.notPdf})</span>` : ''}</li>`;
  };
  return html`<section class="cov" lang="${lang}" aria-label="${T.title}">
    ${head(T.title)}
    <h4>${T.files} (${cov.files.length})</h4>
    <ul>${cov.files.map(file)}</ul>
    <h4>${T.named} (${cov.references.length})</h4>
    ${cov.references.length ? html`<ul>${cov.references.map(ref)}</ul>` : html`<p>${mainKnown ? T.noneNamed : T.namedUnknown}</p>`}
    <h4>${T.unread} (${cov.unread.length})</h4>
    ${cov.unread.length ? html`<ul>${cov.unread.map((u) => html`<li class="cov-no">${T.unreadLine(u.page, u.file)}${u.chars ? ` ${T.onlyChars(u.chars)}` : ''}</li>`)}</ul>` : html`<p>${cov.unchecked.length ? T.notChecked : T.noneUnread}</p>`}
    <h4>${T.corr}</h4>
    <p>${cov.corrigendum.uploaded ? T.corrSome(cov.corrigendum.uploaded) : T.corrNone}</p>
    ${cov.corrigendum.mentions.length ? html`<ul>${cov.corrigendum.mentions.map((m) => html`<li class="${cov.corrigendum.uploaded ? '' : 'cov-no'}">${T.corrMention(m.page, m.text)}</li>`)}</ul>` : ''}
    ${cov.standardLinks ? html`<p class="cov-file">${T.std(cov.standardLinks)}</p>` : ''}
    ${cov.specialTerms.length ? html`<p class="cov-no"><strong>${T.special}</strong></p>` : ''}
  </section>`;
}

// Turn a parsed bid into a checklist of requirements, each with page citations.
//
// Sources, in order of confidence:
//   1. Structured fields from the bid table (turnover, experience, EMD, documents required ...): high.
//   2. Rules over the buyer-added ATC clauses (ISO, OEM authorisation, EPF/ESIC, office in state ...): medium.
//   3. ATC clauses with mandatory wording that no rule understood: "review" items a person must read.
//   4. (Optional) an AI pass over ATC clauses only, merged by the caller (see ai.js).

import { parseIndianAmount } from '../lib/money.js';
import { docLabel, PER_BID_DOCS } from './taxonomy.js';

const lc = (s) => String(s || '').toLowerCase();
const yes = (v) => /^\s*yes\b/i.test(String(v || ''));
const no = (v) => /^\s*no\b/i.test(String(v || ''));

/** "Yes | Complete" / "Yes | Partial Experience - 2 years" / "No" */
export function relaxation(v) {
  const s = String(v || '');
  if (!yes(s)) return { allowed: false };
  return { allowed: true, partial: /partial/i.test(s), note: s.replace(/^\s*yes\s*\|?\s*/i, '').trim() };
}

/** Pull the sentence around a match for a citation quote (max ~260 chars). */
export function quoteAround(text, index, len = 0) {
  const t = String(text || '');
  if (!t) return '';
  let start = Math.max(0, t.lastIndexOf('. ', index) + 1);
  if (index - start > 200) start = Math.max(0, index - 120);
  let end = t.indexOf('. ', index + len);
  end = end < 0 ? t.length : end + 1;
  if (end - start > 260) end = Math.min(t.length, Math.max(index + len + 60, start + 260));
  return t.slice(start, end).trim();
}

// Template sentences every bid carries; they never ask for anything specific.
const BOILERPLATE = [
  /liable to be rejected if they don'?t upload any of the certificates/i,
  /^bidder to refer attached document/i,
];
// Bid-stage wording (what to submit with the offer) versus contract-stage duties (after award).
const BID_STAGE = /\b(bid|bidder|bidding|tender|offer|along ?with|participat\w*|qualif\w*|eligib\w*|prior to|before (the )?(bid|submission)|upload\w*)\b/i;
const CONTRACT_STAGE =
  /\b(after (the )?award|successful bidder|l-?1 bidder|during the (contract|currency)|contract period|after placement|within \d+ days (from|of) (the )?(date of )?(loi|po|award|contract)|(sent|supplied|submitted|furnished) (along ?with|with) (the )?(supply|supplies|consignment|material|invoice|bill)|at the time of (supply|delivery|inspection|installation)|consignee inspection|invoices? (raised|submitted)|performance (guarantee|security|bank guarantee) bond|generating (the )?invoice|claiming (the )?payment|for (release of )?payment|^\s*successful bidder)\b/i;

const MANDATORY =
  /\b(must|shall|mandatory|compulsor(y|ily)|required|should|liable to be rejected|has to|have to|needs? to|necessary)\b|\b(bidders?|sellers?|vendors?|firms?|agenc(y|ies)|contractors?|oems?|tenderers?)\s+(to|are to|is to)\s+(upload|submit|provide|furnish|enclose|attach|produce)\b|\bto be (uploaded|submitted|enclosed|furnished|attached|provided)\b|\bupload(ed)?\b[^.]{0,60}\b(with|along ?with) (the )?(bid|offer|tender)\b/i;
const ACTION = /\b(submit|upload|provide|furnish|attach|enclose|possess|produce|have (a )?valid|registered|registration)\b/i;

/**
 * ATC rules: pattern -> what it asks for. `doc` = vault document type(s); `prepare` = per-bid document;
 * `action` = something to do (with an optional deadline). The first rule that matches a sentence wins
 * for that sentence; one clause can produce several requirements.
 */
const ATC_RULES = [
  { re: /\biso\s*[-:]?\s*9001\b/i, doc: ['iso_9001'] },
  { re: /\biso\s*[-:]?\s*14001\b/i, doc: ['iso_14001'] },
  { re: /\biso\s*[-:]?\s*45001\b|\bohsas\s*[-:]?\s*18001\b/i, doc: ['iso_45001'] },
  { re: /\biso\s*[-:/]?\s*(iec\s*)?27001\b/i, doc: ['iso_27001'] },
  { re: /\biso\s*[-:/]?\s*(iec\s*)?20000\b/i, doc: ['iso_20000'] },
  { re: /\bbis\b(?! ?(standard|specification))|\bisi mark\b|bureau of indian standards|\bcm\/l\b/i, doc: ['bis_license'] },
  { re: /\b(oem|manufacturer'?s?)\b[^.]{0,40}\bauthori[sz]ation\b|\bmaf\b|\bauthori[sz]ed (dealers?|distributors?|resellers?|channel partners?)\b/i, doc: ['oem_authorization'] },
  { re: /\bnabl\b|\btest (report|certificate)s?\b|\btype[- ]test/i, doc: ['test_report'] },
  { re: /\bepfo?\b|\bprovident fund\b/i, doc: ['epf_registration'] },
  { re: /\besic?\b|employees'? state insurance/i, doc: ['esic_registration'] },
  { re: /contract labou?r[^.]{0,60}licen[cs]e|\blabou?r licen[cs]e\b/i, doc: ['labour_licence'] },
  { re: /\bpsara\b|private security agenc(y|ies) \(regulation\)/i, doc: ['psara_licence'] },
  {
    re: /non[- ]?black ?list|not (been |be )?(black ?listed|debarred|banned)|(undertaking|declaration|affidavit|certificate)[^.]{0,60}\b(black ?list|debar|ban)|black ?list(ed|ing)? (undertaking|declaration|affidavit|certificate)/i,
    doc: ['non_blacklisting'],
  },
  { re: /\bsolvency\b/i, doc: ['solvency_certificate'] },
  { re: /\bnet ?worth\b/i, doc: ['networth_certificate'] },
  { re: /income[- ]?tax returns?|\bitrs?\b/i, doc: ['itr'] },
  { re: /balance ?sheets?|profit (and|&) loss/i, doc: ['balance_sheet'] },
  { re: /\bgstr|\bgst returns?\b|gst challans?/i, doc: ['gst_returns'] },
  { re: /\bgst(in)?\b[^.]{0,40}\b(registration|certificate|approval|copy|registered)\b|\bregistered (with|under) gst\b|\bcopy of (the )?gst(in| registration)?\b/i, doc: ['gst_certificate'] },
  { re: /cancel+ed cheque|bank mandate form|\bbank (account )?details\b[^.]{0,40}\b(submit|upload|provide|furnish)/i, doc: ['bank_details'] },
  { re: /memorandum (and|&) articles of association|certificate of incorporation|incorporation certificate|partnership deed/i, doc: ['incorporation_certificate'] },
  { re: /audited (annual )?financial statements?/i, doc: ['balance_sheet'] },
  { re: /\bfinancial worth\b/i, doc: ['networth_certificate'] },
  { re: /(copies of|copy of|self[- ]certified|submit|upload|enclose)[^.]{0,30}\b(purchase|work|supply) orders?\b|\bcontract copies\b/i, doc: ['work_order'] },
  { re: /\bpan\b[^.]{0,20}\b(card|copy|number|no\.?)\b|copy of (the )?pan\b/i, doc: ['pan_card'] },
  { re: /\budyam\b|udyog aadhaa?r|\bmsm?e\b[^.]{0,30}\b(registration|certificate|documents?)\b/i, doc: ['udyam_certificate'] },
  { re: /\bnsic\b/i, doc: ['nsic_certificate'] },
  { re: /\bdpiit\b|recogni[sz]ed start-?up/i, doc: ['dpiit_certificate'] },
  { re: /\btrade licen[cs]e\b/i, doc: ['trade_licence'] },
  { re: /registration of (the )?firm|firm'?s? registration|registration certificate of (the )?firm/i, doc: ['incorporation_certificate'] },
  { re: /\b(office )?establishment (certificate|registration)\b/i, doc: ['shops_establishment'] },
  { re: /\bit returns?\b|\bincome tax returns?\b/i, doc: ['itr'] },
  { re: /registered with (the )?income tax/i, doc: ['pan_card'] },
  { re: /\bmedical device licen[cs]e\b|\bmdr\b[^.]{0,40}licen[cs]e/i, doc: ['drug_license'] },
  { re: /shops? (and|&) establishments?/i, doc: ['shops_establishment'] },
  { re: /\bfssai\b|food safety (and|&) standards/i, doc: ['fssai_license'] },
  { re: /\bdrugs? licen[cs]e\b|\bdrug (manufacturing|sale) licen[cs]e/i, doc: ['drug_license'] },
  { re: /electrical (contractor'?s? )?licen[cs]e|licen[cs]ed electrical contractor|electrical supervisor[^.]{0,40}licen[cs]e/i, doc: ['electrical_license'] },
  { re: /pollution control board|\b[sc]pcb\b|consent to (operate|establish)/i, doc: ['pollution_consent'] },
  { re: /power of attorney|board resolution|authori[sz]ation letter (for|of) (the )?(signatory|bidder)|authority to sign/i, doc: ['power_of_attorney'] },
  { re: /\b(eft|electronic fund transfer|ecs|nach)\b[^.]{0,40}(form|mandate|authori[sz]ation|details)/i, doc: ['bank_details'] },
  {
    re: /\b(office|branch|service (centres?|centers?)|workshop|godown|warehouse)\b[^.]{0,80}\b(located|situated|in the (state|district|city)|in (india|the consignee'?s? (state|district|city))|within (the )?(state|district|city|\d+\s*km))|\bregistered office in [A-Z][a-z]+|service (centres?|centers?) near (the )?consignee|geographical presence|\b(functional|local|own)\s+service\s+(centres?|centers?|stations?)\b|\bservice\s+(centres?|centers?)\s+(in|at|near|within)\b/i,
    doc: ['office_proof'],
    title: 'Office / service centre in the required location',
  },
  { re: /escalation matrix/i, doc: ['escalation_matrix'] },
  { re: /toll[- ]?free|dedicated\s*\/?\s*(toll[- ]?free\s*)?(telephone|phone|contact) (no|number)/i, doc: ['support_number'] },
  { re: /\bclass[- ]?i\b[^.]{0,40}local supplier|local content (certificate|declaration)|declaration (of|regarding) (minimum )?local content|certificate[^.]{0,60}(percentage of )?local content|make in india[^.]{0,30}(certificate|declaration|authori[sz]ation)/i, prepare: 'mii_declaration' },
  { re: /point[- ]?(to[- ]point|wise) (compliance|confirmation)|compliance (statement|sheet|matrix)\s*(to|of|against|with) (all |the )*(technical )?specifications?|technical compliance\b|\bcompliance (report|certificate)\b|confirmation of (the )?specifications?/i, prepare: 'boq_compliance' },
  { re: /\bdata ?sheets?\b|\btechnical (bid|proposal|literature|catalogue|brochure)\b|\b(product )?(catalogue|brochure|literature)\b[^.]{0,40}\b(upload|submit|enclose)|photograph of (the )?items?|\bdrawings?\b[^.]{0,40}\b(upload|submit)/i, prepare: 'technical_proposal' },
  { re: /integrity pact/i, prepare: 'undertaking' },
  { re: /\b(confirmation|acceptance|accept)\b[^.]{0,20}\b(to|of)?\s*(all )?(the )?(commercial terms|terms (and|&) conditions|atc|gtc)\b/i, prepare: 'undertaking' },
  { re: /bid secur(ity|ing) declaration/i, prepare: 'bid_security_declaration' },
  { re: /^(?!.*\bin lieu of\b).*\b(earnest money|emd)\b[^.]{0,80}\b(submit|deposit|furnish|pay|amount of|in original|demand draft|\d+(\.\d+)?\s*%|rs\.?\s*\d)/i, prepare: 'emd_instrument', title: 'EMD asked in the buyer\u2019s terms' },
  { re: /\b(undertaking|affidavit|self[- ]declaration|declaration)\b/i, prepare: 'undertaking', needsMandatory: true },
  {
    re: /\b(hard ?cop(y|ies)|physical(ly)?\b(?! form as a pre-requisite)|original (copy of )?(emd|bank draft|demand draft|dd|bank guarantee|bg|fdr|documents?|affidavit|certificates?))\b[^.]{0,80}\b(deliver|submit|send|reach)|\b(deliver(y|ed)?|submi(t|ssion)|send)\s+(of\s+)?(the\s+)?(hard ?cop(y|ies)|originals?\s+(of\s+)?(the\s+)?(emd|dd|demand draft|bank draft|bank guarantee|bg|fdr|documents?|certificates?|affidavit))\b|\bsealed (envelope|cover)\b|\bsubmission of (the )?originals?\b|\boriginal stamp(ed)? papers?\b/i,
    action: 'physical',
    title: 'Deliver hard copies to the buyer',
  },
  { re: /\b(financial|price|commercial) bid\b[^.]{0,60}\b(upload|submit|cover)|\bcover[- ]?(2|ii)\b[^.]{0,40}\b(price|financial)/i, prepare: 'price_breakup' },
  { re: /pre[- ]?bid (meeting|conference)/i, action: 'prebid', title: 'Attend the pre-bid meeting' },
  { re: /\bsite visit\b|visit the site|inspect the site/i, action: 'site_visit', title: 'Visit the site before bidding' },
  { re: /\b(presentation|demonstration|proof of concept|\bpoc\b)\b|\b(presentation|interview) venue\b/i, action: 'presentation', title: 'Presentation or demonstration' },
  { re: /\bsamples?\b[^.]{0,60}\b(submit|send|deliver|provide|approval)|\b(submit|send|provide|deliver)\b[^.]{0,40}\bas (a )?samples?\b|\bsamples? demonst/i, action: 'sample', title: 'Submit samples' },
];

// Bare document names inside a list that a "documents required / all documents / following documents" phrase introduces.
const LIST_INTRO = /\b(documents? (required|to be (submitted|uploaded|enclosed))|all (the )?documents|following documents|upload(ed)? all|copies of|details of [^.]{0,40}\bto be uploaded)\b/i;
const LIST_TOKENS = [
  [/\bgst(in)?\b/i, 'gst_certificate'],
  [/\bpan\b/i, 'pan_card'],
  [/\bitrs?\b|\bit returns?\b/i, 'itr'],
  [/\bturnover\b/i, 'ca_turnover_certificate'],
  [/\budyam\b|\bmsme?\b/i, 'udyam_certificate'],
  [/\bepfo?\b|\bpf\b/i, 'epf_registration'],
  [/\besic?\b/i, 'esic_registration'],
  [/\biso\b/i, 'iso_9001'],
  [/\bbis\b/i, 'bis_license'],
  [/\bnabl\b|\btest reports?\b/i, 'test_report'],
];

// ATC categories that are contract conditions (shown for information) unless a rule above matches.
const INFO_CATEGORIES = /^(generic|warranty|payment|rate contract|scope of supply|inspection|forms of emd and pbg|purchase preference)/i;

function cite(page, ref, quote) {
  return { page, ref, quote: String(quote || '').replace(/\s+/g, ' ').trim().slice(0, 320) };
}

function addReq(list, req) {
  // Merge requirements that ask for the same thing (same key): keep all citations.
  const found = list.find((r) => r.key === req.key);
  if (found) {
    for (const c of req.cites) if (!found.cites.some((x) => x.ref === c.ref && x.page === c.page)) found.cites.push(c);
    found.mandatory = found.mandatory || req.mandatory;
    if (req.detail && !found.detail.includes(req.detail)) found.detail = [found.detail, req.detail].filter(Boolean).join(' ');
    return found;
  }
  list.push({ detail: '', exemptions: {}, params: {}, ...req });
  return req;
}

const sentences = (t) =>
  String(t || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.;])\s+(?=[A-Z0-9(])/)
    .filter((s) => s.trim());

/** Days after bid end for hard-copy delivery etc.: "within 5 days of Bid End date". */
function daysAfter(text) {
  const m = String(text).match(/within\s+(\d{1,3})\s*(working\s+)?days?/i);
  return m ? Number(m[1]) : null;
}

export function buildRequirements(bid) {
  const f = bid.fields || {};
  const reqs = [];
  const cleanLabel = (l) => String(l || '').replace(/^(?:(?:\(?\d+\(?\d*|%|\(%\))\s+)+/, '').replace(/^L1\+X%\s+/, '').trim();
  const fieldCite = (key) => (f[key] ? [cite(f[key].page, `Bid details: ${cleanLabel(f[key].label)}`, `${cleanLabel(f[key].label)}: ${f[key].value}`)] : []);
  const docsRequired = lc(f.docs_required?.value);
  const mseRelax = relaxation(f.mse_relaxation?.value);
  const startupRelax = relaxation(f.startup_relaxation?.value);
  const mseTurnover = f.mse_turnover_relaxation ? relaxation(f.mse_turnover_relaxation.value) : null;
  const startupTurnover = f.startup_turnover_relaxation ? relaxation(f.startup_turnover_relaxation.value) : null;
  // 2024 bids: one "MSE Exemption for Years of Experience and Turnover" flag covers both.
  const relaxCoversTurnover = (lbl) => /turnover/i.test(lbl || '');

  // 1. Turnover
  const turnoverPaise = parseIndianAmount(f.bidder_turnover?.value);
  if (f.bidder_turnover && turnoverPaise) {
    const mseT = mseTurnover || (relaxCoversTurnover(f.mse_relaxation?.label) ? mseRelax : { allowed: false });
    const stT = startupTurnover || (relaxCoversTurnover(f.startup_relaxation?.label) ? startupRelax : { allowed: false });
    addReq(reqs, {
      key: 'turnover',
      group: 'eligibility',
      title: 'Minimum average annual turnover (last 3 financial years)',
      check: { type: 'turnover', minPaise: turnoverPaise, years: 3 },
      docTypes: ['ca_turnover_certificate', 'balance_sheet'],
      mandatory: true,
      exemptions: { mse: mseT.allowed && !mseT.partial, startup: stT.allowed && !stT.partial, partialNote: mseT.partial ? mseT.note : '' },
      cites: [...fieldCite('bidder_turnover'), ...fieldCite('mse_turnover_relaxation'), ...(relaxCoversTurnover(f.mse_relaxation?.label) ? fieldCite('mse_relaxation') : [])],
      confidence: 'high',
      source: 'field',
    });
  } else if (/bidder turnover/.test(docsRequired)) {
    addReq(reqs, {
      key: 'turnover',
      group: 'eligibility',
      title: 'Bidder turnover documents',
      check: { type: 'docs' },
      docTypes: ['ca_turnover_certificate', 'balance_sheet'],
      mandatory: true,
      cites: fieldCite('docs_required'),
      confidence: 'high',
      source: 'field',
    });
  }

  // 2. OEM turnover
  const oemPaise = parseIndianAmount(f.oem_turnover?.value);
  if ((f.oem_turnover && oemPaise) || /oem annual turnover/.test(docsRequired)) {
    addReq(reqs, {
      key: 'oem_turnover',
      group: 'eligibility',
      title: 'OEM average annual turnover',
      detail: oemPaise ? 'The OEM of the offered product must meet this turnover; upload the OEM’s CA certificate.' : '',
      check: { type: 'docs', minPaise: oemPaise || null },
      docTypes: ['oem_turnover_certificate'],
      mandatory: true,
      exemptions: { mseOem: mseRelax.allowed },
      cites: [...fieldCite('oem_turnover'), ...fieldCite('docs_required')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 3. Years of experience
  const years = Number((String(f.experience_years?.value || '').match(/(\d{1,2})\s*year/i) || [])[1] || 0);
  if (years || /experience criteria/.test(docsRequired)) {
    addReq(reqs, {
      key: 'experience',
      group: 'eligibility',
      title: years ? `${years} year(s) of past experience in similar supply or service` : 'Past experience documents',
      detail: 'Contracts or orders for each financial year, ending March before bid opening, to Central/State Government, PSU or similar buyers.',
      check: { type: 'experience', years: years || null },
      docTypes: ['experience_certificate', 'work_order'],
      mandatory: true,
      exemptions: { mse: mseRelax.allowed && !mseRelax.partial, startup: startupRelax.allowed && !startupRelax.partial, partialNote: mseRelax.partial ? mseRelax.note : '' },
      cites: [...fieldCite('experience_years'), ...fieldCite('mse_relaxation'), ...fieldCite('startup_relaxation')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 4. Past performance (% of bid quantity supplied in one of the last 3 years)
  const pp = Number((String(f.past_performance?.value || '').match(/(\d{1,3})/) || [])[1] || 0);
  if (pp || /past performance/.test(docsRequired)) {
    addReq(reqs, {
      key: 'past_performance',
      group: 'eligibility',
      title: pp ? `Past performance: supplied ${pp}% of the bid quantity in one of the last 3 financial years` : 'Past performance documents',
      detail: 'Purchase orders with proof of supply (CRAC or invoices) of similar category products.',
      check: { type: 'docs', percent: pp || null },
      docTypes: ['work_order', 'experience_certificate'],
      mandatory: true,
      cites: [...fieldCite('past_performance'), ...fieldCite('docs_required')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 5. Similar services (three of 40% / two of 50% / one of 80% of estimated cost)
  if (yes(f.past_experience_required?.value)) {
    const note = (bid.notes || []).find((n) => /similar completed services? costing not less than/i.test(n.text));
    addReq(reqs, {
      key: 'similar_services',
      group: 'eligibility',
      title: 'Similar completed services in the last 3 financial years',
      detail: 'Three similar services of at least 40% of the estimated cost, or two of 50%, or one of 80%.',
      check: { type: 'docs' },
      docTypes: ['experience_certificate', 'work_order'],
      mandatory: true,
      cites: [...fieldCite('past_experience_required'), ...(note ? [cite(note.page, 'Bid clause: past experience of similar services', note.text)] : [])],
      confidence: 'high',
      source: 'field',
    });
  }

  // 6. OEM authorisation
  if (/oem authori[sz]ation/.test(docsRequired)) {
    addReq(reqs, {
      key: 'doc:oem_authorization',
      group: 'documents',
      title: docLabel('oem_authorization'),
      detail: 'Needed when the bidder is not the OEM of the offered product.',
      check: { type: 'docs', unlessOem: true },
      docTypes: ['oem_authorization'],
      mandatory: true,
      cites: fieldCite('docs_required'),
      confidence: 'high',
      source: 'field',
    });
  }
  if (/compliance of boq/.test(docsRequired)) {
    addReq(reqs, {
      key: 'prepare:boq_compliance',
      group: 'prepare',
      title: PER_BID_DOCS.boq_compliance,
      check: { type: 'prepare' },
      docTypes: [],
      mandatory: true,
      cites: fieldCite('docs_required'),
      confidence: 'high',
      source: 'field',
    });
  }
  if (yes(f.price_breakup_required?.value) || yes(f.financial_docs_required?.value) || f.excel_upload) {
    addReq(reqs, {
      key: 'prepare:price_breakup',
      group: 'prepare',
      title: f.excel_upload ? `Fill and upload the buyer's Excel sheet (${f.excel_upload.value})` : PER_BID_DOCS.price_breakup,
      check: { type: 'prepare' },
      docTypes: [],
      mandatory: true,
      cites: [...fieldCite('price_breakup_required'), ...fieldCite('financial_docs_required'), ...fieldCite('excel_upload')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 7. EMD
  const emdPaise = parseIndianAmount(f.emd_amount?.value);
  if (emdPaise && !no(f.emd_required?.value)) {
    addReq(reqs, {
      key: 'emd',
      group: 'emd',
      title: `Earnest money deposit (EMD) of ₹${(emdPaise / 100).toLocaleString('en-IN')}`,
      detail: 'Micro and small manufacturers (goods) and service providers (services) with Udyam registration, and DPIIT startups, are exempt under the GeM terms. Traders are not exempt.',
      check: { type: 'emd', amountPaise: emdPaise },
      docTypes: ['udyam_certificate', 'dpiit_certificate'],
      mandatory: true,
      exemptions: { mse: true, startup: true, notTrader: true },
      params: { bank: f.emd_bank?.value || '' },
      cites: [...fieldCite('emd_amount'), ...fieldCite('emd_bank')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 8. Make in India
  if (yes(f.mii_compliance?.value) || yes(f.mii_purchase_preference?.value)) {
    addReq(reqs, {
      key: 'prepare:mii_declaration',
      group: 'prepare',
      title: PER_BID_DOCS.mii_declaration,
      detail: yes(f.mii_compliance?.value) ? 'Only Class-I and Class-II local suppliers may bid.' : 'Needed to claim the Make in India purchase preference.',
      check: { type: 'prepare' },
      docTypes: [],
      mandatory: yes(f.mii_compliance?.value),
      cites: [...fieldCite('mii_compliance'), ...fieldCite('mii_purchase_preference')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 9. MSE purchase preference (Udyam needed to claim it)
  if (yes(f.mse_purchase_preference?.value)) {
    addReq(reqs, {
      key: 'mse_preference',
      group: 'info',
      title: 'MSE purchase preference applies',
      detail: `Micro and small manufacturers/service providers with a valid Udyam registration can match L1 if within ${f.mse_pp_margin?.value ? `L1+${String(f.mse_pp_margin.value).replace(/\D+/g, '') || 'X'}%` : 'the margin'}. Traders are excluded.`,
      check: { type: 'info', wantsDoc: 'udyam_certificate' },
      docTypes: ['udyam_certificate'],
      mandatory: false,
      cites: [...fieldCite('mse_purchase_preference'), ...fieldCite('mse_pp_margin')],
      confidence: 'high',
      source: 'field',
    });
  }

  // 9b. BIS marking required for the product (table row "BIS Required: Yes")
  if (yes(f.bis_required?.value) || bid.signals?.bis) {
    addReq(reqs, {
      key: 'doc:bis_license',
      group: 'documents',
      title: docLabel('bis_license'),
      check: { type: 'docs' },
      docTypes: ['bis_license'],
      mandatory: true,
      cites: f.bis_required ? fieldCite('bis_required') : [cite(bid.signals.bis.page, 'Bid details: BIS Required', bid.signals.bis.text)],
      confidence: 'high',
      source: 'field',
    });
  }
  // 9c. Pre-bid meeting (table) and technical presentation (QCBS notes)
  if (f.prebid_datetime?.value || f.prebid_venue?.value) {
    addReq(reqs, {
      key: 'action:prebid',
      group: 'actions',
      title: 'Attend the pre-bid meeting',
      detail: [f.prebid_datetime?.value, f.prebid_venue?.value].filter(Boolean).join(' · '),
      check: { type: 'action' },
      docTypes: [],
      mandatory: false,
      cites: [...fieldCite('prebid_datetime'), ...fieldCite('prebid_venue')],
      confidence: 'high',
      source: 'field',
    });
  }
  if (bid.signals?.presentation)
    addReq(reqs, {
      key: 'action:presentation',
      group: 'actions',
      title: 'Presentation or demonstration',
      detail: bid.signals.presentation.text,
      check: { type: 'action' },
      docTypes: [],
      mandatory: true,
      cites: [cite(bid.signals.presentation.page, 'Bid details', bid.signals.presentation.text)],
      confidence: 'high',
      source: 'field',
    });
  if (bid.signals?.geoPresence)
    addReq(reqs, {
      key: 'doc:office_proof',
      group: 'documents',
      title: 'Office / service centre in the required location',
      detail: bid.signals.geoStates ? `States: ${bid.signals.geoStates.text}` : 'Registered office in the consignee\u2019s state.',
      check: { type: 'docs', states: bid.signals.geoStates?.text || '' },
      docTypes: ['office_proof'],
      mandatory: true,
      cites: [cite(bid.signals.geoPresence.page, 'Bid details: geographical presence', bid.signals.geoPresence.text)],
      confidence: 'high',
      source: 'field',
    });

  // 9d. Technical-specification rows that demand a licence or certificate ("Availability of valid FSSAI Licence | Yes").
  const spec = bid.specLines || [];
  const isAnswer = (line, v) => (line?.cells || []).some((c) => c.toLowerCase() === v);
  for (let i = 0; i < spec.length; i++) {
    if (!/\b(licen[cs]e|certificat\w*|registration|approval)\b/i.test(spec[i].text)) continue;
    if (isAnswer(spec[i], 'no')) continue; // "BIS Certification | No"
    if (![spec[i - 1], spec[i], spec[i + 1]].some((x) => isAnswer(x, 'yes'))) continue;
    // Join the neighbouring lines of the row and drop the Yes/No cells so wrapped names read whole.
    const win = [spec[i - 1], spec[i], spec[i + 1]]
      .filter(Boolean)
      .map((x) => x.text)
      .join(' ')
      .replace(/\b(yes|no)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    for (const rule of ATC_RULES.filter((r) => r.doc && r.re.test(win))) {
      for (const d of rule.doc)
        addReq(reqs, { key: `doc:${d}`, group: 'documents', title: rule.title || docLabel(d), check: { type: 'docs' }, docTypes: [d], mandatory: true, cites: [cite(spec[i].page, 'Technical specifications', win)], confidence: 'medium', source: 'atc' });
    }
  }

  // 10. Attachments the buyer added (cannot be checked from this document alone)
  if ((bid.attachments || []).length) {
    addReq(reqs, {
      key: 'attachments',
      group: 'review',
      title: 'Read the files the buyer attached to this bid',
      detail: `This bid refers to: ${bid.attachments.join(', ')}. Upload them so their requirements are checked too.`,
      check: { type: 'review' },
      docTypes: [],
      mandatory: true,
      cites: [cite(1, 'Bid document', bid.attachments.join(', '))],
      confidence: 'high',
      source: 'field',
    });
  }

  // 11. ATC clauses
  for (const c of bid.atc || []) {
    const ref = `ATC ${c.no}${c.category ? ` (${c.category})` : ''}`;
    const text = String(c.text || '');
    if (!text.trim()) continue;
    if (/^buyer uploaded atc document/i.test(text.trim())) continue; // covered by "attachments"
    let matchedAny = false;
    // A clause that introduces a list ("must submit the following documents: a. ... b. ...") makes every item mandatory.
    const listMandatory = MANDATORY.test(text) && /\b(following|as under|as below|list of|documents? (required|to be (submitted|uploaded)))\b/i.test(text) && !CONTRACT_STAGE.test(text);
    for (const sent of sentences(text)) {
      if (BOILERPLATE.some((re) => re.test(sent))) continue;
      if (CONTRACT_STAGE.test(sent)) continue; // duties after award are contract conditions, not bid documents
      if (sent.length < 220 && /\bnot applicable\b/i.test(sent)) continue;
      // Conditional clauses ("in case of imported products", "if applicable") apply to some sellers only.
      const conditional = /\b(in case of imported|imported products|if applicable|wherever applicable|as applicable|if any)\b/i.test(sent);
      const mandatory = (MANDATORY.test(sent) || listMandatory || /^certificates$/i.test(c.category || '')) && !CONTRACT_STAGE.test(sent) && !conditional;
      const q = cite(c.page, ref, sent);
      // Every document rule may match (one sentence can list several certificates) ...
      const docRules = ATC_RULES.filter((rule) => rule.doc && rule.re.test(sent));
      for (const rule of docRules) {
        matchedAny = true;
        for (const d of rule.doc) {
          // Turnover / experience documents already belong to an eligibility requirement: cite them there.
          const owner = reqs.find((r) => r.source === 'field' && r.group === 'eligibility' && (r.docTypes || []).includes(d));
          if (owner) {
            if (!owner.cites.some((x) => x.ref === q.ref)) owner.cites.push(q);
            continue;
          }
          addReq(reqs, {
            key: `doc:${d}`,
            group: 'documents',
            title: rule.title || docLabel(d),
            check: { type: 'docs' },
            docTypes: [d],
            mandatory,
            cites: [q],
            confidence: 'medium',
            source: 'atc',
          });
        }
      }
      // Bare names in a document list ("Documents required - Registration of firm, ITR-3 years, Aadhar & PAN").
      if (LIST_INTRO.test(sent)) {
        for (const [re, d] of LIST_TOKENS) {
          if (!re.test(sent) || docRules.some((r) => r.doc.includes(d))) continue;
          matchedAny = true;
          const owner = reqs.find((r) => r.source === 'field' && r.group === 'eligibility' && (r.docTypes || []).includes(d));
          if (owner) {
            if (!owner.cites.some((x) => x.ref === q.ref)) owner.cites.push(q);
            continue;
          }
          addReq(reqs, { key: `doc:${d}`, group: 'documents', title: docLabel(d), check: { type: 'docs' }, docTypes: [d], mandatory: true, cites: [q], confidence: 'medium', source: 'atc' });
        }
      }
      // ... then at most one per-bid document or action.
      for (const rule of ATC_RULES) {
        if (rule.doc || !rule.re.test(sent)) continue;
        if (rule.needsMandatory && !mandatory) continue;
        if (rule.prepare === 'undertaking' && docRules.length) continue; // "non-blacklisting undertaking" is already a document
        matchedAny = true;
        if (rule.prepare) {
          addReq(reqs, {
            key: `prepare:${rule.prepare}`,
            group: 'prepare',
            title: PER_BID_DOCS[rule.prepare],
            detail: /notar|stamp paper|non[- ]judicial/i.test(sent) ? 'Notarised / on stamp paper as the clause asks.' : '',
            check: { type: 'prepare' },
            docTypes: [],
            mandatory,
            cites: [q],
            confidence: 'medium',
            source: 'atc',
          });
        } else if (rule.action) {
          addReq(reqs, {
            key: `action:${rule.action}`,
            group: 'actions',
            title: rule.title,
            detail: daysAfter(sent) ? `Within ${daysAfter(sent)} days, as the clause says.` : '',
            check: { type: 'action', days: daysAfter(sent) },
            docTypes: [],
            mandatory,
            cites: [q],
            confidence: 'medium',
            source: 'atc',
            params: { days: daysAfter(sent) },
          });
        }
        break;
      }
    }
    if (matchedAny) continue;
    // Clauses no rule understood: mandatory + action wording -> review; everything else -> condition.
    const meaningful = sentences(text).filter((x) => !BOILERPLATE.some((re) => re.test(x)));
    const wantsSomething = meaningful.some((x) => MANDATORY.test(x) && ACTION.test(x) && BID_STAGE.test(x) && !CONTRACT_STAGE.test(x));
    if (wantsSomething && !INFO_CATEGORIES.test(c.category || '')) {
      addReq(reqs, {
        key: `review:${c.no}`,
        group: 'review',
        title: `Check ATC ${c.no}: ${text.replace(/\s+/g, ' ').slice(0, 90)}${text.length > 90 ? '…' : ''}`,
        check: { type: 'review' },
        docTypes: [],
        mandatory: true,
        cites: [cite(c.page, ref, text)],
        confidence: 'low',
        source: 'atc',
      });
    } else {
      addReq(reqs, {
        key: `condition:${c.no}`,
        group: 'conditions',
        title: `${c.category || 'Condition'}: ${text.replace(/\s+/g, ' ').slice(0, 90)}${text.length > 90 ? '…' : ''}`,
        check: { type: 'info' },
        docTypes: [],
        mandatory: false,
        cites: [cite(c.page, ref, text)],
        confidence: 'medium',
        source: 'atc',
      });
    }
  }

  // "Certificate (Requested in ATC)" with no certificate found anywhere: say so.
  if (/certificate \(requested in atc\)/.test(docsRequired) && !reqs.some((r) => r.source === 'atc' && r.group === 'documents')) {
    addReq(reqs, {
      key: 'review:atc_certificates',
      group: 'review',
      title: 'The bid asks for certificates listed in the ATC, but none were recognised',
      detail: (bid.attachments || []).length ? 'They are probably in the attached ATC document.' : 'Read the ATC clauses and add the certificates by hand.',
      check: { type: 'review' },
      docTypes: [],
      mandatory: true,
      cites: fieldCite('docs_required'),
      confidence: 'low',
      source: 'field',
    });
  }
  return reqs;
}

/** Key dates for the deadline calendar. All in IST as written in the bid ("dd-mm-yyyy hh:mm:ss"). */
export function bidDates(bid) {
  const f = bid.fields || {};
  const parse = (v) => {
    const m = String(v || '').match(/(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) return null;
    const [, d, mo, y, h = '23', mi = '59', s = '00'] = m;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}+05:30`;
    const t = new Date(iso);
    return Number.isNaN(t.getTime()) ? null : t.toISOString();
  };
  const out = {
    published: parse(bid.dated),
    bidEnd: parse(f.bid_end?.value),
    bidOpen: parse(f.bid_open?.value),
    prebid: parse(f.prebid_datetime?.value),
  };
  // Sellers can object to ATC clauses within 4 days of publication (GeM template text).
  if (out.published) out.representationBy = new Date(new Date(out.published).getTime() + 4 * 86400000).toISOString();
  return out;
}

/** Days after CRAC within which the buyer must pay, if the bid states it. */
export function paymentDays(bid) {
  const v = bid.fields?.payment_timelines?.value || '';
  const m = v.match(/within\s+(\d{1,3})\s*days/i);
  return m ? Number(m[1]) : null;
}

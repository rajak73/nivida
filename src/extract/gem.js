// Deterministic parser for Government e-Marketplace (GeM) bid documents.
//
// GeM bid PDFs are generated from one template. The first pages are a two-column table
// (label at x≈45, value at x≈276). Labels are bilingual: 2024 documents print "English/ Hindi",
// 2026 documents print "Hindi /English". Values are vertically centred on their label cell, so a
// value line can sit between two lines of a wrapped label. We therefore rebuild label cells and
// value cells from geometry and pair them by vertical centre, instead of reading a text stream.
//
// After the table come numbered standard clauses, technical specifications, the consignee table,
// and "Buyer Added Bid Specific Terms and Conditions" (ATC): numbered clauses with a category
// heading ("5. Certificates") at x≈56 and the clause body at x≈72, ended by a disclaimer.

export const PARSER_VERSION = 'gem-1';

const LABEL_MAX_X = 200; // a label cell starts left of this
const LABEL_MAX_R = 273; // ...and ends before the value column
const VALUE_MIN_X = 255; // a value cell starts in this band
const VALUE_MAX_X = 335;
const SAME_CELL_GAP = 16.8; // baseline gap inside one cell; a new cell starts after a larger gap

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();

/** Known table labels -> field keys. `sec` restricts a label to a sub-section (EMD vs ePBG). */
const FIELD_DEFS = [
  ['bid_end', /^bid end date ?time/],
  ['bid_open', /^bid opening date ?time/],
  ['offer_validity', /^bid offer validity/],
  ['ministry', /^ministry ?state name/],
  ['department', /^department name/],
  ['organisation', /^organisation name/],
  ['office', /^office name/],
  ['grievance_contact', /^contact details of grievance/],
  ['total_quantity', /^total quantity/],
  ['item_category', /^item category/],
  ['gemarpts_searched', /searched strings used in gemarpts|^gemarpts searched/],
  ['gemarpts_result', /result generated in gemarpts/],
  ['notify_categories', /categories selected for notification/],
  ['contract_period', /^contract period/],
  ['bidder_turnover', /^minimum average annual turnover of the bidder/],
  ['oem_turnover', /^oem average turnover/],
  ['experience_years', /^years of past experience required/],
  ['past_experience_required', /^past experience of similar services? required/],
  ['mse_relaxation', /^mse (exemption|relaxation) for (years of )?experience/],
  ['mse_turnover_relaxation', /^mse (exemption|relaxation) for turnover/],
  ['startup_relaxation', /^startup (exemption|relaxation) for (years of )?experience/],
  ['startup_turnover_relaxation', /^startup (exemption|relaxation) for turnover/],
  ['docs_required', /^document required from seller/],
  ['show_docs_to_bidders', /^do you want to show documents/],
  ['min_bids_for_extension', /^minimum number of bids required/],
  ['auto_extension_days', /^number of days for which bid would be auto/],
  ['auto_extension_count', /^number of auto extension count/],
  ['ra_enabled', /^bid to ra enabled/],
  ['bid_type', /^type of bid/],
  ['tech_clarification_time', /^time allowed for technical clarifications/],
  ['estimated_value', /^estimated bid value/],
  ['evaluation_method', /^evaluation method/],
  ['price_breakup_required', /^financial document indicating price breakup/],
  ['arbitration', /^arbitration clause/],
  ['mediation', /^mediation clause/],
  ['past_performance', /^past performance/],
  ['inspection_required', /^inspection required/],
  ['emd_required', /^required$/, 'emd'],
  ['emd_bank', /^advisory bank/, 'emd'],
  ['emd_amount', /^emd amount/],
  ['epbg_required', /^required$/, 'epbg'],
  ['epbg_bank', /^advisory bank/, 'epbg'],
  ['epbg_percent', /^epbg percentage/],
  ['epbg_months', /^duration of epbg required/],
  ['mii_compliance', /^mii compliance/],
  ['mii_purchase_preference', /^mii purchase preference/],
  ['mse_purchase_preference', /^mse purchase preference/],
  ['mse_pp_margin', /^purchase preference to mse/],
  ['mse_pp_share', /^percentage of bid quantity.*mse|^maximum percentage of bid quantity for mse/],
  ['mii_pp_margin', /^purchase preference to mii/],
  ['mii_pp_share', /^maximum percentage of bid quantity for mii/],
  ['boq_title', /^boq title/],
  ['inspection_type', /^type of inspection/],
  ['inspection_agency', /^name of the empanelled inspection agency|^inspection to be carried out by/],
  ['treds', /^treds payment details/],
  ['auto_crac_days', /^auto crac days/],
  ['turnover_criteria', /^turnover eligibility criteria/],
  ['financial_docs_required', /^financial document required/],
  ['similar_category', /^similar category/],
  ['seller_list', /^list of seller organization/],
  ['single_tender', /^single tender/],
  ['rcm_applicable', /^rcm applicable/],
  ['gst_9_3', /^section 9 3 of gst/],
  ['itc_available', /^itc available/],
  ['excel_upload', /^excel upload required/],
  ['additional_qualification', /^additional qualification ?data required/],
  ['prebid_datetime', /^pre bid date and time/],
  ['prebid_venue', /^pre bid venue/],
  ['payment_timelines', /^payment timelines/],
  ['floor_price', /^floor price/],
  ['qualification_rule', /qualification rule/],
  ['primary_product_category', /^primary product category/],
  ['beneficiary', /^beneficiary/],
  ['bis_required', /^bis required/],
  ['qcbs_weightage', /^qcbs weightage/],
];

function fieldKey(label, section) {
  // Leftovers of the Hindi half ("(3(3", "33", "%") can precede the English label.
  const n = norm(label).replace(/^(?:(?:\d+|%|l1 x%|l1|x%)\s+)+/, '');
  if (!n) return null;
  for (const [key, re, sec] of FIELD_DEFS) {
    if (sec && sec !== section) continue;
    if (re.test(n)) return key;
  }
  return null;
}

/** Section headers seen as centred lines or as label-only rows. */
function sectionOf(text, current) {
  const n = norm(text);
  if (/^emd detail/.test(n)) return 'emd';
  if (/^epbg detail/.test(n)) return 'epbg';
  if (/^mii compliance$/.test(n) || /^mii purchase preference$/.test(n)) return 'mii';
  if (/^mse purchase preference$/.test(n)) return 'mse';
  if (/^bid details$/.test(n)) return 'details';
  if (/^pre bid detail/.test(n)) return 'prebid';
  if (/technical specifications/.test(n)) return 'specs';
  if (/^consignees ?reporting officer/.test(n)) return 'consignees';
  if (/buyer added bid specific terms/.test(n) || /^added bid specific terms and conditions/.test(n)) return 'atc';
  if (/^disclaimer$/.test(n)) return 'disclaimer';
  return current;
}

const isFooter = (l) => /^\d+\s*\/\s*\d+$/.test(l.text.trim());
const isTopHeader = (l) => /^(bid number|bid no|dated|bid document)\b/i.test(l.en.trim()) && l.segs.every((s) => s.x > 200);

function classify(seg) {
  if (seg.x < LABEL_MAX_X && seg.r <= LABEL_MAX_R) return 'label';
  if (seg.x >= VALUE_MIN_X && seg.x <= VALUE_MAX_X) return 'value';
  if (seg.x < 100 && seg.r > LABEL_MAX_R) return 'para';
  const mid = (seg.x + seg.r) / 2;
  if (seg.x >= 100 && mid > 230 && mid < 370) return 'center';
  return 'other';
}

function groupCells(lines, barriers = []) {
  const cells = [];
  let cur = null;
  for (const l of lines) {
    const crossed = cur && barriers.some((y) => y < cur.bottom && y > l.y);
    if (cur && !crossed && cur.bottom - l.y <= SAME_CELL_GAP && cur.page === l.page) {
      cur.lines.push(l);
      cur.bottom = l.y;
    } else {
      cur = { page: l.page, top: l.y, bottom: l.y, lines: [l] };
      cells.push(cur);
    }
  }
  for (const c of cells) {
    c.text = c.lines
      .map((x) => x.text)
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    c.center = (c.top + c.bottom) / 2;
  }
  return cells;
}

const CORE_PAD = 6.5; // a value line level with a label cell (within this) belongs to that label
const LINE_GAP = 13.2; // line spacing inside one value cell

/**
 * Pair value lines with label cells on one page of the table.
 * 1. "Core" lines: value lines level with a label cell belong to it (closest centre wins).
 * 2. Each label's value grows up and down through normal line spacing only, never across a
 *    barrier (section header or paragraph) and never into another label's lines.
 * 3. Value lines left over (the far ends of rows that span pages) are kept apart, not guessed.
 */
function pairPage(labelLines, valueLines, barriers, sectionFor, out, orphans) {
  const labels = groupCells(labelLines, barriers);
  const values = valueLines.slice().sort((a, b) => b.y - a.y);
  const owner = new Array(values.length).fill(null);
  values.forEach((v, i) => {
    let best = null;
    let bestD = Infinity;
    for (const l of labels) {
      if (v.y < l.bottom - CORE_PAD || v.y > l.top + CORE_PAD) continue;
      const d = Math.abs(v.y - l.center);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    owner[i] = best;
  });
  const blocked = (a, b) => barriers.some((y) => y < Math.max(a, b) && y > Math.min(a, b));
  for (const l of labels) {
    const idx = owner.map((o, i) => (o === l ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    for (let i = idx[0] - 1; i >= 0 && !owner[i]; i--) {
      if (values[i].y - values[i + 1].y > LINE_GAP || blocked(values[i].y, values[i + 1].y)) break;
      owner[i] = l;
    }
    for (let i = idx[idx.length - 1] + 1; i < values.length && !owner[i]; i++) {
      if (values[i - 1].y - values[i].y > LINE_GAP || blocked(values[i].y, values[i - 1].y)) break;
      owner[i] = l;
    }
  }
  for (const l of labels) {
    const value = values
      .filter((v, i) => owner[i] === l)
      .map((v) => v.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    out.push({ label: l.text, value, page: l.page, y: l.top, section: sectionFor(l) });
  }
  values.forEach((v, i) => {
    if (!owner[i] && v.text) orphans.push({ page: v.page, y: v.y, text: v.text });
  });
}

/**
 * Parse an extracted GeM bid (from extractPdf). Returns a plain JSON-able object.
 */
export function parseGemBid(doc) {
  const allText = doc.pages.map((p) => p.lines.map((l) => l.en).join('\n')).join('\n');
  const bidNumber = (allText.match(/GEM\/(\d{4})\/([BR])\/(\d{4,9})/) || [])[0] || null;
  const dated = (allText.match(/Dated\s*:?\s*(\d{2}-\d{2}-\d{4})/) || [])[1] || null;
  const isGem = !!bidNumber || /Bid End Date\/Time/.test(allText);
  const layout = /Bid End Date\/Time\s*\d/.test(allText) ? 'bilingual' : 'bilingual';

  const rows = [];
  const notes = []; // numbered standard clauses and other paragraphs in the main region
  const specs = [];
  const atc = [];
  const consigneeLines = [];
  const specLines = []; // raw English lines of the technical-specification tables (licence / certificate rows)
  const attachments = new Set();
  const warnings = [];

  let region = 'main';
  let subsection = null;
  const sectionHistory = []; // { page, y, section } in reading order
  const orphans = [];
  // Table lines are gathered per page (and per region) and paired when the page or region ends.
  let tab = { labels: [], values: [], barriers: [] };

  const flushRun = () => {
    if (!tab.labels.length && !tab.values.length) {
      tab = { labels: [], values: [], barriers: [] };
      return;
    }
    const hist = sectionHistory.slice();
    const sectionFor = (cell) => {
      let sec = null;
      for (const h of hist) if (h.page < cell.page || (h.page === cell.page && h.y >= cell.top)) sec = h.section;
      return sec;
    };
    const target = region === 'specs' ? specs : rows;
    pairPage(tab.labels, tab.values, tab.barriers, sectionFor, target, orphans);
    tab = { labels: [], values: [], barriers: [] };
  };

  let para = null; // paragraph being collected (main region)
  const flushPara = () => {
    if (para) {
      para.text = para.text.replace(/\s+/g, ' ').trim();
      if (para.text) notes.push(para);
    }
    para = null;
  };

  let clause = null; // ATC clause being collected
  let parentClause = null; // last GeM category heading, parent of buyer-numbered sub-clauses
  const flushClause = () => {
    if (clause) {
      clause.text = clause.text.replace(/\s+/g, ' ').trim();
      if (clause.text || clause.category) atc.push(clause);
    }
    clause = null;
  };

  let prevKind = null;
  let prevY = null;
  for (const page of doc.pages) {
    prevY = null;
    flushRun();
    for (const l of page.lines) {
      if (isFooter(l) || isTopHeader(l)) continue;
      const en = l.en.trim();
      for (const m of l.text.matchAll(/\b\d{9,13}\.(pdf|xlsx?|docx?|zip|jpe?g|png)\b/gi)) attachments.add(m[0]);
      if (/click here to view the file/i.test(en) || /buyer uploaded atc document/i.test(en)) attachments.add('Buyer uploaded ATC document');
      const viewLink = en.match(/^(.{3,90}?)\s*(?:\||:)?\s*View (?:File|Document)\b/i);
      if (viewLink) attachments.add(viewLink[1].replace(/\s*[|:]\s*$/, '').trim());
      else if (/^(Specification Document|BOQ Detail Document|Additional Specification Documents?)$/i.test(en.replace(/\s*\|.*$/, '')) && page.lines.some((x) => /View File/i.test(x.en))) attachments.add(en.replace(/\s*\|.*$/, ''));

      // Region changes are driven by recognisable headings anywhere on the line.
      const nextRegion = sectionOf(en, region);
      if (nextRegion !== region && ['specs', 'consignees', 'atc', 'disclaimer'].includes(nextRegion)) {
        flushRun();
        flushPara();
        flushClause();
        region = nextRegion;
        continue;
      }
      if (region === 'disclaimer') continue;
      if (/^the additional terms and conditions have been incorporated by the buyer/i.test(en)) {
        flushClause();
        region = 'disclaimer';
        continue;
      }

      if (region === 'atc') {
        const first = l.segs[0];
        const numSeg = l.segs.length >= 2 && /^\d{1,3}\.$/.test(l.segs[0].en) && l.segs[0].x < 66;
        const numInline = !numSeg && first && first.x < 66 && /^(\d{1,3})\.\s+(\S.*)$/.test(first.en);
        if (numSeg || numInline) {
          const no = numSeg ? Number(l.segs[0].en.replace('.', '')) : Number(first.en.match(/^(\d{1,3})\./)[1]);
          const heading = numSeg
            ? l.segs
                .slice(1)
                .map((s) => s.en)
                .join(' ')
                .trim()
            : first.en.replace(/^\d{1,3}\.\s+/, '').trim();
          // GeM category headings are short labels ("Certificates", "Service & Support"). Buyers also number
          // their own points inside a clause ("1. The contractor shall ..."): those become sub-clauses.
          const words = heading.split(/\s+/).length;
          const isCategory = heading.length <= 60 && words <= 9 && !/[.:;]$/.test(heading) && !/\b(shall|must|should|will|has to|is|are)\b/i.test(heading);
          if (isCategory || !clause) {
            flushClause();
            clause = { no: String(no), category: isCategory ? heading : '', text: isCategory ? '' : heading, page: page.n, endPage: page.n };
            parentClause = clause;
          } else {
            flushClause();
            const parent = parentClause || { no: '0', category: '' };
            clause = { no: `${parent.no}.${no}`, category: parent.category, text: heading, page: page.n, endPage: page.n, sub: 'item' };
          }
          continue;
        }
        if (!clause) clause = { no: '0', category: '', text: '', page: page.n, endPage: page.n };
        // Keep the raw text for buyer-typed clauses (they may be in Hindi); drop only garbled template Hindi.
        const body = l.segs.map((s) => (s.en && s.en.length >= s.text.length * 0.6 ? s.text : s.en || s.text)).join(' ');
        if (/^buyer added text based atc clauses$/i.test(en)) {
          clause.sub = 'text';
          clause.custom = true;
          continue;
        }
        clause.text += ' ' + body;
        clause.endPage = page.n;
        continue;
      }

      if (region === 'consignees') {
        if (en) consigneeLines.push({ page: page.n, text: en });
        continue;
      }

      if (region === 'specs' && en) specLines.push({ page: page.n, text: en, cells: l.segs.map((x) => x.en.trim()).filter(Boolean) });
      // Main / specs region: table rows, headers and paragraphs.
      const kinds = l.segs.map(classify);
      const tableLine = kinds.every((k) => k === 'label' || k === 'value') && kinds.length <= 3;
      const centerLine = kinds.length === 1 && kinds[0] === 'center';
      if (centerLine) {
        const s = sectionOf(en, subsection);
        if (s !== subsection) {
          subsection = s;
          sectionHistory.push({ page: page.n, y: l.y, section: s });
        }
        tab.barriers.push(l.y);
        continue;
      }
      // The short last line of a wrapped paragraph sits in the label column; keep it with its paragraph.
      if (tableLine && para && kinds.every((k) => k === 'label') && prevY !== null && prevY - l.y <= 14.5 && prevKind === 'para') {
        para.text += ' ' + en;
        prevY = l.y;
        continue;
      }
      if (tableLine) {
        flushPara();
        prevKind = 'table';
        prevY = l.y;
        // A label-only header row such as "EMD Detail" also opens a sub-section.
        const labelText = l.segs
          .filter((s, i) => kinds[i] === 'label')
          .map((s) => s.en)
          .join(' ');
        const s = sectionOf(labelText, null);
        if (s && kinds.every((k) => k === 'label') && ['emd', 'epbg', 'mii', 'mse', 'prebid'].includes(s)) {
          subsection = s;
          sectionHistory.push({ page: page.n, y: l.y, section: s });
          tab.barriers.push(l.y);
          continue;
        }
        for (let i = 0; i < l.segs.length; i++) {
          const line = { page: page.n, y: l.y, text: l.segs[i].en || '' };
          (kinds[i] === 'label' ? tab.labels : tab.values).push(line);
        }
        continue;
      }
      // Anything else is a barrier for table cells on this page.
      tab.barriers.push(l.y);
      if (!en) continue;
      prevKind = 'para';
      prevY = l.y;
      const startsNumbered = /^(\(?[a-z0-9]{1,3}[.)]\)?|\*)\s/i.test(en);
      if (!para || startsNumbered) {
        flushPara();
        para = { page: page.n, text: en };
      } else para.text += ' ' + en;
    }
  }
  flushRun();
  flushPara();
  flushClause();

  // Map rows to fields. The first occurrence wins, except empty values never shadow later ones.
  const fields = {};
  const otherFields = [];
  for (const r of rows) {
    const key = fieldKey(r.label, r.section);
    if (key) {
      if (!fields[key] || (!fields[key].value && r.value)) fields[key] = { value: r.value, page: r.page, label: r.label };
    } else if (r.label && norm(r.label).length > 2) otherFields.push(r);
  }

  // MII: some bids state "Only Class-I and Class-II local suppliers ... eligible to bid" without the table row.
  if (!fields.mii_compliance) {
    const n = notes.find((x) => /only class[- ]?(i|1)\b[^.]{0,40}class[- ]?(ii|2)\b[^.]{0,40}local suppliers?(?:[^.]|\.\d){0,140}eligible to (bid|participate)/i.test(x.text));
    if (n) fields.mii_compliance = { value: 'Yes (only Class-I/II local suppliers may bid)', page: n.page, label: 'MII (from the bid text)', derived: true };
  }
  // Pre-bid: "Pre Bid Detail(s)" is a small horizontal table; take the first date and the text after it.
  if (!fields.prebid_datetime) {
    for (const page of doc.pages) {
      const i = page.lines.findIndex((l) => /^pre[- ]?bid detail/i.test(l.en.trim()));
      if (i < 0) continue;
      for (const l of page.lines.slice(i + 1, i + 16)) {
        const m = l.en.match(/(\d{2}-\d{2}-\d{4}\s+\d{2}:\d{2}(?::\d{2})?)\s*\|?\s*(.*)$/);
        if (m) {
          fields.prebid_datetime = { value: m[1], page: page.n, label: 'Pre-Bid Date and Time' };
          if (m[2]) fields.prebid_venue = { value: m[2].replace(/^\|\s*/, '').trim(), page: page.n, label: 'Pre-Bid Venue' };
          break;
        }
      }
      break;
    }
  }

  // Signals: short cues anywhere in the document that table pairing cannot see (odd columns, merged cells).
  const signals = {};
  for (const page of doc.pages) {
    page.lines.forEach((l, i) => {
      const en = l.en.trim();
      const next = page.lines.slice(i + 1, i + 3).map((x) => x.en.trim()).join(' ');
      if (!signals.presentation && /\b(presentation|interview) venue\b/i.test(en)) signals.presentation = { page: page.n, text: en.match(/(presentation|interview) venue[^|]*/i)[0].trim() };
      if (!signals.bis && /^bis required\b/i.test(en) && /\byes\b/i.test(`${en} ${next}`)) signals.bis = { page: page.n, text: 'BIS Required: Yes' };
      if (!signals.geoPresence && /geographical presence of the (service provider|seller|bidder)/i.test(en) && /^\s*(\|\s*)?yes\b/i.test(`${en.includes('?') ? en.replace(/^.*\?/, '') : ''} ${next}`.trim())) signals.geoPresence = { page: page.n, text: `${en} Yes` };
      if (signals.geoPresence && !signals.geoStates && /name of states?\b.*geographical presence/i.test(en)) signals.geoStates = { page: page.n, text: next.replace(/\b(Addon|Additional Details).*$/i, '').trim() };
    });
  }

  if (!isGem) warnings.push('This does not look like a GeM bid document; only generic clause reading was applied.');
  if (!atc.length && isGem) warnings.push('No buyer-added terms (ATC) were found in this document.');
  if (attachments.size) warnings.push('This bid refers to separate files (attached ATC, scope of work or specifications). Upload them too so they are checked.');

  return {
    parser: PARSER_VERSION,
    isGem,
    layout,
    bidNumber,
    dated,
    fields,
    otherFields,
    notes,
    specs,
    atc,
    consignees: consigneeLines,
    unassigned: orphans,
    signals,
    specLines,
    attachments: [...attachments],
    warnings,
  };
}

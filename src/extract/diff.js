// What changed between two versions of a bid (corrigendum / amended document).

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));

function similarity(a, b) {
  const A = words(a);
  const B = words(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export const FIELD_NAMES = {
  bid_end: 'Bid end date/time',
  bid_open: 'Bid opening date/time',
  offer_validity: 'Offer validity',
  bidder_turnover: 'Minimum bidder turnover',
  oem_turnover: 'OEM turnover',
  experience_years: 'Years of experience',
  past_performance: 'Past performance',
  mse_relaxation: 'MSE relaxation',
  startup_relaxation: 'Startup relaxation',
  docs_required: 'Documents required from seller',
  emd_required: 'EMD required',
  emd_amount: 'EMD amount',
  epbg_percent: 'ePBG %',
  epbg_months: 'ePBG duration',
  estimated_value: 'Estimated bid value',
  total_quantity: 'Total quantity',
  contract_period: 'Contract period',
  mii_compliance: 'MII compliance',
  mse_purchase_preference: 'MSE purchase preference',
  ra_enabled: 'Reverse auction',
  bid_type: 'Type of bid',
  evaluation_method: 'Evaluation method',
  prebid_datetime: 'Pre-bid date/time',
  payment_timelines: 'Payment timeline',
  item_category: 'Item category',
};

/** Compare two parsed bids (+ their requirement lists). */
export function diffBids(oldBid, newBid, oldReqs = [], newReqs = []) {
  const fields = [];
  for (const [key, label] of Object.entries(FIELD_NAMES)) {
    const a = norm(oldBid.fields?.[key]?.value);
    const b = norm(newBid.fields?.[key]?.value);
    if (a !== b) fields.push({ key, label, from: a || '—', to: b || '—', page: newBid.fields?.[key]?.page || oldBid.fields?.[key]?.page || null });
  }

  // ATC: pair clauses by number first, then by text similarity.
  const oldAtc = (oldBid.atc || []).filter((c) => norm(c.text));
  const newAtc = (newBid.atc || []).filter((c) => norm(c.text));
  const used = new Set();
  const changed = [];
  const added = [];
  for (const c of newAtc) {
    let match = oldAtc.findIndex((o, i) => !used.has(i) && o.no === c.no && similarity(o.text, c.text) > 0.5);
    if (match < 0) {
      let best = -1;
      let bestS = 0.55;
      oldAtc.forEach((o, i) => {
        if (used.has(i)) return;
        const s = similarity(o.text, c.text);
        if (s > bestS) {
          bestS = s;
          best = i;
        }
      });
      match = best;
    }
    if (match < 0) {
      added.push({ no: c.no, category: c.category, text: norm(c.text), page: c.page });
      continue;
    }
    used.add(match);
    if (norm(oldAtc[match].text) !== norm(c.text)) changed.push({ no: c.no, category: c.category, from: norm(oldAtc[match].text), to: norm(c.text), page: c.page });
  }
  const removed = oldAtc.filter((_, i) => !used.has(i)).map((c) => ({ no: c.no, category: c.category, text: norm(c.text), page: c.page }));

  const oldKeys = new Set(oldReqs.map((r) => r.key));
  const newKeys = new Set(newReqs.map((r) => r.key));
  const reqAdded = newReqs.filter((r) => !oldKeys.has(r.key) && r.group !== 'conditions').map((r) => ({ key: r.key, title: r.title }));
  const reqRemoved = oldReqs.filter((r) => !newKeys.has(r.key) && r.group !== 'conditions').map((r) => ({ key: r.key, title: r.title }));

  const attachmentsAdded = (newBid.attachments || []).filter((a) => !(oldBid.attachments || []).includes(a));
  const total = fields.length + added.length + removed.length + changed.length + attachmentsAdded.length;
  return { fields, atc: { added, removed, changed }, requirements: { added: reqAdded, removed: reqRemoved }, attachmentsAdded, total };
}

/** One-line summary for notifications. */
export function summarizeDiff(d) {
  if (!d.total) return 'No differences found in the fields Nivida reads.';
  const parts = [];
  const end = d.fields.find((f) => f.key === 'bid_end');
  if (end) parts.push(`bid end ${end.from} → ${end.to}`);
  const others = d.fields.filter((f) => f.key !== 'bid_end').length;
  if (others) parts.push(`${others} other field${others > 1 ? 's' : ''} changed`);
  const atc = d.atc.added.length + d.atc.removed.length + d.atc.changed.length;
  if (atc) parts.push(`${atc} ATC clause${atc > 1 ? 's' : ''} changed`);
  if (d.requirements.added.length) parts.push(`${d.requirements.added.length} new requirement${d.requirements.added.length > 1 ? 's' : ''}`);
  if (d.attachmentsAdded.length) parts.push(`${d.attachmentsAdded.length} new attachment${d.attachmentsAdded.length > 1 ? 's' : ''}`);
  return parts.join('; ') + '.';
}

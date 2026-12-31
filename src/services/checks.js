// Check a bid's requirements against one client: profile, turnover, experience and vault documents.
//
// Item statuses:
//   met       documents present and valid on the bid end date (or a numeric test passed)
//   missing   nothing in the vault / test failed            -> blocks (if mandatory)
//   expired   only expired documents                        -> blocks (if mandatory)
//   exempt    MSE / startup relaxation applies (needs Udyam / DPIIT proof in the vault)
//   todo      prepare for this bid or do something (EMD, declarations, deliver hard copies)
//   review    a person must read the cited clause
//   info      for information (conditions, purchase preference)
//   na        not applicable (override or OEM bidder for OEM authorisation)
// Verdict: no_go if any mandatory item is missing/expired; check if any review item; else go.

import { createHash } from 'node:crypto';
import { docLabel } from '../extract/taxonomy.js';
import { istDateInput } from '../lib/dates.js';
import { STATES } from '../lib/gstin.js';

/** Fingerprint of what a requirement asks; an override only applies while this is unchanged (corrigenda). */
export function reqHash(r) {
  return createHash('sha256').update(JSON.stringify({ check: r.check || null, docTypes: r.docTypes || [], mandatory: !!r.mandatory })).digest('hex').slice(0, 16);
}

/** State codes named in a free-text list ("Gujarat, Maharashtra" / "J&K"). */
export function stateCodesIn(text) {
  const t = String(text || '').toLowerCase();
  const out = new Set();
  for (const [code, name] of Object.entries(STATES)) {
    const n = String(name).toLowerCase();
    if (n && t.includes(n)) out.add(String(code).padStart(2, '0'));
  }
  if (/\bj\s*&\s*k\b|jammu/.test(t)) out.add('01');
  if (/\bdelhi\b/.test(t)) out.add('07');
  return [...out];
}

const MS_DAY = 86400000;
const inr = (p) => `₹${Math.round((p || 0) / 100).toLocaleString('en-IN')}`;

/** Financial years "YYYY-YY" that end in March before the given date (most recent first). */
export function lastFinancialYears(dateIso, n = 3) {
  const d = new Date(new Date(dateIso || Date.now()).getTime() + 330 * 60000); // IST
  // FY ends 31 March. The most recent *completed* FY before date d:
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() - 1 : d.getUTCFullYear() - 2;
  const out = [];
  for (let i = 0; i < n; i++) out.push(`${y - i}-${String((y - i + 1) % 100).padStart(2, '0')}`);
  return out;
}

function validDocs(docs, types, onDate) {
  const of = docs.filter((d) => types.includes(d.doc_type));
  const valid = of.filter((d) => !d.expires_on || d.expires_on >= onDate);
  const expired = of.filter((d) => d.expires_on && d.expires_on < onDate);
  return { valid, expired, any: of };
}

const isMse = (c) => c.mse_class === 'micro' || c.mse_class === 'small';
const isStartup = (c) => !!c.dpiit_no;

/**
 * @param reqs     requirements from buildRequirements (+ attachments / AI)
 * @param profile  { client, documents, turnover: [{fy, amount_paise}], experience: [...] }
 * @param opts     { bidEnd: ISO, overrides: Map(key -> {status, note, document_id}) }
 */
export function evaluate(reqs, profile, { bidEnd, overrides = new Map() } = {}) {
  const { client, documents = [], turnover = [], experience = [] } = profile;
  // Validity is judged on the IST calendar date of the bid end (an 00:30 IST close is the next IST day).
  const onDate = istDateInput(bidEnd || new Date().toISOString());
  const items = [];
  const udyam = validDocs(documents, ['udyam_certificate'], onDate).valid;
  const dpiit = validDocs(documents, ['dpiit_certificate'], onDate).valid;

  for (const r of reqs) {
    const it = { key: r.key, group: r.group, title: r.title, detail: r.detail || '', mandatory: !!r.mandatory, cites: r.cites, confidence: r.confidence, docs: [], status: 'info', reason: '', locked: !!r.locked };
    const docTypes = r.docTypes || [];
    const docCheck = () => {
      const { valid, expired } = validDocs(documents, docTypes, onDate);
      if (valid.length) {
        it.status = 'met';
        it.docs = valid.map((d) => ({ id: d.id, title: d.title, expires_on: d.expires_on }));
        const soon = valid.filter((d) => d.expires_on && new Date(d.expires_on).getTime() - new Date(onDate).getTime() < 30 * MS_DAY);
        if (soon.length && soon.length === valid.length) {
          it.reason = `Valid on the bid end date but expires ${soon[0].expires_on}.`;
          it.code = 'doc_expiring';
          it.params = { date: soon[0].expires_on };
        }
      } else if (expired.length) {
        it.status = 'expired';
        it.docs = expired.map((d) => ({ id: d.id, title: d.title, expires_on: d.expires_on }));
        it.reason = `Expired on ${expired[0].expires_on}. Upload the renewed ${docLabel(expired[0].doc_type)}.`;
        it.code = 'doc_expired';
        it.params = { date: expired[0].expires_on };
      } else {
        it.status = 'missing';
        it.reason = `Not in the vault: ${docTypes.map(docLabel).join(' or ')}.`;
        it.code = 'doc_missing';
        it.params = { types: docTypes };
      }
    };
    const exemptBy = () => {
      const ex = r.exemptions || {};
      if (ex.mse && isMse(client) && (!ex.notTrader || client.biz_type !== 'trader')) {
        if (udyam.length) return { ok: true, code: 'exempt_mse', why: 'MSE relaxation applies (valid Udyam certificate in the vault).' };
        return { ok: false, why: 'MSE relaxation applies, but the Udyam certificate is not in the vault.' };
      }
      if (ex.startup && isStartup(client)) {
        if (dpiit.length) return { ok: true, code: 'exempt_startup', why: 'Startup relaxation applies (DPIIT certificate in the vault).' };
        return { ok: false, why: 'Startup relaxation applies, but the DPIIT certificate is not in the vault.' };
      }
      return null;
    };

    switch (r.check?.type) {
      case 'turnover': {
        const ex = exemptBy();
        const fys = lastFinancialYears(bidEnd, 3);
        const have = fys.map((fy) => turnover.find((t) => t.fy === fy)).filter(Boolean);
        // Firms younger than 3 years: average over completed years since incorporation (GeM rule).
        const age = client.incorporated_on ? (new Date(onDate) - new Date(client.incorporated_on)) / (365.25 * MS_DAY) : null;
        const needYears = age !== null && age < 3 ? Math.max(1, Math.floor(age)) : 3;
        const avg = have.length ? Math.round(have.reduce((s, t) => s + t.amount_paise, 0) / have.length) : null;
        it.detail = [r.detail, `Required: average ${inr(r.check.minPaise)} a year over ${fys.slice().reverse().join(', ')}.`].filter(Boolean).join(' ');
        if (ex?.ok) {
          it.status = 'exempt';
          it.reason = ex.why;
          it.code = ex.code;
        } else if (have.length < Math.min(needYears, 3)) {
          it.status = 'missing';
          it.code = 'turnover_missing';
          it.params = { fys: fys.filter((fy) => !turnover.some((t) => t.fy === fy)) };
          it.reason = `Turnover not entered for ${fys.filter((fy) => !turnover.some((t) => t.fy === fy)).join(', ')}.${ex ? ' ' + ex.why : ''}`;
        } else if (avg < r.check.minPaise) {
          it.status = 'missing';
          it.code = 'turnover_low';
          it.params = { avg, min: r.check.minPaise };
          it.reason = `Average turnover ${inr(avg)} is below ${inr(r.check.minPaise)}.${ex ? ' ' + ex.why : ''}`;
        } else {
          docCheck();
          if (it.status === 'met') {
            it.reason = `Average turnover ${inr(avg)} meets ${inr(r.check.minPaise)}.`;
            it.code = 'turnover_ok';
            it.params = { avg, min: r.check.minPaise };
          }
          else it.reason = `Average turnover ${inr(avg)} meets the minimum, but ${it.reason.charAt(0).toLowerCase()}${it.reason.slice(1)}`;
        }
        break;
      }
      case 'experience': {
        const ex = exemptBy();
        if (ex?.ok) {
          it.status = 'exempt';
          it.reason = ex.why;
          it.code = ex.code;
          break;
        }
        const need = r.check.years || 0;
        const govt = experience.filter((e) => e.govt && e.start_date);
        const fys = need ? lastFinancialYears(bidEnd, need) : [];
        // Each of the last N financial years must be covered by at least one order.
        const covered = fys.filter((fy) => {
          const start = `${fy.slice(0, 4)}-04-01`;
          const end = `${Number(fy.slice(0, 4)) + 1}-03-31`;
          return govt.some((e) => e.start_date <= end && (e.end_date || e.start_date) >= start);
        });
        if (need && covered.length < fys.length) {
          it.status = 'missing';
          it.code = 'exp_short';
          it.params = { covered: covered.length, total: fys.length };
          it.reason = `Government orders cover ${covered.length} of the last ${fys.length} financial years (${fys.filter((x) => !covered.includes(x)).join(', ')} missing).${ex ? ' ' + ex.why : ''}`;
        } else {
          docCheck();
          if (it.status === 'met' && need) it.reason = `Orders cover each of the last ${need} financial years.`;
        }
        break;
      }
      case 'emd': {
        const ex = exemptBy();
        if (ex?.ok) {
          it.status = 'exempt';
          it.reason = `EMD exemption: ${ex.why}`;
          it.code = ex.code;
        } else {
          it.status = 'todo';
          it.code = client.biz_type === 'trader' && isMse(client) ? 'emd_trader' : 'emd_todo';
          it.reason = client.biz_type === 'trader' && isMse(client) ? 'Traders are not exempt from EMD. Arrange the EMD.' : ex ? `${ex.why} Otherwise arrange the EMD.` : 'Arrange the EMD before the bid end date.';
        }
        break;
      }
      case 'docs':
        if (r.check.unlessOem && client.is_oem) {
          it.status = 'na';
          it.reason = 'Not needed: the seller is the OEM.';
          it.code = 'oem_na';
        } else if (r.key === 'oem_turnover' && client.is_oem && isMse(client) && udyam.length && r.exemptions?.mseOem) {
          it.status = 'exempt';
          it.reason = 'MSE OEM relaxation from OEM turnover (valid Udyam certificate in the vault).';
          it.code = 'exempt_mse';
        } else if (r.key === 'oem_turnover' && client.is_oem && r.check.minPaise) {
          // The seller is the OEM: its own audited turnover is the OEM turnover.
          const fys = lastFinancialYears(bidEnd, 3);
          const have = fys.map((fy) => turnover.find((t) => t.fy === fy)).filter(Boolean);
          const avg = have.length ? Math.round(have.reduce((s2, t) => s2 + t.amount_paise, 0) / have.length) : null;
          if (avg === null) {
            it.status = 'missing';
            it.reason = 'The seller is the OEM: enter its turnover for the last 3 financial years.';
          } else if (avg < r.check.minPaise) {
            it.status = 'missing';
            it.reason = `The seller is the OEM; its average turnover ${inr(avg)} is below ${inr(r.check.minPaise)}.`;
          } else {
            const { valid } = validDocs(documents, ['ca_turnover_certificate', 'oem_turnover_certificate', 'balance_sheet'], onDate);
            it.status = valid.length ? 'met' : 'missing';
            it.docs = valid.map((d) => ({ id: d.id, title: d.title, expires_on: d.expires_on }));
            it.reason = valid.length ? `The seller is the OEM; average turnover ${inr(avg)} meets ${inr(r.check.minPaise)}.` : 'The seller is the OEM and meets the turnover, but upload its CA turnover certificate.';
          }
        } else if (!docTypes.length) {
          it.status = 'review';
        } else {
          docCheck();
          // Location requirements: the office must be in one of the named states, not just "any office proof".
          if (r.check.states && (it.status === 'met' || it.status === 'missing')) {
            const need = stateCodesIn(r.check.states);
            const have = String(client.office_states || '').split(',').filter(Boolean);
            if (need.length && !need.some((c) => have.includes(c))) {
              it.status = 'missing';
              it.code = 'office_state';
              it.params = { states: r.check.states };
              it.reason = `Needs an office or service centre in ${r.check.states}; this client's offices: ${have.length ? have.map((c) => STATES[c] || STATES[Number(c)] || c).join(', ') : 'none recorded'}.`;
            } else if (!need.length && it.status === 'met') it.reason = `Check that the office is in: ${r.check.states}.`;
          }
        }
        break;
      case 'prepare':
      case 'action':
        it.status = 'todo';
        break;
      case 'review':
        it.status = 'review';
        break;
      case 'info':
      default:
        it.status = 'info';
        if (r.check?.wantsDoc === 'udyam_certificate' && isMse(client) && client.biz_type !== 'trader') it.reason = udyam.length ? 'This client can claim MSE purchase preference.' : 'Add the Udyam certificate to claim MSE purchase preference.';
    }

    let o = overrides.get(r.key);
    if (o && r.locked) o = null; // a locked line (a file that was not read) cannot be marked away
    if (o && o.req_hash && o.req_hash !== reqHash(r)) {
      it.overrideCleared = true;
      it.reason = `${it.reason ? `${it.reason} ` : ''}(An earlier manual "${o.status}" was not applied: this requirement changed in a newer version of the bid.)`;
      o = null;
    }
    if (o) {
      it.override = { status: o.status, note: o.note || '', by: o.user_name || '' };
      it.status = o.status === 'na' ? 'na' : o.status;
      it.reason = `Marked ${o.status === 'na' ? 'not applicable' : o.status} by ${o.user_name || 'a team member'}${o.note ? `: ${o.note}` : ''}.`;
      it.code = 'override';
      it.params = {};
      if (o.document_id) it.docs = [{ id: o.document_id, title: o.document_title || 'Linked document' }];
    }
    items.push(it);
  }

  const blocking = items.filter((i) => i.mandatory && (i.status === 'missing' || i.status === 'expired'));
  const review = items.filter((i) => i.status === 'review');
  const verdict = blocking.length ? 'no_go' : review.length ? 'check' : 'go';
  const counts = {};
  for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
  return {
    verdict,
    counts,
    items,
    missing: blocking.map((i) => i.title),
    todo: items.filter((i) => i.status === 'todo').map((i) => i.title),
    checkedOn: onDate,
  };
}

export const VERDICT_LABEL = { go: 'Go', no_go: 'No-go', check: 'Check' };

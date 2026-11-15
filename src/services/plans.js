// Plans, trial and metering. An "analysis" = a new bid document processed for a firm.
// Checking more clients against an already processed bid, corrigenda of a counted bid and attachments are free.
import { config } from '../config.js';
import { nowIso, clock } from '../lib/dates.js';
import { AppError } from './errors.js';

export function periodOf(date = clock.now()) {
  const ist = new Date(new Date(date).getTime() + 330 * 60000);
  return ist.toISOString().slice(0, 7);
}

export const planOf = (firm) => config.plans[firm.plan] || config.plans.trial;

export function trialExpired(firm, now = clock.now()) {
  return firm.plan === 'trial' && firm.trial_ends_at && firm.trial_ends_at < new Date(now).toISOString();
}

/** Read-only when the trial ended without a paid plan, or the subscription is suspended/cancelled. */
export function writeBlockReason(firm) {
  if (!firm) return null;
  if (trialExpired(firm)) return 'Your free trial has ended. Choose a plan to keep adding bids and documents.';
  if (firm.plan_status === 'suspended') return 'Your account is paused because an invoice is unpaid. Pay the invoice to continue.';
  if (firm.plan_status === 'cancelled') return 'Your subscription is cancelled. Choose a plan to continue.';
  return null;
}

export function assertCanWrite(firm) {
  const why = writeBlockReason(firm);
  if (why) throw new AppError(why, 402, { code: 'read_only' });
}

export function usageFor(db, firmId, period = periodOf()) {
  return db.prepare('SELECT analyses FROM usage WHERE firm_id = ? AND period = ?').get(firmId, period)?.analyses || 0;
}

export function usageSummary(db, firm) {
  const plan = planOf(firm);
  const period = periodOf();
  const used = firm.plan === 'trial' ? db.prepare('SELECT COUNT(*) n FROM usage_events WHERE firm_id = ?').get(firm.id).n : usageFor(db, firm.id, period);
  const clients = db.prepare('SELECT COUNT(*) n FROM clients WHERE firm_id = ? AND archived_at IS NULL').get(firm.id).n;
  return {
    plan: firm.plan,
    planLabel: plan.label,
    period,
    used,
    included: plan.analyses,
    overage: Math.max(0, used - plan.analyses),
    overagePaise: config.overagePaise,
    clients,
    clientLimit: plan.clients,
    trialEndsAt: firm.plan === 'trial' ? firm.trial_ends_at : null,
  };
}

/** Would processing a new bid be allowed? Trial: hard cap. Paid: overage allowed. */
export function checkAnalysisAllowed(db, firm) {
  assertCanWrite(firm);
  const s = usageSummary(db, firm);
  if (firm.plan === 'trial' && s.used >= s.included) throw new AppError(`The free trial includes ${s.included} bid analyses. Choose a plan to analyse more bids.`, 402, { code: 'trial_limit' });
  return s;
}

/** Count a bid document for a firm once. Returns true when it was newly counted. */
export function meterAnalysis(db, firm, bidDocId) {
  const period = periodOf();
  const r = db.prepare('INSERT OR IGNORE INTO usage_events (firm_id, bid_doc_id, period, created_at) VALUES (?, ?, ?, ?)').run(firm.id, bidDocId, period, nowIso());
  if (!r.changes) return false;
  db.prepare('INSERT INTO usage (firm_id, period, analyses) VALUES (?, ?, 1) ON CONFLICT (firm_id, period) DO UPDATE SET analyses = analyses + 1').run(firm.id, period);
  return true;
}

export function clientLimitOf(firm) {
  return planOf(firm).clients;
}

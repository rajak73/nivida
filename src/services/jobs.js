// Daily housekeeping. Idempotent: safe to run every hour.
import { nowIso, clock } from '../lib/dates.js';

const hooks = [];
/** Other modules (billing) register their own daily work here. */
export function onDaily(fn) {
  hooks.push(fn);
}

export function runDailyJobs(db) {
  const now = nowIso();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM consent_requests WHERE expires_at < ? AND completed_at IS NULL').run(now);
  db.prepare("DELETE FROM outbox WHERE status IN ('sent','skipped') AND created_at < ?").run(new Date(clock.now().getTime() - 90 * 86400000).toISOString());
  // Bids whose closing date is more than 90 days ago move to "closed" (they stay searchable).
  db.prepare("UPDATE bids SET status = 'closed', updated_at = ? WHERE status = 'open' AND bid_end_at IS NOT NULL AND bid_end_at < ?").run(now, new Date(clock.now().getTime() - 90 * 86400000).toISOString());
  for (const fn of hooks) fn(db);
}

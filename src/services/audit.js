import { nowIso } from '../lib/dates.js';

/** Append-only audit trail. `actor` is { user, firm } or null for system jobs. */
export function audit(db, actor, action, entity = null, entityId = null, meta = null, ip = null) {
  db.prepare('INSERT INTO audit (firm_id, user_id, action, entity, entity_id, meta, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    actor?.firm?.id ?? null,
    actor?.user?.id ?? null,
    action,
    entity,
    entityId,
    meta ? JSON.stringify(meta) : null,
    ip,
    nowIso(),
  );
}

export function recentAudit(db, firmId, limit = 100) {
  return db
    .prepare(
      `SELECT a.*, u.name AS user_name FROM audit a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.firm_id IS ? ORDER BY a.id DESC LIMIT ?`,
    )
    .all(firmId, limit);
}

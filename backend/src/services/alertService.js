// Alerts: written in the same database transaction as the change that causes
// them, so an alert can never point to something that was not saved.
//
// Doctors get alerts about patients (referred to them, urgent condition, lab result)
// and about conflicts to resolve. Health workers get an alert when a doctor resolves a
// conflict they were part of. An alert about a conflict is stored once per person
// (unique index), so repeated or retried syncs never create duplicates.
import { query } from '../database/pool.js';
import { inScope } from '../../../shared/areas.js';

/** Alerts that ask a doctor to act on a conflict; they stay pinned while it is open. */
export const CONFLICT_ALERTS = ['conflict', 'duplicate', 'review'];

/** Doctors who cover a ward (used when a patient has no assigned doctor yet). */
export async function doctorsCovering(client, ward) {
  const { rows } = await client.query("SELECT id, wards FROM users WHERE role = 'supervisor' AND active AND approved");
  return rows.filter((d) => (d.wards || []).some((scope) => inScope(ward, [scope]))).map((d) => d.id);
}

/** The assigned doctor of a patient, or every doctor covering the ward. */
export async function doctorsFor(client, patient) {
  const assigned = Number(patient?.data?.assignedDoctorId);
  if (Number.isInteger(assigned) && assigned > 0) {
    const ok = await client.query("SELECT id FROM users WHERE id = $1 AND role IN ('supervisor', 'admin') AND active", [assigned]);
    if (ok.rowCount) return [assigned];
  }
  return patient?.ward ? doctorsCovering(client, patient.ward) : [];
}

/**
 * Add an alert for each user. With a conflictId the alert is unique per user, kind and
 * conflict: if it already exists it is brought back to the top as unread (something new
 * happened, e.g. a third reading arrived) instead of being added twice.
 */
export async function addAlert(client, userIds, { kind, patientId, ward, data, conflictId = null }) {
  for (const id of [...new Set(userIds)].filter(Boolean)) {
    if (conflictId) {
      await client.query(
        `INSERT INTO doctor_alerts (user_id, kind, patient_id, ward, data, conflict_id) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, kind, conflict_id) WHERE conflict_id IS NOT NULL
         DO UPDATE SET data = EXCLUDED.data, read_at = NULL, created_at = now()`,
        [id, kind, patientId || null, ward || null, JSON.stringify(data || {}), conflictId],
      );
    } else {
      await client.query('INSERT INTO doctor_alerts (user_id, kind, patient_id, ward, data) VALUES ($1, $2, $3, $4, $5)',
        [id, kind, patientId || null, ward || null, JSON.stringify(data || {})]);
    }
  }
}

/** A conflict was resolved: its "please review" alerts are done for every doctor. */
export async function closeConflictAlerts(client, conflictId) {
  await client.query('UPDATE doctor_alerts SET read_at = now() WHERE conflict_id = $1 AND kind = ANY($2) AND read_at IS NULL',
    [conflictId, CONFLICT_ALERTS]);
}

export async function listAlerts(userId) {
  // Alerts about a conflict that is still open come first, read or not: they stay
  // visible until the conflict is resolved.
  const [list, unread] = await Promise.all([
    query(
      `SELECT a.id, a.kind, a.patient_id, a.ward, a.data, a.created_at, a.read_at, a.conflict_id, c.status AS conflict_status
         FROM doctor_alerts a LEFT JOIN conflicts c ON c.id = a.conflict_id
        WHERE a.user_id = $1
        ORDER BY (a.kind = ANY($2) AND c.status = 'open') DESC, a.id DESC LIMIT 60`,
      [userId, CONFLICT_ALERTS],
    ),
    query('SELECT count(*)::int AS n FROM doctor_alerts WHERE user_id = $1 AND read_at IS NULL', [userId]),
  ]);
  return {
    alerts: list.rows.map((a) => ({
      id: String(a.id), kind: a.kind, patientId: a.patient_id, ward: a.ward, data: a.data, createdAt: a.created_at,
      read: Boolean(a.read_at), conflictId: a.conflict_id || null, conflictStatus: a.conflict_status || null,
      pinned: CONFLICT_ALERTS.includes(a.kind) && a.conflict_status === 'open',
    })),
    unread: unread.rows[0].n,
  };
}

/**
 * Mark alerts as read. "Mark all as read" leaves alerts about open conflicts unread:
 * those are only cleared by opening them (reviewing) or by resolving the conflict.
 */
export async function markRead(userId, { ids, all }) {
  if (all) {
    await query(
      `UPDATE doctor_alerts a SET read_at = now() WHERE a.user_id = $1 AND a.read_at IS NULL
         AND NOT (a.kind = ANY($2) AND EXISTS (SELECT 1 FROM conflicts c WHERE c.id = a.conflict_id AND c.status = 'open'))`,
      [userId, CONFLICT_ALERTS],
    );
  } else if (Array.isArray(ids) && ids.length) {
    await query('UPDATE doctor_alerts SET read_at = now() WHERE user_id = $1 AND id = ANY($2::bigint[]) AND read_at IS NULL', [userId, ids.map(Number).filter(Number.isFinite)]);
  }
}

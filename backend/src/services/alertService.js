// Doctor alerts: written in the same database transaction as the change that causes
// them, so an alert can never point to something that was not saved.
import { query } from '../database/pool.js';
import { inScope } from '../../../shared/areas.js';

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

export async function addAlert(client, userIds, { kind, patientId, ward, data }) {
  for (const id of [...new Set(userIds)].filter(Boolean)) {
    await client.query('INSERT INTO doctor_alerts (user_id, kind, patient_id, ward, data) VALUES ($1, $2, $3, $4, $5)',
      [id, kind, patientId || null, ward || null, JSON.stringify(data || {})]);
  }
}

export async function listAlerts(userId) {
  const [list, unread] = await Promise.all([
    query('SELECT id, kind, patient_id, ward, data, created_at, read_at FROM doctor_alerts WHERE user_id = $1 ORDER BY id DESC LIMIT 60', [userId]),
    query('SELECT count(*)::int AS n FROM doctor_alerts WHERE user_id = $1 AND read_at IS NULL', [userId]),
  ]);
  return { alerts: list.rows.map((a) => ({ id: String(a.id), kind: a.kind, patientId: a.patient_id, ward: a.ward, data: a.data, createdAt: a.created_at, read: Boolean(a.read_at) })), unread: unread.rows[0].n };
}

export async function markRead(userId, { ids, all }) {
  if (all) await query('UPDATE doctor_alerts SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId]);
  else if (Array.isArray(ids) && ids.length) {
    await query('UPDATE doctor_alerts SET read_at = now() WHERE user_id = $1 AND id = ANY($2::bigint[]) AND read_at IS NULL', [userId, ids.map(Number).filter(Number.isFinite)]);
  }
}

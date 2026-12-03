// Doctors list (for referrals) and patient messages.
import { query } from '../database/pool.js';
import { canAccessWard, audit } from '../middleware/auth.js';
import { inScope, areaLabel } from '../../../shared/areas.js';
import { sendSms, smsProvider, normalizeNepalMobile } from '../services/smsService.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// Doctors whose area covers the given ward (or the user's own wards).
export async function listDoctors(req, res) {
  const ward = String(req.query.ward || req.user.wards?.[0] || '');
  const { rows } = await query(
    "SELECT id, full_name, wards FROM users WHERE role = 'supervisor' AND active AND approved ORDER BY full_name",
  );
  const doctors = rows
    .filter((d) => !ward || (d.wards || []).some((scope) => inScope(ward, [scope])))
    .map((d) => ({ id: String(d.id), name: d.full_name, area: (d.wards || []).map((w) => areaLabel(w, { short: true })).join('; ') }));
  res.json({ doctors });
}

async function patientFor(req, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw fail(404, 'Patient not found.');
  const p = (await query("SELECT id, ward, data FROM records WHERE id = $1 AND entity = 'patient' AND NOT deleted", [id])).rows[0];
  if (!p) throw fail(404, 'Patient not found. If the patient was registered offline, sync first.');
  if (!canAccessWard(req.user, p.ward)) throw fail(403, 'This patient is outside your area.');
  return p;
}

export async function listNotifications(req, res) {
  const p = await patientFor(req, req.query.patientId);
  const { rows } = await query(
    `SELECT n.id, n.message, n.severity, n.status, n.provider, n.error, n.phone, n.created_at, n.sent_at, u.full_name AS sent_by
       FROM notifications n LEFT JOIN users u ON u.id = n.created_by WHERE n.patient_id = $1 ORDER BY n.created_at DESC LIMIT 50`,
    [p.id],
  );
  res.json({ notifications: rows, smsReady: Boolean(smsProvider()) });
}

// A doctor sends a short message to the patient's phone (only with the patient's consent).
export async function sendNotification(req, res) {
  const p = await patientFor(req, req.body?.patientId);
  const message = String(req.body?.message || '').trim();
  if (message.length < 5) throw fail(400, 'Write the message first.');
  if (message.length > 480) throw fail(400, 'The message is too long for an SMS (480 characters at most).');
  if (p.data.smsConsent !== 'yes') throw fail(400, 'This patient has not agreed to receive SMS messages. Ask them, then tick "Agrees to SMS messages" in their details.');
  const phone = normalizeNepalMobile(p.data.phone);
  if (!phone) throw fail(400, 'This patient has no valid mobile number (10 digits starting with 97 or 98).');
  const severity = ['normal', 'attention', 'urgent', 'critical'].includes(req.body?.severity) ? req.body.severity : null;

  const row = (await query(
    'INSERT INTO notifications (patient_id, ward, phone, message, severity, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [p.id, p.ward, phone, message, severity, req.user.id],
  )).rows[0];
  const result = await sendSms(phone, message);
  await query(
    `UPDATE notifications SET status = $2, provider = $3, error = $4, sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE NULL END WHERE id = $1`,
    [row.id, result.status, result.provider, result.error || null],
  );
  await audit(req.user, 'notification.send', p.id, { notificationId: row.id, status: result.status, severity }, req.ip);
  res.status(201).json({ id: row.id, status: result.status, error: result.error || null });
}

// Doctors list (for referrals) and patient messages.
import { query } from '../database/pool.js';
import { canAccessWard, audit } from '../middleware/auth.js';
import { inScope, areaLabel } from '../../../shared/areas.js';
import { sendPatientMessage, channels, normalizeNepalMobile, MAX_LENGTH } from '../services/messageService.js';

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
    `SELECT n.id, n.message, n.severity, n.status, n.provider, n.channel, n.kind, n.followup_id, n.error, n.phone,
            n.created_at, n.sent_at, n.delivered_at, n.read_at, n.status_at, u.full_name AS sent_by
       FROM notifications n LEFT JOIN users u ON u.id = n.created_by WHERE n.patient_id = $1 ORDER BY n.created_at DESC LIMIT 50`,
    [p.id],
  );
  // Account codes are secrets: only show that one was sent, never the text.
  const notifications = rows.map((n) => (n.kind === 'account_code' ? { ...n, message: null } : n));
  res.json({ notifications, channels: channels(), smsReady: channels().length > 0 });
}

// A doctor sends a message to the patient's phone (only with the patient's consent).
export async function sendNotification(req, res) {
  const p = await patientFor(req, req.body?.patientId);
  const channel = ['whatsapp', 'sms'].includes(req.body?.channel) ? req.body.channel : channels()[0] || 'whatsapp';
  const message = String(req.body?.message || '').trim();
  if (message.length < 5) throw fail(400, 'Write the message first.');
  if (message.length > MAX_LENGTH[channel]) throw fail(400, `The message is too long (${MAX_LENGTH[channel]} characters at most).`);
  if (p.data.smsConsent !== 'yes') throw fail(400, 'This patient has not agreed to receive messages. Ask them, then set "Agrees to SMS / WhatsApp messages" to Yes in their details.');
  const phone = normalizeNepalMobile(p.data.phone);
  if (!phone) throw fail(400, 'This patient has no valid mobile number (10 digits starting with 97 or 98).');
  const severity = ['normal', 'attention', 'urgent', 'critical', 'followup'].includes(req.body?.severity) ? req.body.severity : null;

  const r = await sendPatientMessage({ patientId: p.id, ward: p.ward, phone, message, severity, createdBy: req.user.id, channel });
  await audit(req.user, 'notification.send', p.id, { notificationId: r.id, channel: r.channel, status: r.status, severity }, req.ip);
  res.status(201).json({ id: r.id, channel: r.channel, status: r.status, error: r.error || null });
}

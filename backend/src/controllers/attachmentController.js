// Attachments (photos of ANC cards, lab reports) are stored in MinIO object
// storage; PostgreSQL only keeps the metadata (DDIA Ch.3/4 — keep large blobs
// out of the transactional database).
import { query } from '../database/pool.js';
import { canAccessWard, audit } from '../middleware/auth.js';
import { putObject, getObject, deleteObject } from '../services/storageService.js';
import { canonicalPatientId, patientGroup } from '../services/syncService.js';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

// The patient's own record and the registrations linked to it as the same person.
async function patientGroupOf(user) {
  if (user.role !== 'patient' || !user.patientId) return [];
  return patientGroup({ query }, await canonicalPatientId({ query }, user.patientId));
}

// Staff: any record in their wards. Patients: only their own records; which documents
// of those they may see is checked per document (only the ones a doctor sent them).
async function accessibleRecord(user, recordId) {
  const record = (await query('SELECT id, entity, ward, data FROM records WHERE id = $1 AND NOT deleted', [recordId])).rows[0];
  if (!record) return null;
  if (user.role !== 'patient') return canAccessWard(user, record.ward) ? record : null;
  const group = await patientGroupOf(user);
  return group.includes(record.id) || group.includes(record.data?.patientId) ? record : null;
}

const COLUMNS = `a.id, a.record_id, a.filename, a.content_type, a.size_bytes, a.storage, a.created_at,
  a.sent_to_patient_at, a.sent_to_patient_by, u.full_name AS uploaded_by, a.uploaded_by AS uploaded_by_id`;

export async function upload(req, res) {
  const { recordId, filename, contentType, dataBase64 } = req.body || {};
  if (!recordId || !filename || !dataBase64) return res.status(400).json({ error: 'recordId, filename and dataBase64 are required.' });
  if (!ALLOWED.includes(contentType)) return res.status(400).json({ error: 'Upload a JPG, PNG, WEBP image or a PDF.' });
  const rec = (await query('SELECT id, ward FROM records WHERE id = $1', [recordId])).rows[0];
  if (!rec || !canAccessWard(req.user, rec.ward)) return res.status(404).json({ error: 'Record not found.' });
  const buffer = Buffer.from(dataBase64, 'base64');
  if (buffer.length > MAX_BYTES) return res.status(413).json({ error: 'Files must be 5 MB or smaller.' });
  const id = crypto.randomUUID();
  const safeName = filename.replace(/[^\w.\-]+/g, '_').slice(0, 100);
  const key = `${rec.ward}/${recordId}/${id}-${safeName}`;
  const stored = await putObject('attachments', key, buffer, contentType);
  await query(
    `INSERT INTO attachments (id, record_id, ward, filename, content_type, size_bytes, storage, object_key, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [id, recordId, rec.ward, safeName, contentType, buffer.length, stored.storage, key, req.user.id],
  );
  await audit(req.user, 'attachment.upload', id, { recordId, size: buffer.length }, req.ip);
  res.status(201).json({ id, filename: safeName, contentType, size: buffer.length, storage: stored.storage });
}

export async function listForRecord(req, res) {
  if (!await accessibleRecord(req.user, req.params.recordId)) return res.status(404).json({ error: 'Record not found.' });
  const { rows } = await query(
    `SELECT ${COLUMNS}
     FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
     WHERE a.record_id = $1 AND ($2 OR a.sent_to_patient_at IS NOT NULL) ORDER BY a.created_at DESC`,
    [req.params.recordId, req.user.role !== 'patient'],
  );
  res.json({ attachments: rows });
}

/** Every document a doctor sent to this patient, under any of their records. */
export async function mine(req, res) {
  const group = await patientGroupOf(req.user);
  if (!group.length) return res.json({ attachments: [] });
  const { rows } = await query(
    `SELECT ${COLUMNS}
     FROM attachments a
     JOIN records r ON r.id = a.record_id AND NOT r.deleted
     LEFT JOIN users u ON u.id = a.uploaded_by
     WHERE a.sent_to_patient_at IS NOT NULL
       AND (r.id = ANY($1::uuid[]) OR r.data->>'patientId' = ANY($2::text[]))
     ORDER BY a.sent_to_patient_at DESC`,
    [group, group],
  );
  res.json({ attachments: rows });
}

export async function download(req, res) {
  const a = (await query('SELECT * FROM attachments WHERE id = $1', [req.params.id])).rows[0];
  if (!a || (req.user.role === 'patient' && !a.sent_to_patient_at) || !await accessibleRecord(req.user, a.record_id)) {
    return res.status(404).json({ error: 'File not found.' });
  }
  const buf = await getObject('attachments', a.object_key, a.storage);
  res.setHeader('Content-Type', a.content_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${a.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buf);
}

const STAFF = ['admin', 'supervisor'];

/**
 * Delete a document. Doctors: any document in their area. Health workers: only their own
 * upload that was not sent to the patient yet (e.g. a duplicate). Patients: never.
 * A sent document disappears from the patient's dashboard too. Kept in the audit log.
 */
export async function remove(req, res) {
  const a = /^[0-9a-f-]{36}$/i.test(req.params.id) ? (await query('SELECT * FROM attachments WHERE id = $1', [req.params.id])).rows[0] : null;
  if (!a || req.user.role === 'patient' || !canAccessWard(req.user, a.ward)) return res.status(404).json({ error: 'File not found.' });
  if (!STAFF.includes(req.user.role) && (a.uploaded_by !== req.user.id || a.sent_to_patient_at)) {
    return res.status(403).json({ error: 'Only a doctor can delete this document. You can delete your own uploads that were not sent yet.' });
  }
  await query('DELETE FROM attachments WHERE id = $1', [a.id]);
  await deleteObject('attachments', a.object_key, a.storage).catch((e) => console.warn('[attachments] file not removed from storage:', e.message));
  await audit(req.user, 'attachment.delete', a.id, { recordId: a.record_id, filename: a.filename, wasSent: Boolean(a.sent_to_patient_at) }, req.ip);
  res.json({ ok: true, id: a.id });
}

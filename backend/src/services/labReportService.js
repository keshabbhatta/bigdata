// Lab reports from the laboratory, delivered by the doctor to the patient's own account.
//
//   1. A health worker collects the sample; the laboratory returns a report (PDF or photo).
//   2. The doctor uploads it for the patient with its details   -> status 'uploaded'
//      Only staff in the patient's area can see it.
//   3. The doctor sends it to the patient's linked account      -> status 'sent'
//      The patient gets an alert in the app. Sending twice changes nothing.
//   4. The patient opens it                                     -> status 'viewed'
//   5. The patient downloads the file                           -> status 'downloaded'
//
// Security: every function gets the signed-in user and checks access itself.
//   - Staff: only patients and reports inside their area (wards), like every other record.
//   - Patients: only reports of their own record (and registrations confirmed as the same
//     person), and only after a doctor sent them. Anything else answers 404, so a report id
//     from someone else reveals nothing, not even that it exists.
//   - Files are never public: they are read from storage and sent by these checked routes.
import crypto from 'node:crypto';
import { query, withTransaction } from '../database/pool.js';
import { canAccessWard, wardPatterns, audit } from '../middleware/auth.js';
import { inScope } from '../../../shared/areas.js';
import { patientInScope, linkedAccount } from './accountLinkService.js';
import { canonicalPatientId, patientGroup } from './syncService.js';
import { addAlert } from './alertService.js';
import { putObject, getObject, deleteObject } from './storageService.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const BUCKET = 'lab-reports';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['uploaded', 'sent', 'viewed', 'downloaded'];
const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const pool = { query };

const fail = (status, message) => Object.assign(new Error(message), { status });
const notFound = () => fail(404, 'Lab report not found.');

/** The real type of a file, from its first bytes (the browser's file type is not trusted). */
export function sniffType(buf) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

function text(v, max, label) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw fail(400, `${label} must be text.`);
  const s = v.trim();
  if (s.length > max) throw fail(400, `${label} must be ${max} characters or fewer.`);
  return s || null;
}

function date(v, label) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw fail(400, `${label} must be a date (YYYY-MM-DD).`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw fail(400, `${label} is not a real date.`);
  // One day of slack: Nepal is ahead of UTC, so "today" there can be tomorrow in UTC.
  if (d.getTime() > Date.now() + 86_400_000) throw fail(400, `${label} cannot be in the future.`);
  if (d.getUTCFullYear() < 1990) throw fail(400, `${label} is too far in the past.`);
  return v;
}

/** A file name that is safe in storage keys, headers and on every phone. */
function safeFileName(name, type) {
  const base = String(name || '').replace(/\.[^.]*$/, '').replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'lab-report';
  return `${base}.${EXT[type]}`;
}

// Columns sent to the app. The storage key is never sent.
const SELECT = `
  SELECT lr.id, lr.patient_id, lr.ward, lr.report_title, lr.test_type, lr.laboratory_name,
         to_char(lr.sample_collection_date, 'YYYY-MM-DD') AS sample_collection_date,
         to_char(lr.report_date, 'YYYY-MM-DD') AS report_date,
         lr.file_name, lr.file_type, lr.file_size, lr.doctor_remarks, lr.status,
         lr.uploaded_at, lr.sent_at, lr.viewed_at, lr.downloaded_at, lr.updated_at,
         lr.doctor_id, d.full_name AS doctor_name, lr.health_worker_id, w.full_name AS health_worker_name,
         s.full_name AS sent_by_name,
         p.data->>'name' AS patient_name, p.data->>'age' AS patient_age, p.data->>'sex' AS patient_sex
    FROM lab_reports lr
    LEFT JOIN users d ON d.id = lr.doctor_id
    LEFT JOIN users w ON w.id = lr.health_worker_id
    LEFT JOIN users s ON s.id = lr.sent_by
    LEFT JOIN LATERAL (SELECT data FROM records WHERE id = lr.patient_id AND entity = 'patient' LIMIT 1) p ON TRUE`;

function shape(r, { forPatient = false } = {}) {
  const out = {
    id: r.id,
    patientId: r.patient_id,
    patientName: r.patient_name || null,
    title: r.report_title,
    testType: r.test_type,
    laboratoryName: r.laboratory_name,
    sampleCollectionDate: r.sample_collection_date,
    reportDate: r.report_date,
    fileName: r.file_name,
    fileType: r.file_type,
    fileSize: r.file_size,
    remarks: r.doctor_remarks,
    status: r.status,
    uploadedAt: r.uploaded_at,
    sentAt: r.sent_at,
    viewedAt: r.viewed_at,
    downloadedAt: r.downloaded_at,
    doctorName: r.doctor_name || null,
    sentByName: r.sent_by_name || null,
  };
  if (forPatient) return out;
  return {
    ...out,
    ward: r.ward,
    patientAge: r.patient_age ? Number(r.patient_age) : null,
    patientSex: r.patient_sex || null,
    doctorId: r.doctor_id,
    healthWorkerId: r.health_worker_id,
    healthWorkerName: r.health_worker_name || null,
  };
}

/** A report a staff member may see (inside their area), or 404. */
async function staffReport(user, id) {
  if (!UUID_RE.test(String(id || ''))) throw notFound();
  const row = (await query(`${SELECT} WHERE lr.id = $1`, [id])).rows[0];
  if (!row || !canAccessWard(user, row.ward)) throw notFound();
  return row;
}

/** The patient's own record and every registration confirmed as the same person. */
async function ownGroup(user) {
  if (user.role !== 'patient' || !user.patientId) return [];
  return patientGroup(pool, await canonicalPatientId(pool, user.patientId));
}

/** A report this patient may see: their own, and sent by a doctor. Otherwise 404. */
async function patientReport(user, id) {
  if (!UUID_RE.test(String(id || ''))) throw notFound();
  const group = await ownGroup(user);
  if (!group.length) throw notFound();
  const row = (await query(`${SELECT} WHERE lr.id = $1 AND lr.patient_id = ANY($2::uuid[]) AND lr.status <> 'uploaded'`, [id, group])).rows[0];
  if (!row) throw notFound();
  return row;
}

/** Health workers who work in the patient's area (who may have collected the sample). */
export async function healthWorkersFor(user, patientId) {
  const p = await patientInScope(user, patientId);
  const { rows } = await query("SELECT id, full_name, wards FROM users WHERE role = 'worker' AND active AND approved ORDER BY full_name");
  return { workers: rows.filter((w) => inScope(p.ward, w.wards || [])).map((w) => ({ id: w.id, name: w.full_name })) };
}

/** Step 2: the doctor uploads the report for a patient. */
export async function uploadReport(user, patientId, body, ip) {
  const b = body || {};
  const p = await patientInScope(user, patientId);
  const title = text(b.title, 200, 'Report title');
  if (!title) throw fail(400, 'Report title is required.');
  const testType = text(b.testType, 200, 'Test name');
  const laboratoryName = text(b.laboratoryName, 200, 'Laboratory name');
  const remarks = text(b.remarks, 2000, "Doctor's remarks");
  const sampleCollectionDate = date(b.sampleCollectionDate, 'Sample collection date');
  const reportDate = date(b.reportDate, 'Report date');
  if (sampleCollectionDate && reportDate && sampleCollectionDate > reportDate) throw fail(400, 'The sample collection date cannot be after the report date.');

  let healthWorkerId = null;
  if (b.healthWorkerId !== undefined && b.healthWorkerId !== null && b.healthWorkerId !== '') {
    healthWorkerId = Number(b.healthWorkerId);
    const w = Number.isInteger(healthWorkerId)
      ? (await query("SELECT id, wards FROM users WHERE id = $1 AND role = 'worker' AND active", [healthWorkerId])).rows[0] : null;
    if (!w || !inScope(p.ward, w.wards || [])) throw fail(400, 'Choose a health worker who works in this patient\'s area.');
  }

  if (typeof b.dataBase64 !== 'string' || !b.dataBase64) throw fail(400, 'Choose the lab report file to upload.');
  const encoded = b.dataBase64.replace(/^data:[^,]*,/, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw fail(400, 'The file could not be read. Choose it again.');
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length) throw fail(400, 'The file is empty.');
  if (buffer.length > MAX_FILE_BYTES) throw fail(413, 'The file is too large. Lab reports must be 10 MB or smaller.');
  const type = sniffType(buffer);
  // The type is decided by the file's content, not its name or what the browser says.
  if (!type) throw fail(415, 'This file type is not supported. Upload a PDF, JPG or PNG file.');

  const id = crypto.randomUUID();
  const fileName = safeFileName(b.fileName, type);
  // The key has no names in it: only ids.
  const key = `${p.ward}/${p.id}/${id}.${EXT[type]}`;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const stored = await putObject(BUCKET, key, buffer, type);
  try {
    await query(
      `INSERT INTO lab_reports (id, patient_id, ward, doctor_id, health_worker_id, report_title, test_type, laboratory_name,
         sample_collection_date, report_date, storage, storage_key, file_name, file_type, file_size, file_sha256, doctor_remarks)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [id, p.id, p.ward, user.id, healthWorkerId, title, testType, laboratoryName, sampleCollectionDate, reportDate,
        stored.storage, key, fileName, type, buffer.length, sha256, remarks],
    );
  } catch (e) {
    await deleteObject(BUCKET, key, stored.storage).catch(() => {});
    throw e;
  }
  await audit(user, 'lab_report.upload', id, { patientId: p.id, size: buffer.length, type }, ip);
  return { report: shape(await staffReport(user, id)) };
}

/** Lab reports staff can see: one patient's, or the history with filters. */
export async function listForStaff(user, { patientId, status, from, to, limit } = {}) {
  const where = [];
  const args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('$?', `$${args.length}`)); };
  const patterns = wardPatterns(user);
  if (patterns) add('lr.ward LIKE ANY($?)', patterns);
  if (patientId) {
    if (!UUID_RE.test(String(patientId))) throw fail(404, 'Patient not found.');
    const group = await patientGroup(pool, await canonicalPatientId(pool, patientId));
    add('lr.patient_id = ANY($?::uuid[])', group);
  }
  if (status) {
    if (!STATUSES.includes(status)) throw fail(400, 'Unknown status.');
    add('lr.status = $?', status);
  }
  if (from) add('coalesce(lr.report_date, lr.uploaded_at::date) >= $?::date', date(from, 'From date'));
  if (to) add('coalesce(lr.report_date, lr.uploaded_at::date) <= $?::date', date(to, 'To date'));
  const n = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const { rows } = await query(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY coalesce(lr.report_date, lr.uploaded_at::date) DESC, lr.uploaded_at DESC LIMIT ${n}`,
    args,
  );
  return { reports: rows.map((r) => shape(r)) };
}

/** Step 3: the doctor sends the uploaded report to the patient's linked account. */
export async function sendReport(user, id, ip) {
  const r = await staffReport(user, id);
  if (r.status !== 'uploaded') return { report: shape(r), already: true };
  // The patient must still be there and in this doctor's area, with their own account.
  const p = await patientInScope(user, r.patient_id);
  const account = await linkedAccount(await patientGroup(pool, p.id));
  if (!account) throw fail(409, 'This patient has not created an account yet. Give them an account code first; the report can be sent once their account is linked.');
  // Never send a report whose file cannot be opened.
  const file = (await query('SELECT storage, storage_key, file_size FROM lab_reports WHERE id = $1', [r.id])).rows[0];
  const buf = await getObject(BUCKET, file.storage_key, file.storage);
  if (buf.length !== file.file_size) throw fail(409, 'The stored file is incomplete. Upload the report again.');

  const sent = await withTransaction(async (client) => {
    // Only one send wins, even when the button is pressed twice or the request is retried.
    const { rows } = await client.query(
      `UPDATE lab_reports SET status = 'sent', sent_at = now(), sent_by = $2, updated_at = now()
        WHERE id = $1 AND status = 'uploaded' RETURNING id`,
      [r.id, user.id],
    );
    if (!rows.length) return false;
    await addAlert(client, [account.id], {
      kind: 'lab_report', patientId: p.id, ward: p.ward,
      data: { reportId: r.id, title: r.report_title, testType: r.test_type, doctor: user.name || user.username },
    });
    return true;
  });
  if (sent) await audit(user, 'lab_report.sent_to_patient', r.id, { patientId: p.id, account: account.id }, ip);
  return { report: shape(await staffReport(user, id)), ...(sent ? {} : { already: true }) };
}

/**
 * A doctor deletes a lab report (e.g. uploaded twice or for the wrong patient). If it was
 * sent, it also disappears from the patient's dashboard and its alert is removed.
 * The deletion is kept in the audit log.
 */
export async function deleteReport(user, id, ip) {
  const r = await staffReport(user, id);
  const f = (await query('SELECT storage, storage_key FROM lab_reports WHERE id = $1', [r.id])).rows[0];
  await withTransaction(async (client) => {
    await client.query('DELETE FROM lab_reports WHERE id = $1', [r.id]);
    await client.query("DELETE FROM doctor_alerts WHERE kind = 'lab_report' AND data->>'reportId' = $1", [r.id]);
  });
  await deleteObject(BUCKET, f.storage_key, f.storage).catch((e) => console.warn('[lab-reports] file not removed from storage:', e.message));
  await audit(user, 'lab_report.delete', r.id, { patientId: r.patient_id, title: r.report_title, status: r.status }, ip);
  return { ok: true, id: r.id };
}

/** The report file for staff (does not change the patient's status). */
export async function staffFile(user, id) {
  const r = await staffReport(user, id);
  const f = (await query('SELECT storage, storage_key FROM lab_reports WHERE id = $1', [r.id])).rows[0];
  return { report: r, buffer: await getObject(BUCKET, f.storage_key, f.storage) };
}

/** Lab reports a doctor sent to this patient. */
export async function listForPatient(user) {
  const group = await ownGroup(user);
  if (!group.length) return { reports: [], unread: 0 };
  const { rows } = await query(
    `${SELECT} WHERE lr.patient_id = ANY($1::uuid[]) AND lr.status <> 'uploaded' ORDER BY lr.sent_at DESC`,
    [group],
  );
  return { reports: rows.map((r) => shape(r, { forPatient: true })), unread: rows.filter((r) => r.status === 'sent').length };
}

/** Status moves forward only; each time is kept from the first time it happened. */
async function markOpened(user, id, action) {
  await query(
    action === 'downloaded'
      ? `UPDATE lab_reports SET downloaded_at = coalesce(downloaded_at, now()), status = 'downloaded', updated_at = now()
          WHERE id = $1 AND status <> 'uploaded'`
      : `UPDATE lab_reports SET viewed_at = coalesce(viewed_at, now()),
                status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END, updated_at = now()
          WHERE id = $1 AND status <> 'uploaded'`,
    [id],
  );
  // The "new lab report" alert is done once the patient opened the report.
  await query("UPDATE doctor_alerts SET read_at = now() WHERE user_id = $1 AND kind = 'lab_report' AND data->>'reportId' = $2 AND read_at IS NULL",
    [user.id, id]);
}

/** The patient opens one of their reports (marks it viewed). */
export async function openForPatient(user, id, ip) {
  const r = await patientReport(user, id);
  await markOpened(user, r.id, 'viewed');
  if (!r.viewed_at) await audit(user, 'lab_report.viewed', r.id, null, ip);
  return { report: shape(await patientReport(user, id), { forPatient: true }) };
}

/** The patient's file: preview marks it viewed, download marks it downloaded. */
export async function patientFile(user, id, { download = false } = {}, ip) {
  const r = await patientReport(user, id);
  const f = (await query('SELECT storage, storage_key FROM lab_reports WHERE id = $1', [r.id])).rows[0];
  const buffer = await getObject(BUCKET, f.storage_key, f.storage);
  await markOpened(user, r.id, download ? 'downloaded' : 'viewed');
  if (download && !r.downloaded_at) await audit(user, 'lab_report.downloaded', r.id, null, ip);
  return { report: r, buffer };
}

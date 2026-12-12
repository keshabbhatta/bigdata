// Patients link their own account to the health record a health worker created.
//
// A name or phone number is never enough: the patient must enter a one-time code that
// someone who knows them gave them. A health worker or doctor in the patient's ward
// creates the code (after seeing the patient), hands it over on paper and, if the patient
// agreed to messages, it is also sent to the phone number in the record.
//   - 8 random digits, only a keyed hash is stored, valid for 7 days, used once
//   - a new code replaces any earlier one
//   - the right code always works at once; there is no lockout. After 5 wrong codes in
//     15 minutes, each further wrong code is answered only after a few seconds, so a
//     person barely notices but guessing codes automatically becomes far too slow
//   - a record can belong to one patient account only
// After linking, the patient sees everything recorded for them, including what was
// recorded before the account existed and under registrations linked as the same person.
import crypto from 'node:crypto';
import { query, withTransaction } from '../database/pool.js';
import { canAccessWard, audit } from '../middleware/auth.js';
import { config } from '../config.js';
import { canonicalPatientId, patientGroup, writeInTransaction } from './syncService.js';
import { sendPatientMessage, channels, normalizeNepalMobile } from './messageService.js';
import { getObject } from './storageService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_DAYS = 7;
const MAX_FAILURES = 5;
const WINDOW_MIN = 15;
const SLOW_ANSWER_MS = 3000;

const fail = (status, message) => Object.assign(new Error(message), { status });
const hashCode = (code) => crypto.createHmac('sha256', `${config.jwtSecret}:patient-link`).update(code).digest('hex');
const pool = { query };

export async function patientInScope(user, patientId) {
  if (!UUID_RE.test(String(patientId || ''))) throw fail(404, 'Patient not found.');
  const id = await canonicalPatientId(pool, patientId);
  const p = (await query("SELECT id, ward, data FROM records WHERE id = $1 AND entity = 'patient' AND NOT deleted", [id])).rows[0];
  if (!p) throw fail(404, 'Patient not found. If the patient was registered offline, sync first.');
  if (!canAccessWard(user, p.ward)) throw fail(403, 'This patient is outside your area.');
  return p;
}

export async function linkedAccount(patientIds) {
  return (await query(
    "SELECT id, full_name, created_at FROM users WHERE role = 'patient' AND active AND patient_id = ANY($1::uuid[]) ORDER BY id LIMIT 1",
    [patientIds],
  )).rows[0] || null;
}

const mask = (phone) => (phone ? `${phone.slice(0, 3)}*****${phone.slice(-2)}` : null);

/** Is there a patient account for this record? (shown to doctors and health workers) */
export async function accountStatus(user, patientId) {
  const p = await patientInScope(user, patientId);
  const group = await patientGroup(pool, p.id);
  const account = await linkedAccount(group);
  if (account) return { status: 'linked', patientId: p.id, since: account.created_at };
  const code = (await query(
    `SELECT created_at, expires_at FROM patient_link_codes
      WHERE patient_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [p.id],
  )).rows[0];
  return { status: code ? 'code_issued' : 'none', patientId: p.id, codeCreatedAt: code?.created_at || null, codeExpiresAt: code?.expires_at || null };
}

/** A health worker or doctor creates a code for the patient in front of them. */
export async function issueLinkCode(user, patientId, { send = false } = {}, ip) {
  const p = await patientInScope(user, patientId);
  const group = await patientGroup(pool, p.id);
  if (await linkedAccount(group)) throw fail(409, 'This patient already has an account linked to the record.');
  const code = String(crypto.randomInt(0, 100_000_000)).padStart(8, '0');
  const expiresAt = new Date(Date.now() + VALID_DAYS * 86_400_000);
  await withTransaction(async (client) => {
    await client.query('UPDATE patient_link_codes SET revoked_at = now() WHERE patient_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [p.id]);
    await client.query(
      'INSERT INTO patient_link_codes (patient_id, ward, code_hash, created_by, expires_at) VALUES ($1, $2, $3, $4, $5)',
      [p.id, p.ward, hashCode(code), user.id, expiresAt],
    );
  });
  const pretty = `${code.slice(0, 4)} ${code.slice(4)}`;
  let delivery = { status: 'not_sent', reason: null };
  const phone = normalizeNepalMobile(p.data.phone);
  if (!send) delivery.reason = 'not_requested';
  else if (p.data.smsConsent !== 'yes') delivery.reason = 'no_consent';
  else if (!phone) delivery.reason = 'no_phone';
  else if (!channels().length) delivery.reason = 'not_configured';
  else {
    // Only the code: no name, no medical information in the message.
    const message = `Sewika: your code to open your health record is ${pretty}. It works for ${VALID_DAYS} days. Do not share it.\n`
      + `सेविका: तपाईंको स्वास्थ्य रेकर्ड खोल्ने कोड ${pretty} हो। यो ${VALID_DAYS} दिनसम्म चल्छ। अरूलाई नदिनुहोस्।`;
    const r = await sendPatientMessage({ patientId: p.id, ward: p.ward, phone, message, createdBy: user.id, kind: 'account_code' });
    delivery = { status: r.status, channel: r.channel, to: mask(phone), error: r.error || null };
  }
  await audit(user, 'patient.link_code', p.id, { expiresAt, delivery: delivery.status }, ip);
  return { code: pretty, expiresAt, delivery };
}

/**
 * A doctor shares a clinical record with the patient's own account. Only possible once
 * the patient has created an account and linked it to this record.
 */
export async function sendRecordToPatient(user, recordId, ip) {
  if (!UUID_RE.test(String(recordId || ''))) throw fail(404, 'Record not found.');
  const r = (await query("SELECT id, entity, ward, data FROM records WHERE id = $1 AND entity IN ('visit', 'report', 'labresult') AND NOT deleted", [recordId])).rows[0];
  if (!r) throw fail(404, 'Record not found. If it was written offline, sync first.');
  if (!canAccessWard(user, r.ward)) throw fail(403, 'This record is outside your area.');
  if (!r.data.patientId) throw fail(400, 'This record is not linked to a patient.');
  if (r.data.sentToPatientAt) return { id: r.id, sentToPatientAt: r.data.sentToPatientAt, already: true };
  const p = await patientInScope(user, r.data.patientId);
  const account = await linkedAccount(await patientGroup(pool, p.id));
  if (!account) throw fail(409, 'This patient has not created an account yet. Give them an account code first; the report can be sent once their account is linked.');
  const at = new Date().toISOString();
  await withTransaction((client) => writeInTransaction(client, user, {
    entity: r.entity, recordId: r.id, ward: r.ward, op: 'UPDATE', changes: { sentToPatientAt: at, sentToPatientBy: user.name || user.username },
  }));
  await audit(user, 'record.sent_to_patient', r.id, { patientId: p.id, entity: r.entity }, ip);
  return { id: r.id, sentToPatientAt: at };
}

export const sendReportToPatient = sendRecordToPatient;

/** A doctor sends an uploaded document (e.g. a lab report photo or PDF) to the patient's account. */
export async function sendAttachmentToPatient(user, attachmentId, ip) {
  if (!UUID_RE.test(String(attachmentId || ''))) throw fail(404, 'File not found.');
  const a = (await query(
    `SELECT a.id, a.sent_to_patient_at, r.id AS record_id, r.entity, r.ward, r.data
     FROM attachments a JOIN records r ON r.id = a.record_id AND NOT r.deleted WHERE a.id = $1`,
    [attachmentId],
  )).rows[0];
  if (!a) throw fail(404, 'File not found.');
  if (!canAccessWard(user, a.ward)) throw fail(403, 'This file is outside your area.');
  if (a.sent_to_patient_at) return { id: a.id, sentToPatientAt: a.sent_to_patient_at, already: true };
  const p = await patientInScope(user, a.entity === 'patient' ? a.record_id : a.data?.patientId);
  const account = await linkedAccount(await patientGroup(pool, p.id));
  if (!account) throw fail(409, 'This patient has not created an account yet. Give them an account code first; the document can be sent once their account is linked.');
  // Never send a document whose file can no longer be opened (e.g. lost from a wiped disk).
  const stored = (await query('SELECT object_key, storage FROM attachments WHERE id = $1', [a.id])).rows[0];
  await getObject('attachments', stored.object_key, stored.storage);
  const by = user.name || user.username;
  const { rows } = await query(
    'UPDATE attachments SET sent_to_patient_at = now(), sent_to_patient_by = $2 WHERE id = $1 RETURNING sent_to_patient_at',
    [a.id, by],
  );
  await audit(user, 'attachment.sent_to_patient', a.id, { patientId: p.id }, ip);
  return { id: a.id, sentToPatientAt: rows[0].sent_to_patient_at, sentToPatientBy: by };
}

/** The patient enters the code in their own account. */
export async function redeemLinkCode(user, rawCode, ip) {
  if (user.role !== 'patient') throw fail(403, 'Only a patient account can be linked to a health record.');
  const code = String(rawCode || '').replace(/\D/g, '');
  const wrong = async () => {
    await query('INSERT INTO link_attempts (user_id, ok) VALUES ($1, FALSE)', [user.id]);
    await audit(user, 'patient.link_failed', null, null, ip);
    // No lockout: many wrong codes only make each wrong answer slower.
    const failures = (await query(
      `SELECT count(*)::int AS n FROM link_attempts WHERE user_id = $1 AND NOT ok AND at > now() - interval '${WINDOW_MIN} minutes'`,
      [user.id],
    )).rows[0].n;
    if (failures > MAX_FAILURES) await new Promise((r) => setTimeout(r, SLOW_ANSWER_MS));
    return fail(400, 'This code is not right or has expired. Check it, or ask your health worker for a new code.');
  };
  if (code.length !== 8) throw await wrong();

  const result = await withTransaction(async (client) => {
    const row = (await client.query(
      `SELECT * FROM patient_link_codes WHERE code_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`,
      [hashCode(code)],
    )).rows[0];
    if (!row) return null;
    const patientId = await canonicalPatientId(client, row.patient_id);
    const group = await patientGroup(client, patientId);
    const other = (await client.query(
      "SELECT id FROM users WHERE role = 'patient' AND active AND id <> $1 AND patient_id = ANY($2::uuid[]) LIMIT 1", [user.id, group],
    )).rows[0];
    if (other) throw fail(409, 'This health record is already linked to another account. Please contact your health post.');
    if (user.patientId && !group.includes(user.patientId)) throw fail(409, 'Your account is already linked to a different health record. Please contact your health post.');
    const ward = (await client.query('SELECT ward FROM records WHERE id = $1', [patientId])).rows[0].ward;
    await client.query('UPDATE patient_link_codes SET used_at = now(), used_by = $2 WHERE id = $1', [row.id, user.id]);
    await client.query('UPDATE users SET patient_id = $2, approved = TRUE, wards = $3 WHERE id = $1', [user.id, patientId, [ward]]);
    await client.query('INSERT INTO link_attempts (user_id, ok) VALUES ($1, TRUE)', [user.id]);
    return { patientId, ward };
  });
  if (!result) throw await wrong();
  await audit(user, 'patient.link', result.patientId, null, ip);
  return result;
}

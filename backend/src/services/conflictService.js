// Clinical conflict review. A conflict is only closed by a doctor (or an administrator)
// choosing the correct value or entering a corrected one. Every original reading stays
// in the conflict's observations (the audit history); the decision is written as a
// normal versioned change, so every device pulls the resolution on its next sync.
//
// Three kinds of conflict:
//   examination  two health workers examined the same patient and the readings differ
//   identity     a new registration may be the same person as an existing patient
//   <field>      two phones changed the same clinical field (e.g. blood group) offline

import { ENTITIES, EXAM_READINGS, validateChanges } from '../../../shared/schema.js';
import { vvAddDot } from '../../../shared/versionVector.js';
import { withTransaction, query } from '../database/pool.js';
import { wardPatterns, canAccessWard } from '../middleware/auth.js';
import { serverClock } from './clock.js';
import { addAlert, closeConflictAlerts } from './alertService.js';
import { toClientConflict, writeInTransaction, canonicalPatientId, RejectError, STAFF } from './syncService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listConflicts(user, status = 'open') {
  const wards = wardPatterns(user);
  const { rows } = await query(
    `SELECT c.*, r.data AS record_data, r.entity AS record_entity
     FROM conflicts c JOIN records r ON r.id = c.record_id AND r.ward = c.ward
     WHERE ($1::text = 'all' OR c.status = $1) AND ($2::text[] IS NULL OR c.ward LIKE ANY($2))
     ORDER BY c.status = 'open' DESC, c.updated_at DESC LIMIT 200`,
    [status, wards],
  );
  return rows.map((r) => ({ ...toClientConflict(r), record: r.record_data }));
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function resolveConflict(user, conflictId, body, ip) {
  if (!STAFF.includes(user.role)) throw new HttpError(403, 'Only a doctor can resolve conflicts.');
  if (!UUID_RE.test(String(conflictId))) throw new HttpError(404, 'Conflict not found.');
  const { value, note, readings } = body || {};
  try {
    return await withTransaction(async (client) => {
      const head = (await client.query('SELECT record_id, ward FROM conflicts WHERE id = $1', [conflictId])).rows[0];
      if (!head) throw new HttpError(404, 'Conflict not found.');
      if (!canAccessWard(user, head.ward)) throw new HttpError(403, 'This conflict is outside your wards.');
      // Lock order: record first, then the conflict (the same order sync uses), so a
      // resolution and a sync touching the same patient can never deadlock.
      const rec = (await client.query('SELECT * FROM records WHERE ward = $1 AND id = $2 FOR UPDATE', [head.ward, head.record_id])).rows[0];
      const c = (await client.query('SELECT * FROM conflicts WHERE id = $1 FOR UPDATE', [conflictId])).rows[0];
      if (c.status !== 'open') throw new HttpError(409, 'This conflict was already resolved.');

      let resolution;
      if (c.field === 'examination') resolution = await resolveExamination(client, c, user, { value, note, readings });
      else if (c.field === 'identity') resolution = await resolveIdentity(client, c, user, { value, note });
      else resolution = await resolveField(client, c, rec, user, { value, note });

      // Every device pulls the record again, with the new open-conflict count.
      await client.query(
        `UPDATE records SET open_conflicts = (SELECT count(*)::int FROM conflicts WHERE record_id = $1 AND status = 'open'),
           server_seq = nextval('record_seq'), updated_at = now() WHERE id = $1`,
        [c.record_id],
      );
      await closeConflictAlerts(client, c.id);
      await notifyHealthWorkers(client, c, rec, user, resolution);
      await client.query(
        'INSERT INTO audit_log (user_id, username, action, target, details, ip) VALUES ($1, $2, $3, $4, $5, $6)',
        [user.id, user.username || null, c.field === 'examination' ? 'conflict.resolve_examination' : c.field === 'identity' ? 'conflict.resolve_identity' : 'conflict.resolve',
          c.id, JSON.stringify({ field: c.field, recordId: c.record_id, ...resolution, observations: c.observations.length }), ip || null],
      );
      return { id: c.id, status: 'resolved', resolution };
    });
  } catch (err) {
    if (err instanceof RejectError) throw new HttpError(400, err.reason);
    throw err;
  }
}

async function markResolved(client, c, user, resolution) {
  await client.query(
    "UPDATE conflicts SET status = 'resolved', resolution = $1, resolved_by = $2, resolved_at = now(), updated_at = now() WHERE id = $3",
    [JSON.stringify(resolution), user.id, c.id],
  );
}

/** Tell the health workers whose readings were in the conflict that a doctor decided. */
async function notifyHealthWorkers(client, c, rec, user, resolution) {
  const workers = [...new Set(c.observations.map((o) => Number(o.userId)).filter((id) => Number.isInteger(id) && id > 0 && id !== user.id))];
  if (!workers.length) return;
  const patientId = rec.entity === 'patient' ? rec.id : rec.data?.patientId || null;
  const patientName = rec.entity === 'patient' ? rec.data?.name
    : patientId && UUID_RE.test(patientId) ? (await client.query('SELECT data->>\'name\' AS name FROM records WHERE id = $1', [patientId])).rows[0]?.name : null;
  await addAlert(client, workers, {
    kind: 'resolved', conflictId: c.id, patientId, ward: c.ward,
    data: { patientName: patientName || null, field: c.field, by: user.name, outcome: resolution.outcome || null },
  });
}

/**
 * Two examinations of the same patient differ. The doctor accepts one reading (value =
 * its visit id), enters corrected readings (value = 'corrected'), or states that all are
 * valid ('all'). Accepting or correcting writes a doctor-verified examination with the
 * final readings; the original examinations are never changed.
 */
async function resolveExamination(client, c, user, { value, note, readings }) {
  const obs = c.observations;
  const chosen = obs.find((o) => o.value?.visitId === value);
  if (value !== 'all' && value !== 'corrected' && !chosen) throw new HttpError(400, 'Choose one of the readings, enter a corrected value, or keep all of them.');
  const text = String(note || '').trim();
  if ((value === 'all' || value === 'corrected') && !text) throw new HttpError(400, 'Add a short note explaining the decision.');
  if (text.length > 1000) throw new HttpError(400, 'The note is too long.');
  const at = new Date().toISOString();

  if (value === 'all') {
    const resolution = { value, note: text, by: user.name, byUserId: user.id, at, kind: 'examination', outcome: 'all' };
    await markResolved(client, c, user, resolution);
    return resolution;
  }

  // The final readings: given by the doctor, or those of the accepted examination.
  const given = readings && typeof readings === 'object' && !Array.isArray(readings) ? readings : null;
  if (value === 'corrected' && !given) throw new HttpError(400, 'Enter the corrected readings.');
  const source = given || chosen.value?.readings || {};
  const unknown = Object.keys(source).filter((k) => !EXAM_READINGS.includes(k));
  if (unknown.length) throw new HttpError(400, `Unknown reading: ${unknown.join(', ')}`);
  const final = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== null && v !== undefined && v !== ''));
  if (!Object.keys(final).length) throw new HttpError(400, 'Enter at least one reading.');
  const problems = validateChanges('visit', final);
  if (problems.length) throw new HttpError(400, problems.join('; '));

  const ref = chosen || [...obs].sort((a, b) => String(b.value?.date).localeCompare(String(a.value?.date)))[0];
  const verifiedVisitId = crypto.randomUUID();
  const resolution = {
    value, readings: final, note: text, by: user.name, byUserId: user.id, at, kind: 'examination',
    outcome: value === 'corrected' ? 'corrected' : 'accepted', verifiedVisitId,
    acceptedFrom: chosen ? { visitId: chosen.value.visitId, userName: chosen.userName ?? null } : null,
  };
  await markResolved(client, c, user, resolution);
  await writeInTransaction(client, user, {
    entity: 'visit', recordId: verifiedVisitId, ward: c.ward, op: 'CREATE',
    changes: {
      patientId: c.record_id, type: ref?.value?.type || 'general', date: ref?.value?.date || at.slice(0, 10),
      ...final, ...(text ? { findings: text } : {}), verifiesConflictId: c.id,
    },
  });
  return resolution;
}

/** A registration may be the same person as an existing patient: the doctor decides. */
async function resolveIdentity(client, c, user, { value, note }) {
  if (value !== 'same' && value !== 'different') throw new HttpError(400, 'Choose whether these registrations are the same person.');
  const text = String(note || '').trim().slice(0, 1000);
  const existingId = c.observations[0]?.value?.patientId;
  const resolution = { value, note: text, by: user.name, byUserId: user.id, at: new Date().toISOString(), kind: 'identity', outcome: value };
  await markResolved(client, c, user, resolution);
  if (value === 'same') {
    const target = await canonicalPatientId(client, existingId);
    if (!target || target === c.record_id) throw new HttpError(409, 'These registrations are already linked.');
    resolution.linkedTo = target;
    await client.query('UPDATE conflicts SET resolution = $1 WHERE id = $2', [JSON.stringify(resolution), c.id]);
    // Linking also compares the examinations recorded under both registrations.
    await writeInTransaction(client, user, { entity: 'patient', recordId: c.record_id, ward: c.ward, op: 'UPDATE', changes: { mergedInto: target } });
  }
  return resolution;
}

/** Two phones changed the same clinical field: the doctor keeps one value or enters a new one. */
async function resolveField(client, c, rec, user, { value, note }) {
  const problems = validateChanges(c.entity, { [c.field]: value });
  if (problems.length) throw new HttpError(400, problems.join('; '));
  if (value === undefined || value === null || value === '') throw new HttpError(400, 'Choose a value or enter a corrected one.');
  const dot = { d: 'server', c: (await client.query("SELECT nextval('server_dot_seq')::int AS c")).rows[0].c };
  const hlc = serverClock.now();
  const at = new Date().toISOString();
  const data = { ...rec.data, [c.field]: value };
  const fieldMeta = {
    ...rec.field_meta,
    [c.field]: { dot, hlc, userId: user.id, userName: user.name, deviceId: 'server', at, resolution: true },
  };
  const kept = c.observations.some((o) => JSON.stringify(o.value) === JSON.stringify(value));
  const resolution = { value, note: String(note || '').trim().slice(0, 1000), by: user.name, byUserId: user.id, at, outcome: kept ? 'accepted' : 'corrected' };
  await markResolved(client, c, user, resolution);
  await client.query(
    `UPDATE records SET data = $1, field_meta = $2, vv = $3, version = version + 1, updated_by = $4, updated_at = now()
      WHERE ward = $5 AND id = $6`,
    [JSON.stringify(data), JSON.stringify(fieldMeta), JSON.stringify(vvAddDot(rec.vv, dot)), user.id, c.ward, c.record_id],
  );
  await client.query('INSERT INTO outbox (topic, key, payload) VALUES ($1, $2, $3)', [
    ENTITIES[c.entity].topic, c.ward,
    JSON.stringify({ eventId: crypto.randomUUID(), entity: c.entity, recordId: c.record_id, ward: c.ward, op: 'RESOLVE', status: 'applied',
      changes: { [c.field]: value }, conflictId: c.id, userId: user.id, hlc, occurredAt: at, receivedAt: at }),
  ]);
  return resolution;
}

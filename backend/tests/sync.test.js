// Integration tests for the sync engine. Start the API first (npm run dev),
// then run: npm test   (uses API_URL, default http://localhost:4000)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HybridLogicalClock } from '../../shared/hlc.js';
import { DEMO_WARDS } from '../../shared/areas.js';

const WARD_1 = DEMO_WARDS[0]; // Ward 1, Indrawati Rural Municipality (Sita and Gita's ward)

const API = process.env.API_URL || 'http://localhost:4000';

async function call(path, { token, device, body, method } = {}) {
  const res = await fetch(`${API}/api${path}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(device ? { 'X-Device-Id': device } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, ...json };
}

async function login(username, password) {
  const r = await call('/auth/login', { body: { username, password } });
  assert.ok(r.token, `login ${username} failed: ${r.error}`);
  return r.token;
}

// A tiny simulated phone: its own device id, counter and clock.
function device(name, token) {
  const id = `${name}-${crypto.randomUUID().slice(0, 8)}`;
  const clock = new HybridLogicalClock(id);
  let counter = 0;
  return {
    id,
    event(entity, record, op, changes, extra = {}) {
      counter += 1;
      return {
        eventId: crypto.randomUUID(), recordId: record.id, entity, ward: record.ward, op, changes,
        seenVV: record.vv || {}, dot: { d: id, c: counter }, hlc: clock.now(), schemaVersion: 2,
        createdAt: new Date().toISOString(), ...extra,
      };
    },
    push: (events) => call('/sync/push', { token, device: id, body: { events } }),
    // Follow hasMore so the test works however much data the database holds.
    async pull(since = 0) {
      const out = { records: [], conflicts: [] };
      for (let cursor = since; ;) {
        const r = await call('/sync/pull', { token, device: id, body: { since: cursor, limit: 1000 } });
        out.records.push(...r.records);
        out.conflicts.push(...r.conflicts);
        cursor = r.lastSeq;
        if (!r.hasMore) return out;
      }
    },
  };
}

const state = {};

test('workers can sign in', async () => {
  state.sita = await login('sita', 'fchv123');
  state.gita = await login('gita', 'fchv123');
  // A health worker in another ward (ward 2), created for this test.
  const email = `ward2-${Date.now()}@gmail.com`;
  const reg = await call('/auth/register', { body: { fullName: 'Ward Two Worker', email, password: 'Ward2#Test2026', tab: 'worker', ward: DEMO_WARDS[1] } });
  assert.ok(reg.token, `sign-up failed: ${reg.error}`);
  state.maya = reg.token;
  state.sup = await login('supervisor', 'super123');
  const bad = await call('/auth/login', { body: { username: 'sita', password: 'wrong' } });
  assert.equal(bad.status, 401);
});

test('pull only returns records from the worker\'s own ward (sharding)', async () => {
  const d = device('sita-phone', state.sita);
  const r = await d.pull();
  assert.ok(r.records.length > 0);
  assert.ok(r.records.every((x) => x.ward === WARD_1));
  state.preg = r.records.find((x) => x.entity === 'pregnancy' && !x.deleted);
  state.patient = r.records.find((x) => x.entity === 'patient' && !x.deleted);
  assert.ok(state.preg && state.patient);
});

test('concurrent offline edits of a clinical field are both kept as a conflict', async () => {
  const a = device('sita-phone', state.sita);
  const b = device('gita-phone', state.gita);
  // Both phones start from the same version of the record, then go offline.
  const ea = a.event('pregnancy', state.preg, 'UPDATE', { bpSystolic: 120, bpDiastolic: 80 });
  const eb = b.event('pregnancy', state.preg, 'UPDATE', { bpSystolic: 140, bpDiastolic: 90 });
  const ra = await a.push([ea]);
  assert.equal(ra.results[0].status, 'applied');
  const rb = await b.push([eb]);
  assert.equal(rb.results[0].status, 'conflict');
  assert.deepEqual(rb.results[0].conflicts.map((c) => c.field).sort(), ['bpDiastolic', 'bpSystolic']);
  state.conflictId = rb.results[0].conflicts[0].conflictId;

  const pulled = await b.pull();
  const rec = pulled.records.find((x) => x.id === state.preg.id);
  assert.equal(rec.data.bpSystolic, 120, 'first value stays in place, not silently overwritten');
  assert.equal(rec.openConflicts, 2);
  const c = pulled.conflicts.find((x) => x.id === state.conflictId);
  assert.deepEqual(c.observations.map((o) => o.value).sort(), [120, 140]);
});

test('a causal update (device saw the latest version) applies cleanly', async () => {
  const a = device('sita-phone', state.sita);
  const latest = (await a.pull()).records.find((x) => x.id === state.preg.id);
  const r = await a.push([a.event('pregnancy', latest, 'UPDATE', { weightKg: 61 })]);
  assert.equal(r.results[0].status, 'applied');
});

test('concurrent non-clinical edits converge with last-writer-wins', async () => {
  const a = device('sita-phone', state.sita);
  const b = device('gita-phone', state.gita);
  const ea = a.event('patient', state.patient, 'UPDATE', { phone: '9800000001' });
  await new Promise((r) => setTimeout(r, 5));
  const eb = b.event('patient', state.patient, 'UPDATE', { phone: '9800000002' }); // later HLC
  await a.push([ea]);
  const rb = await b.push([eb]);
  assert.equal(rb.results[0].status, 'applied');
  const rec = (await a.pull()).records.find((x) => x.id === state.patient.id);
  assert.equal(rec.data.phone, '9800000002');
});

test('retrying the same event is idempotent', async () => {
  const a = device('sita-phone', state.sita);
  const e = a.event('visit', { id: crypto.randomUUID(), ward: WARD_1, vv: {} }, 'CREATE', {
    patientId: state.patient.id, type: 'general', date: '2026-11-20', findings: 'Duplicate test',
  });
  const first = await a.push([e]);
  const second = await a.push([e]);
  assert.equal(first.results[0].status, 'applied');
  assert.equal(second.results[0].status, 'duplicate');
  state.visit = { id: e.recordId, ward: WARD_1, vv: {} };
});

test('visits are append-only', async () => {
  const a = device('sita-phone', state.sita);
  const r = await a.push([a.event('visit', state.visit, 'UPDATE', { findings: 'edited' })]);
  assert.equal(r.results[0].status, 'rejected');
});

test('a worker cannot write into another ward', async () => {
  const m = device('maya-phone', state.maya);
  const r = await m.push([m.event('patient', state.patient, 'UPDATE', { notes: 'x' })]);
  assert.equal(r.results[0].status, 'rejected');
});

test('events from the old app version (schema v1) are upcast', async () => {
  const a = device('sita-phone', state.sita);
  const latest = (await a.pull()).records.find((x) => x.id === state.preg.id);
  const r = await a.push([a.event('pregnancy', latest, 'UPDATE', { weight: '63' }, { schemaVersion: 1 })]);
  assert.equal(r.results[0].status, 'applied');
  const rec = (await a.pull()).records.find((x) => x.id === state.preg.id);
  assert.equal(rec.data.weightKg, 63);
});

test('a supervisor resolves the conflict and every device receives it', async () => {
  const r = await call(`/conflicts/${state.conflictId}/resolve`, { token: state.sup, body: { value: 140, note: 'Rechecked at health post' } });
  assert.equal(r.status, 'resolved');
  const again = await call(`/conflicts/${state.conflictId}/resolve`, { token: state.sup, body: { value: 120 } });
  assert.equal(again.status, 409);
  const rec = (await device('gita-phone', state.gita).pull()).records.find((x) => x.id === state.preg.id);
  assert.equal(rec.data.bpSystolic, 140);
  assert.equal(rec.openConflicts, 1); // diastolic still open
});

test('naive mode (baseline) silently loses one of the values', async () => {
  const admin = await login('admin', 'admin123');
  await call('/admin/sync-mode', { token: admin, body: { mode: 'naive' } });
  try {
    await new Promise((r) => setTimeout(r, 3100)); // settings cache
    const a = device('sita-phone', state.sita);
    const b = device('gita-phone', state.gita);
    const latest = (await a.pull()).records.find((x) => x.id === state.preg.id);
    await a.push([a.event('pregnancy', latest, 'UPDATE', { hemoglobin: 9.1 })]);
    const rb = await b.push([b.event('pregnancy', latest, 'UPDATE', { hemoglobin: 11.4 })]);
    assert.equal(rb.results[0].status, 'applied');
    const rec = (await a.pull()).records.find((x) => x.id === state.preg.id);
    assert.equal(rec.data.hemoglobin, 11.4); // 9.1 is gone without a trace
  } finally {
    await call('/admin/sync-mode', { token: admin, body: { mode: 'safe' } });
  }
});

test('a patient sees only her own records and cannot change anything', async () => {
  const token = await login('mother', 'patient123');
  const d = device('mother-phone', token);
  const r = await d.pull();
  const own = r.records.find((x) => x.entity === 'patient');
  assert.ok(own);
  assert.ok(r.records.every((x) => x.id === own.id || x.data.patientId === own.id));
  const push = await d.push([d.event('patient', own, 'UPDATE', { phone: '9811111111' })]);
  assert.equal(push.results[0].status, 'rejected');
  const analytics = await call('/analytics', { token });
  assert.equal(analytics.status, 403);
});

// ---- Same patient examined by two health workers ---------------------------------
// Worker A and worker B each register "Ram Bahadur" (45, A+) on their own phone while
// offline, so the two registrations have different ids. The server must recognise the
// same person, keep both examinations, and ask a doctor about the readings that differ.

const suffix = () => Array.from({ length: 6 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
const todayIso = () => new Date().toISOString().slice(0, 10);
const newRecord = () => ({ id: crypto.randomUUID(), ward: WARD_1, vv: {} });
const alertsFor = async (token) => (await call('/alerts', { token })).alerts;

function register(d, person, readings) {
  const p = newRecord();
  const v = newRecord();
  return {
    patient: p,
    visit: v,
    events: [
      d.event('patient', p, 'CREATE', { village: 'Test tole', ...person }),
      d.event('visit', v, 'CREATE', { patientId: p.id, type: 'general', date: todayIso(), ...readings }),
    ],
  };
}

test('two workers register the same patient: linked automatically and differing readings become one conflict', async () => {
  const a = device('sita-phone', state.sita);
  const b = device('gita-phone', state.gita);
  const person = { name: `Ram Bahadur ${suffix()}`, age: 45, bloodGroup: 'A+', sex: 'male' };
  const ra = register(a, person, { bpSystolic: 120, bpDiastolic: 80, bloodSugar: 110 });
  const rb = register(b, { ...person, name: person.name.toUpperCase() }, { bpSystolic: 140, bpDiastolic: 90, bloodSugar: 135 });

  const pa = await a.push(ra.events);
  assert.deepEqual(pa.results.map((r) => r.status), ['applied', 'applied']);
  const pb = await b.push(rb.events);
  assert.equal(pb.results[0].status, 'applied');
  assert.deepEqual(pb.results[0].matchedPatient, { patientId: ra.patient.id, level: 'same' }, 'second registration is linked, not duplicated');
  assert.equal(pb.results[1].status, 'conflict');
  const conflictRef = pb.results[1].conflicts.find((c) => c.field === 'examination');
  assert.ok(conflictRef, 'readings that differ open an examination conflict');

  const pulled = await b.pull();
  const second = pulled.records.find((r) => r.id === rb.patient.id);
  assert.equal(second.data.mergedInto, ra.patient.id);
  const first = pulled.records.find((r) => r.id === ra.patient.id);
  assert.equal(first.openConflicts, 1);
  const c = pulled.conflicts.find((x) => x.id === conflictRef.conflictId);
  assert.equal(c.status, 'open');
  assert.equal(c.recordId, ra.patient.id, 'the conflict belongs to the one patient both registrations point to');
  assert.equal(c.observations.length, 2);
  const byVisit = Object.fromEntries(c.observations.map((o) => [o.value.visitId, o]));
  assert.deepEqual(byVisit[ra.visit.id].value.readings, { bpSystolic: 120, bpDiastolic: 80, bloodSugar: 110 });
  assert.deepEqual(byVisit[rb.visit.id].value.readings, { bpSystolic: 140, bpDiastolic: 90, bloodSugar: 135 });
  assert.ok(byVisit[rb.visit.id].userName && byVisit[rb.visit.id].deviceId === b.id && byVisit[rb.visit.id].at, 'source worker, device and time are kept');
  assert.ok(byVisit[ra.visit.id].userName && byVisit[ra.visit.id].deviceId === a.id && byVisit[ra.visit.id].at);
  // Both original examinations are still there, unchanged.
  assert.equal(pulled.records.find((r) => r.id === ra.visit.id).data.bpSystolic, 120);
  assert.equal(pulled.records.find((r) => r.id === rb.visit.id).data.bpSystolic, 140);
  state.ram = { a, b, ra, rb, conflictId: c.id };
});

test('the doctor gets exactly one alert for the conflict, even when phones sync again', async () => {
  const { a, b, ra, rb, conflictId } = state.ram;
  await a.push(ra.events);
  const again = await b.push(rb.events);
  assert.deepEqual(again.results.map((r) => r.status), ['duplicate', 'duplicate']);
  const mine = (await alertsFor(state.sup)).filter((x) => x.conflictId === conflictId);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].kind, 'conflict');
  assert.equal(mine[0].pinned, true, 'stays pinned while the conflict is open');
  // "Mark all as read" does not hide an open conflict.
  await call('/alerts/read', { token: state.sup, body: { all: true } });
  assert.equal((await alertsFor(state.sup)).find((x) => x.conflictId === conflictId).read, false);
});

test('identical readings from two workers do not create a conflict', async () => {
  const a = device('sita-phone', state.sita);
  const b = device('gita-phone', state.gita);
  const person = { name: `Hari Prasad ${suffix()}`, age: 60, bloodGroup: 'O+' };
  const readings = { bpSystolic: 130, bpDiastolic: 85, bloodSugar: 100 };
  await a.push(register(a, person, readings).events);
  const pb = await b.push(register(b, person, readings).events);
  assert.equal(pb.results[0].matchedPatient.level, 'same');
  assert.equal(pb.results[1].status, 'applied');
});

test('two examinations syncing at the same moment still produce one conflict', async () => {
  const a = device('sita-phone', state.sita);
  const b = device('gita-phone', state.gita);
  const p = newRecord();
  await a.push([a.event('patient', p, 'CREATE', { name: `Kamala ${suffix()}`, age: 30, bloodGroup: 'B+', village: 'Test tole' })]);
  const va = a.event('visit', newRecord(), 'CREATE', { patientId: p.id, type: 'general', date: todayIso(), bpSystolic: 110 });
  const vb = b.event('visit', newRecord(), 'CREATE', { patientId: p.id, type: 'general', date: todayIso(), bpSystolic: 150 });
  const [x, y] = await Promise.all([a.push([va]), b.push([vb])]);
  assert.ok([x.results[0].status, y.results[0].status].includes('conflict'));
  const open = (await call('/conflicts', { token: state.sup })).conflicts.filter((c) => c.recordId === p.id && c.status === 'open');
  assert.equal(open.length, 1);
  assert.equal(open[0].observations.length, 2);
});

test('an uncertain match is shown to the doctor as a possible duplicate, never merged automatically', async () => {
  const b = device('gita-phone', state.gita);
  const { ra } = state.ram;
  const first = (await b.pull()).records.find((r) => r.id === ra.patient.id);
  // Spelling differs, age is a year off, blood group not known: maybe the same person.
  const p = newRecord();
  const r = await b.push([b.event('patient', p, 'CREATE', { name: `${first.data.name.slice(0, -1)}`, age: 46, village: 'Test tole' })]);
  assert.equal(r.results[0].status, 'conflict');
  assert.equal(r.results[0].matchedPatient.level, 'possible');
  const rec = (await b.pull()).records.find((x) => x.id === p.id);
  assert.ok(!rec.data.mergedInto, 'not linked until a doctor decides');
  const dup = (await alertsFor(state.sup)).find((x) => x.kind === 'duplicate' && x.patientId === p.id);
  assert.ok(dup?.conflictId, 'doctor is told about the possible duplicate');
  state.dup = { patient: p, conflictId: dup.conflictId };
});

test('health workers cannot resolve conflicts or link registrations', async () => {
  const r = await call(`/conflicts/${state.ram.conflictId}/resolve`, { token: state.gita, body: { value: state.ram.ra.visit.id } });
  assert.equal(r.status, 403);
  const b = device('gita-phone', state.gita);
  const rec = (await b.pull()).records.find((x) => x.id === state.dup.patient.id);
  const push = await b.push([b.event('patient', rec, 'UPDATE', { mergedInto: state.ram.ra.patient.id })]);
  assert.equal(push.results[0].status, 'rejected');
  const forged = await b.push([b.event('visit', newRecord(), 'CREATE', { patientId: rec.id, type: 'general', date: todayIso(), verifiesConflictId: state.ram.conflictId })]);
  assert.equal(forged.results[0].status, 'rejected');
});

test('the doctor enters a corrected value: verified record, originals kept, workers notified', async () => {
  const { ra, rb, conflictId } = state.ram;
  const bad = await call(`/conflicts/${conflictId}/resolve`, { token: state.sup, body: { value: 'corrected', readings: { bpSystolic: 999 }, note: 'x' } });
  assert.equal(bad.status, 400);
  const r = await call(`/conflicts/${conflictId}/resolve`, {
    token: state.sup, body: { value: 'corrected', readings: { bpSystolic: 130, bpDiastolic: 85, bloodSugar: 120 }, note: 'Rechecked at the health post' },
  });
  assert.equal(r.status, 'resolved');
  assert.equal(r.resolution.outcome, 'corrected');
  const again = await call(`/conflicts/${conflictId}/resolve`, { token: state.sup, body: { value: ra.visit.id } });
  assert.equal(again.status, 409);

  const pulled = await device('sita-phone', state.sita).pull();
  const c = pulled.conflicts.find((x) => x.id === conflictId);
  assert.equal(c.status, 'resolved');
  assert.equal(c.observations.length, 2, 'both original readings stay in the history');
  assert.equal(c.resolution.by, 'Dr. Anita Sharma');
  assert.ok(c.resolvedAt);
  const verified = pulled.records.find((x) => x.entity === 'visit' && x.data.verifiesConflictId === conflictId);
  assert.ok(verified, 'a doctor-verified examination is added to the record');
  assert.equal(verified.data.patientId, ra.patient.id);
  assert.equal(verified.data.bpSystolic, 130);
  assert.equal(verified.data.bloodSugar, 120);
  assert.equal(pulled.records.find((x) => x.id === rb.visit.id).data.bpSystolic, 140, 'original examination unchanged');
  assert.equal(pulled.records.find((x) => x.id === ra.patient.id).openConflicts, 0);

  for (const token of [state.sita, state.gita]) {
    const note = (await alertsFor(token)).find((x) => x.conflictId === conflictId);
    assert.equal(note?.kind, 'resolved', 'each health worker is told the conflict was resolved');
  }
  const doctorAlert = (await alertsFor(state.sup)).find((x) => x.conflictId === conflictId && x.kind === 'conflict');
  assert.equal(doctorAlert.read, true);
  assert.equal(doctorAlert.pinned, false);
});

test('the doctor confirms a possible duplicate is the same person', async () => {
  const r = await call(`/conflicts/${state.dup.conflictId}/resolve`, { token: state.sup, body: { value: 'same', note: 'Same phone number' } });
  assert.equal(r.status, 'resolved');
  const rec = (await device('gita-phone', state.gita).pull()).records.find((x) => x.id === state.dup.patient.id);
  assert.equal(rec.data.mergedInto, state.ram.ra.patient.id);
  assert.equal(rec.openConflicts, 0);
});

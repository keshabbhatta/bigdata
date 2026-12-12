// End-to-end care workflow: one patient (Kunal), two health workers, a doctor, the
// patient's own account, follow-up reminders and message delivery reports.
// Start the API first (npm run dev), then: npm test (uses API_URL, default http://localhost:4000).
// The reminder and WhatsApp-report steps call the services directly on the same database.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { HybridLogicalClock } from '../../shared/hlc.js';
import { DEMO_WARDS } from '../../shared/areas.js';
import { runReminders, nepalDate } from '../src/services/reminderService.js';
import { applyWhatsAppStatuses } from '../src/services/messageService.js';
import { query, closePools } from '../src/database/pool.js';

const WARD = DEMO_WARDS[0];
const API = process.env.API_URL || 'http://localhost:4000';
after(() => closePools());

async function call(path, { token, device, body, method } = {}) {
  const res = await fetch(`${API}/api${path}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(device ? { 'X-Device-Id': device } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { ...json, body: json, status: res.status };
}
const login = async (u, p) => (await call('/auth/login', { body: { username: u, password: p } })).token;

function device(name, token) {
  const id = `${name}-${crypto.randomUUID().slice(0, 8)}`;
  const clock = new HybridLogicalClock(id);
  let counter = 0;
  return {
    id,
    event(entity, record, op, changes) {
      counter += 1;
      return { eventId: crypto.randomUUID(), recordId: record.id, entity, ward: WARD, op, changes, seenVV: record.vv || {}, dot: { d: id, c: counter }, hlc: clock.now(), schemaVersion: 2, createdAt: new Date().toISOString() };
    },
    push: (events) => call('/sync/push', { token, device: id, body: { events } }),
    pull: (since = 0) => call('/sync/pull', { token, device: id, body: { since, limit: 1000 } }),
    async pullAll() {
      let since = 0; let records = []; let r;
      do { r = await call('/sync/pull', { token, device: id, body: { since, limit: 1000 } }); records = records.concat(r.records); since = r.lastSeq; } while (r.hasMore);
      return { ...r, records };
    },
  };
}
const rec = () => ({ id: crypto.randomUUID(), ward: WARD, vv: {} });
const letters = () => Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
const mobile = () => `984${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
async function patientAccount() {
  const r = await call('/auth/register', { body: { fullName: `Patient ${letters()}`, email: `pt-${Date.now()}-${letters()}@gmail.com`, password: 'Kunal#Test2026', tab: 'patient', ward: WARD } });
  assert.ok(r.token, `patient sign-up failed: ${r.error}`);
  return r.token;
}

const s = {};

test('Tuesday: health worker A registers Kunal and examines him', async () => {
  s.sita = await login('sita', 'fchv123');
  s.gita = await login('gita', 'fchv123');
  s.doc = await login('supervisor', 'super123');
  s.a = device('sita', s.sita);
  s.kunal = rec();
  s.tue = rec();
  s.phone = mobile();
  const r = await s.a.push([
    s.a.event('patient', s.kunal, 'CREATE', { name: `Kunal ${letters()}`, age: 30, sex: 'male', phone: s.phone, village: 'Bhimtar', household: '12', smsConsent: 'yes' }),
    s.a.event('visit', s.tue, 'CREATE', { patientId: s.kunal.id, type: 'registration', date: nepalDate(-1), bpSystolic: 150, bpDiastolic: 100, condition: 'attention', sampleCollected: 'yes', sampleType: 'Blood', sampleId: `S-${letters()}` }),
  ]);
  assert.deepEqual(r.results.map((x) => x.status), ['applied', 'applied']);
});

test('Wednesday: health worker B adds a new examination to the same patient (no new profile, no conflict)', async () => {
  const b = device('gita', s.gita);
  const before = (await b.pullAll()).records.filter((x) => x.entity === 'patient').length;
  s.wed = rec();
  const r = await b.push([b.event('visit', s.wed, 'CREATE', { patientId: s.kunal.id, type: 'general', date: nepalDate(0), bpSystolic: 140, bpDiastolic: 90, condition: 'stable' })]);
  // A different day: two valid examinations, not a conflict.
  assert.equal(r.results[0].status, 'applied');
  const after = (await b.pullAll()).records;
  assert.equal(after.filter((x) => x.entity === 'patient').length, before);
});

test('the doctor sees both examinations under the one patient id', async () => {
  const d = device('doctor', s.doc);
  const all = (await d.pullAll()).records.filter((x) => x.entity === 'visit' && x.data.patientId === s.kunal.id);
  assert.deepEqual(all.map((v) => v.id).sort(), [s.tue.id, s.wed.id].sort());
  assert.ok(all.every((v) => v.createdByName), 'each examination shows which health worker recorded it');
});

test('patient account not created yet: the doctor sees it, and the report stays on the record', async () => {
  const d = device('doctor', s.doc);
  s.report = rec();
  const r = await d.push([d.event('report', s.report, 'CREATE', { patientId: s.kunal.id, visitId: s.tue.id, reportDate: nepalDate(0), summary: 'Blood pressure high', severity: 'attention', medicines: 'Amlodipine 5 mg daily' })]);
  assert.equal(r.results[0].status, 'applied');
  const status = await call(`/patients/${s.kunal.id}/account`, { token: s.doc });
  assert.equal(status.body.status, 'none');
});

test('a wrong code links nothing; the code from the health worker links the account', async () => {
  s.kunalToken = await patientAccount();
  const p = device('kunal', s.kunalToken);
  const empty = await p.pull();
  assert.equal(empty.records.length, 0, 'an unlinked account sees no records');
  s.scopeBefore = empty.scope;

  const wrong = await call('/auth/me/link', { token: s.kunalToken, body: { code: '00000000' } });
  assert.equal(wrong.status, 400);

  const issued = await call(`/patients/${s.kunal.id}/link-code`, { token: s.sita, body: {} });
  assert.equal(issued.status, 201);
  assert.match(issued.code, /^\d{4} \d{4}$/);
  // Codes are handed over in person for now: nothing is reported as sent.
  assert.equal(issued.delivery.status, 'not_sent');
  assert.equal(issued.delivery.reason, 'not_requested');
  assert.equal((await call(`/patients/${s.kunal.id}/account`, { token: s.doc })).body.status, 'code_issued');

  const ok = await call('/auth/me/link', { token: s.kunalToken, body: { code: issued.code } });
  assert.equal(ok.status, 200);
  assert.equal(ok.patientId, s.kunal.id);
  assert.equal((await call(`/patients/${s.kunal.id}/account`, { token: s.doc })).body.status, 'linked');
  s.code = issued.code;
});

test('a report reaches the patient only when a doctor sends it, and only to a linked account', async () => {
  // Before the account was linked, sending is refused.
  const other = rec();
  const d = device('doctor', s.doc);
  const otherReport = rec();
  await d.push([
    d.event('patient', other, 'CREATE', { name: `Asha ${letters()}`, age: 40, village: 'Bhimtar' }),
    d.event('report', otherReport, 'CREATE', { patientId: other.id, reportDate: nepalDate(0), summary: 'Checked' }),
  ]);
  assert.equal((await call(`/reports/${otherReport.id}/send`, { token: s.doc, body: {} })).status, 409);
  // Health workers cannot send reports; phones cannot mark a report as sent.
  assert.equal((await call(`/reports/${s.report.id}/send`, { token: s.sita, body: {} })).status, 403);
  const forged = await d.push([d.event('report', rec(), 'CREATE', { patientId: s.kunal.id, reportDate: nepalDate(0), summary: 'x', sentToPatientAt: new Date().toISOString() })]);
  assert.equal(forged.results[0].status, 'rejected');

  const before = await device('kunal', s.kunalToken).pull();
  assert.ok(!before.records.some((x) => x.entity === 'report'), 'reports not sent are not given to the patient');
  const sent = await call(`/reports/${s.report.id}/send`, { token: s.doc, body: {} });
  assert.equal(sent.status, 200);
  assert.ok(sent.sentToPatientAt);
});

test('after linking, the patient sees the history recorded before the account existed', async () => {
  const p = device('kunal', s.kunalToken);
  const r = await p.pull();
  assert.notEqual(r.scope, s.scopeBefore, 'the scope changes, so the phone downloads again from the start');
  const ids = new Set(r.records.map((x) => x.id));
  for (const id of [s.kunal.id, s.tue.id, s.wed.id, s.report.id]) assert.ok(ids.has(id), `missing ${id}`);
  assert.ok(r.records.every((x) => x.id === s.kunal.id || x.data.patientId === s.kunal.id), 'only their own records');
});

test('account codes are single-use and a record has one account', async () => {
  const other = await patientAccount();
  const reuse = await call('/auth/me/link', { token: other, body: { code: s.code } });
  assert.equal(reuse.status, 400);
  const again = await call(`/patients/${s.kunal.id}/link-code`, { token: s.sita, body: {} });
  assert.equal(again.status, 409);
  // A patient cannot open other records through the API.
  assert.equal((await call(`/patients/${s.kunal.id}`, { token: s.kunalToken })).status, 403);
  assert.equal((await call(`/patients/${s.kunal.id}/account`, { token: s.kunalToken })).status, 403);
});

test('no lockout: after many wrong codes the right code still connects at once; guessing is slowed', async () => {
  const t = await patientAccount();
  for (let i = 0; i < 5; i += 1) assert.equal((await call('/auth/me/link', { token: t, body: { code: '1234567' + i } })).status, 400);
  // A 6th wrong code is still just "wrong" (never "wait 15 minutes"), but answered slowly.
  const started = Date.now();
  assert.equal((await call('/auth/me/link', { token: t, body: { code: '12345678' } })).status, 400);
  assert.ok(Date.now() - started >= 2500, 'wrong codes after 5 tries are answered slowly');
  // The real code from the health worker works straight away.
  const patient = rec();
  const a = device('sita', s.sita);
  assert.equal((await a.push([a.event('patient', patient, 'CREATE', { name: `Mina ${letters()}`, age: 26, sex: 'female', village: 'Bhimtar' })])).results[0].status, 'applied');
  const issued = await call(`/patients/${patient.id}/link-code`, { token: s.sita, body: {} });
  const started2 = Date.now();
  const ok = await call('/auth/me/link', { token: t, body: { code: issued.code } });
  assert.equal(ok.status, 200, ok.error);
  assert.ok(Date.now() - started2 < 2500, 'the right code is never slowed down');
});

test('follow-up reminders: sent once when scheduled and once the day before, never twice', async () => {
  const d = device('doctor', s.doc);
  s.fu = rec();
  const noConsent = rec();
  const fuNo = rec();
  const r = await d.push([
    d.event('followup', s.fu, 'CREATE', { patientId: s.kunal.id, date: nepalDate(1), time: '10:00', reason: 'Recheck blood pressure', status: 'scheduled' }),
    d.event('patient', noConsent, 'CREATE', { name: `Asha ${letters()}`, age: 52, village: 'Bhimtar', phone: mobile() }),
    d.event('followup', fuNo, 'CREATE', { patientId: noConsent.id, date: nepalDate(5), reason: 'Review', status: 'scheduled' }),
  ]);
  assert.deepEqual(r.results.map((x) => x.status), ['applied', 'applied', 'applied']);

  await runReminders();
  const reminders = (await call(`/followups/reminders?ids=${s.fu.id},${fuNo.id}`, { token: s.doc })).reminders;
  const mine = reminders.filter((x) => x.followupId === s.fu.id);
  assert.equal(mine.find((x) => x.kind === 'scheduled').status, 'not_configured', 'saved, honestly not sent: no provider here');
  assert.ok(mine.find((x) => x.kind === 'upcoming'), 'tomorrow: one message covers both');
  assert.equal(reminders.find((x) => x.followupId === fuNo.id).reason, 'no_consent');

  const before = (await query('SELECT count(*)::int AS n FROM notifications WHERE followup_id = $1', [s.fu.id])).rows[0].n;
  await runReminders();
  const afterRun = (await query('SELECT count(*)::int AS n FROM notifications WHERE followup_id = $1', [s.fu.id])).rows[0].n;
  assert.equal(afterRun, before, 'running again sends nothing new');

  // Moved to another date: the patient is told about the new date.
  const latest = (await d.pullAll()).records.find((x) => x.id === s.fu.id);
  await d.push([d.event('followup', latest, 'UPDATE', { date: nepalDate(9) })]);
  await runReminders();
  const moved = (await call(`/followups/reminders?ids=${s.fu.id}`, { token: s.doc })).reminders;
  assert.ok(moved.some((x) => x.kind === 'scheduled' && x.forDate === nepalDate(9)));
});

test('the patient sees the follow-up in their own record', async () => {
  const r = await device('kunal', s.kunalToken).pull();
  assert.ok(r.records.some((x) => x.id === s.fu.id && x.entity === 'followup'));
});

test('a doctor message is saved and never reported as sent without a provider', async () => {
  const r = await call('/notifications', { token: s.doc, body: { patientId: s.kunal.id, message: 'Your medical report has been reviewed.', severity: 'normal', channel: 'whatsapp' } });
  assert.equal(r.status, 201);
  assert.equal(r.channel, 'whatsapp');
  const list = await call(`/notifications?patientId=${s.kunal.id}`, { token: s.doc });
  assert.equal(list.notifications.find((n) => n.id === r.id).status, 'not_configured');
  assert.deepEqual(list.channels, []);
  // Health workers cannot send doctor messages.
  assert.equal((await call('/notifications', { token: s.sita, body: { patientId: s.kunal.id, message: 'hello there' } })).status, 403);
});

test('WhatsApp delivery reports: unsigned reports are refused, out-of-order reports never go backwards', async () => {
  const unsigned = await fetch(`${API}/api/webhooks/whatsapp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(unsigned.status, 401);

  const wamid = `wamid.test-${letters()}`;
  const id = (await query(
    `INSERT INTO notifications (patient_id, ward, phone, message, channel, provider, provider_message_id, status)
     VALUES ($1, $2, $3, 'test', 'whatsapp', 'whatsapp', $4, 'queued') RETURNING id`,
    [s.kunal.id, WARD, s.phone, wamid],
  )).rows[0].id;
  const report = (status) => ({ entry: [{ changes: [{ value: { statuses: [{ id: wamid, status, timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }] });
  await applyWhatsAppStatuses(report('delivered'));
  await applyWhatsAppStatuses(report('sent')); // arrives late
  let row = (await query('SELECT status, delivered_at FROM notifications WHERE id = $1', [id])).rows[0];
  assert.equal(row.status, 'delivered');
  assert.ok(row.delivered_at);
  await applyWhatsAppStatuses(report('read'));
  row = (await query('SELECT status, read_at FROM notifications WHERE id = $1', [id])).rows[0];
  assert.equal(row.status, 'read');
});

test('repeated sync sends nothing and receives nothing new', async () => {
  const d = device('doctor', s.doc);
  const first = await d.pull();
  let since = first.lastSeq;
  for (let more = first.hasMore; more;) { const r = await d.pull(since); since = r.lastSeq; more = r.hasMore; }
  const again = await d.pull(since);
  assert.equal(again.records.length, 0);
  assert.equal(again.lastSeq, since);
});

// Lab reports, end to end: a health worker collects Bishnu's blood sample, the laboratory
// returns a PDF, the doctor uploads it and sends it to Bishnu's own account, and Bishnu
// views and downloads it. Also: what other patients, health workers and signed-out
// visitors can NOT do, and how bad input is refused.
// Start the API first (npm run dev), then: npm test (uses API_URL, default http://localhost:4000).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { HybridLogicalClock } from '../../shared/hlc.js';
import { DEMO_WARDS } from '../../shared/areas.js';
import { query, closePools } from '../src/database/pool.js';

const WARD = DEMO_WARDS[0];
const API = process.env.API_URL || 'http://localhost:4000';
after(() => closePools());

async function call(path, { token, body, method, raw = false } = {}) {
  const res = await fetch(`${API}/api${path}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  const json = await res.json().catch(() => ({}));
  return { ...json, body: json, status: res.status };
}
const login = async (u, p) => (await call('/auth/login', { body: { username: u, password: p } })).token;
const letters = () => Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// A small but real PDF (opens in any PDF reader).
function samplePdf(title) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 14 Tf 20 100 Td (${title}) Tj 0 -24 Td (Hemoglobin 13.2 g/dL) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function device(name, token) {
  const id = `${name}-${crypto.randomUUID().slice(0, 8)}`;
  const clock = new HybridLogicalClock(id);
  let counter = 0;
  return {
    event(entity, recordId, op, changes) {
      counter += 1;
      return { eventId: crypto.randomUUID(), recordId, entity, ward: WARD, op, changes, seenVV: {}, dot: { d: id, c: counter }, hlc: clock.now(), schemaVersion: 2, createdAt: new Date().toISOString() };
    },
    push: (events) => fetch(`${API}/api/sync/push`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Device-Id': id }, body: JSON.stringify({ events }),
    }).then((r) => r.json()),
  };
}

async function patientAccount(name) {
  const r = await call('/auth/register', { body: { fullName: name, email: `lab-${Date.now()}-${letters()}@gmail.com`, password: 'Bishnu#Test2026', tab: 'patient', ward: WARD } });
  assert.ok(r.token, `patient sign-up failed: ${r.error}`);
  return r.token;
}
async function link(patientToken, patientId, by) {
  const issued = await call(`/patients/${patientId}/link-code`, { token: by, body: {} });
  assert.equal(issued.status, 201, issued.error);
  const ok = await call('/auth/me/link', { token: patientToken, body: { code: issued.code } });
  assert.equal(ok.status, 200, ok.error);
}

const s = {};
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const form = (extra = {}) => ({
  title: 'Complete blood count', testType: 'CBC', laboratoryName: 'Dhulikhel Hospital Lab',
  sampleCollectionDate: yesterday, reportDate: today, remarks: 'Hemoglobin normal. Continue current medicines.',
  fileName: 'bishnu-cbc.pdf', fileType: 'application/pdf', dataBase64: s.pdf.toString('base64'), ...extra,
});

test('a health worker registers Bishnu and collects a blood sample', async () => {
  s.sita = await login('sita', 'fchv123');
  s.doc = await login('supervisor', 'super123');
  s.sitaId = (await query("SELECT id FROM users WHERE username = 'sita'")).rows[0].id;
  s.bishnu = crypto.randomUUID();
  s.other = crypto.randomUUID();
  const a = device('sita', s.sita);
  const r = await a.push([
    a.event('patient', s.bishnu, 'CREATE', { name: `Bishnu ${letters()}`, age: 58, sex: 'male', village: 'Dhuseni', household: 'H-47' }),
    a.event('visit', crypto.randomUUID(), 'CREATE', { patientId: s.bishnu, type: 'general', date: yesterday, sampleCollected: 'yes', sampleType: 'Blood', sampleId: `S-${letters()}` }),
    a.event('patient', s.other, 'CREATE', { name: `Laxmi ${letters()}`, age: 41, sex: 'female', village: 'Kalimati' }),
  ]);
  assert.deepEqual(r.results.map((x) => x.status), ['applied', 'applied', 'applied']);
  s.pdf = samplePdf('Bishnu - Complete blood count');
});

test('the doctor sees the health workers of the area to record who collected the sample', async () => {
  const r = await call(`/patients/${s.bishnu}/health-workers`, { token: s.doc });
  assert.equal(r.status, 200);
  assert.ok(r.workers.some((w) => w.id === s.sitaId));
});

test('bad uploads are refused with a clear message, and nothing is saved', async () => {
  const before = (await query('SELECT count(*)::int AS n FROM lab_reports WHERE patient_id = $1', [s.bishnu])).rows[0].n;
  const empty = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: {} });
  assert.equal(empty.status, 400);
  assert.match(empty.error, /title is required/i);
  const noFile = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ dataBase64: '' }) });
  assert.equal(noFile.status, 400);
  // A text file renamed to .pdf: the content decides, not the name.
  const fake = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ dataBase64: Buffer.from('not really a pdf').toString('base64') }) });
  assert.equal(fake.status, 415);
  const docx = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ fileName: 'r.docx', fileType: 'application/msword', dataBase64: Buffer.from('PK\x03\x04 word').toString('base64') }) });
  assert.equal(docx.status, 415);
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024)]);
  const tooBig = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ dataBase64: big.toString('base64') }) });
  assert.equal(tooBig.status, 413);
  const future = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ reportDate: '2999-01-01' }) });
  assert.equal(future.status, 400);
  const order = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ sampleCollectionDate: today, reportDate: yesterday }) });
  assert.equal(order.status, 400);
  const badWorker = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ healthWorkerId: 999999 }) });
  assert.equal(badWorker.status, 400);
  const noPatient = await call(`/patients/${crypto.randomUUID()}/lab-reports`, { token: s.doc, body: form() });
  assert.equal(noPatient.status, 404);
  const after = (await query('SELECT count(*)::int AS n FROM lab_reports WHERE patient_id = $1', [s.bishnu])).rows[0].n;
  assert.equal(after, before);
});

test('only doctors upload: health workers and patients are refused', async () => {
  const w = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.sita, body: form() });
  assert.equal(w.status, 403);
  const anon = await call(`/patients/${s.bishnu}/lab-reports`, { body: form() });
  assert.equal(anon.status, 401);
});

test('scenario 1: the doctor uploads Bishnu\'s blood test PDF', async () => {
  const r = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ healthWorkerId: s.sitaId }) });
  assert.equal(r.status, 201, r.error);
  s.report = r.report;
  assert.equal(s.report.status, 'uploaded');
  assert.equal(s.report.title, 'Complete blood count');
  assert.equal(s.report.reportDate, today);
  assert.equal(s.report.sampleCollectionDate, yesterday);
  assert.equal(s.report.fileType, 'application/pdf');
  assert.equal(s.report.fileSize, s.pdf.length);
  assert.equal(s.report.healthWorkerId, s.sitaId);
  assert.equal(s.report.storageKey, undefined, 'the storage key is never sent to the app');
  const row = (await query('SELECT * FROM lab_reports WHERE id = $1', [s.report.id])).rows[0];
  assert.equal(row.patient_id, s.bishnu);
  assert.equal(row.doctor_id, (await query("SELECT id FROM users WHERE username = 'supervisor'")).rows[0].id);
  assert.equal(row.file_sha256, sha(s.pdf));
  assert.equal(row.sent_at, null);
});

test('the doctor can open the uploaded file; it is the exact file that was uploaded', async () => {
  const f = await call(`/lab-reports/${s.report.id}/file`, { token: s.doc, raw: true });
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('content-type'), 'application/pdf');
  assert.equal(sha(f.bytes), sha(s.pdf));
  assert.match(f.headers.get('cache-control'), /no-store/);
});

test('sending fails while Bishnu has no account; the report is kept and can be sent later', async () => {
  const r = await call(`/lab-reports/${s.report.id}/send`, { token: s.doc, body: {} });
  assert.equal(r.status, 409);
  assert.match(r.error, /not created an account/);
  const row = (await query('SELECT status FROM lab_reports WHERE id = $1', [s.report.id])).rows[0];
  assert.equal(row.status, 'uploaded');
});

test('an uploaded report that was not sent is invisible to the patient', async () => {
  s.bishnuToken = await patientAccount('Bishnu Shrestha');
  await link(s.bishnuToken, s.bishnu, s.sita);
  const list = await call('/me/lab-reports', { token: s.bishnuToken });
  assert.equal(list.status, 200);
  assert.equal(list.reports.length, 0);
  assert.equal((await call(`/me/lab-reports/${s.report.id}`, { token: s.bishnuToken })).status, 404);
  assert.equal((await call(`/me/lab-reports/${s.report.id}/file`, { token: s.bishnuToken, raw: true })).status, 404);
});

test('send to patient: pressing twice at once sends once and tells the patient once', async () => {
  const [a, b] = await Promise.all([
    call(`/lab-reports/${s.report.id}/send`, { token: s.doc, body: {} }),
    call(`/lab-reports/${s.report.id}/send`, { token: s.doc, body: {} }),
  ]);
  assert.equal(a.status, 200, a.error);
  assert.equal(b.status, 200, b.error);
  assert.equal([a, b].filter((x) => x.already).length, 1, 'exactly one of the two requests sent it');
  assert.equal(a.report.status, 'sent');
  const again = await call(`/lab-reports/${s.report.id}/send`, { token: s.doc, body: {} });
  assert.equal(again.status, 200);
  assert.equal(again.already, true);
  const row = (await query('SELECT status, sent_at, sent_by FROM lab_reports WHERE id = $1', [s.report.id])).rows[0];
  assert.equal(row.status, 'sent');
  assert.ok(row.sent_at && row.sent_by);
  const alerts = (await query("SELECT count(*)::int AS n FROM doctor_alerts WHERE kind = 'lab_report' AND data->>'reportId' = $1", [s.report.id])).rows[0].n;
  assert.equal(alerts, 1);
});

test('scenario 2: Bishnu is told, sees the report, opens and downloads the same PDF', async () => {
  const bell = await call('/alerts', { token: s.bishnuToken });
  assert.equal(bell.status, 200);
  const alert = bell.alerts.find((x) => x.kind === 'lab_report' && x.data.reportId === s.report.id);
  assert.ok(alert && !alert.read, 'a new lab report alert is waiting');

  const list = await call('/me/lab-reports', { token: s.bishnuToken });
  assert.equal(list.reports.length, 1);
  const r = list.reports[0];
  assert.equal(r.id, s.report.id);
  assert.equal(r.title, 'Complete blood count');
  assert.equal(r.testType, 'CBC');
  assert.equal(r.laboratoryName, 'Dhulikhel Hospital Lab');
  assert.equal(r.doctorName, 'Dr. Anita Sharma');
  assert.equal(r.status, 'sent');
  assert.equal(list.unread, 1);

  const opened = await call(`/me/lab-reports/${s.report.id}`, { token: s.bishnuToken });
  assert.equal(opened.status, 200);
  assert.equal(opened.report.status, 'viewed');
  assert.ok(opened.report.viewedAt);
  assert.ok((await call('/alerts', { token: s.bishnuToken })).alerts.find((x) => x.data.reportId === s.report.id).read, 'opening the report clears its alert');

  const preview = await call(`/me/lab-reports/${s.report.id}/file`, { token: s.bishnuToken, raw: true });
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('content-disposition'), /^inline/);
  assert.equal(sha(preview.bytes), sha(s.pdf));

  const dl = await call(`/me/lab-reports/${s.report.id}/file?download=1`, { token: s.bishnuToken, raw: true });
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-type'), 'application/pdf');
  assert.match(dl.headers.get('content-disposition'), /^attachment; filename="bishnu-cbc\.pdf"/);
  assert.equal(sha(dl.bytes), sha(s.pdf), 'the downloaded file is byte for byte the uploaded PDF');
  assert.ok(dl.bytes.subarray(0, 5).toString() === '%PDF-' && dl.bytes.includes(Buffer.from('%%EOF')));

  // Opening it again later never moves the status back.
  await call(`/me/lab-reports/${s.report.id}`, { token: s.bishnuToken });
  const row = (await query('SELECT status, viewed_at, downloaded_at FROM lab_reports WHERE id = $1', [s.report.id])).rows[0];
  assert.equal(row.status, 'downloaded');
  assert.ok(row.viewed_at && row.downloaded_at);
});

test('the doctor sees the delivery status and can filter the history', async () => {
  const mine = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc });
  assert.equal(mine.status, 200);
  assert.equal(mine.reports.find((x) => x.id === s.report.id).status, 'downloaded');
  const byStatus = await call(`/lab-reports?status=downloaded&patientId=${s.bishnu}`, { token: s.doc });
  assert.deepEqual(byStatus.reports.map((x) => x.id), [s.report.id]);
  const none = await call(`/lab-reports?status=uploaded&patientId=${s.bishnu}`, { token: s.doc });
  assert.equal(none.reports.length, 0);
  const byDate = await call(`/lab-reports?from=${today}&to=${today}&patientId=${s.bishnu}`, { token: s.doc });
  assert.equal(byDate.reports.length, 1);
  const before = await call(`/lab-reports?to=${yesterday}&patientId=${s.bishnu}`, { token: s.doc });
  assert.equal(before.reports.length, 0);
  assert.equal((await call('/lab-reports?status=lost', { token: s.doc })).status, 400);
});

test('scenario 3: another patient cannot see or download Bishnu\'s report', async () => {
  s.otherToken = await patientAccount('Laxmi Gurung');
  await link(s.otherToken, s.other, s.sita);
  const list = await call('/me/lab-reports', { token: s.otherToken });
  assert.equal(list.status, 200);
  assert.equal(list.reports.length, 0, 'a patient with no reports gets an empty list, not an error');
  assert.equal((await call(`/me/lab-reports/${s.report.id}`, { token: s.otherToken })).status, 404);
  assert.equal((await call(`/me/lab-reports/${s.report.id}/file?download=1`, { token: s.otherToken, raw: true })).status, 404);
  // Nor through the doctor routes.
  assert.equal((await call(`/lab-reports/${s.report.id}/file`, { token: s.otherToken, raw: true })).status, 403);
  assert.equal((await call(`/patients/${s.bishnu}/lab-reports`, { token: s.otherToken })).status, 403);
  assert.equal((await call(`/lab-reports/${s.report.id}/send`, { token: s.otherToken, body: {} })).status, 403);
  // A health worker cannot download lab reports either.
  assert.equal((await call(`/lab-reports/${s.report.id}/file`, { token: s.sita, raw: true })).status, 403);
  // Ids that do not exist or are not ids.
  assert.equal((await call(`/me/lab-reports/${crypto.randomUUID()}`, { token: s.bishnuToken })).status, 404);
  assert.equal((await call('/me/lab-reports/1%27%20OR%201=1', { token: s.bishnuToken })).status, 404);
  // An unlinked patient account sees nothing.
  const fresh = await patientAccount('New Patient');
  assert.deepEqual((await call('/me/lab-reports', { token: fresh })).reports, []);
});

test('scenario 3: nothing can be opened without signing in', async () => {
  assert.equal((await call(`/me/lab-reports/${s.report.id}/file?download=1`, { raw: true })).status, 401);
  assert.equal((await call(`/lab-reports/${s.report.id}/file`, { raw: true })).status, 401);
  assert.equal((await call('/me/lab-reports')).status, 401);
  const forged = await call(`/me/lab-reports/${s.report.id}/file`, { token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.invalid', raw: true });
  assert.equal(forged.status, 401);
});

test('a PNG photo of a report is accepted too', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const r = await call(`/patients/${s.bishnu}/lab-reports`, { token: s.doc, body: form({ title: 'Urine test photo', fileName: 'urine.png', fileType: 'image/png', dataBase64: png.toString('base64') }) });
  assert.equal(r.status, 201, r.error);
  assert.equal(r.report.fileType, 'image/png');
  assert.equal(r.report.fileName, 'urine.png');
});

test('documents: a health worker deletes only their own unsent upload; a doctor deletes any, also from the patient\'s account', async () => {
  const up = (token, name) => call('/attachments', { token, body: { recordId: s.bishnu, filename: name, contentType: 'application/pdf', dataBase64: s.pdf.toString('base64') } });
  const own = await up(s.sita, 'duplicate.pdf');
  assert.equal(own.status, 201, own.error);
  const docs = await up(s.doc, 'cbc-photo.pdf');
  assert.equal(docs.status, 201, docs.error);
  // Patients and other patients can never delete.
  assert.equal((await call(`/attachments/${own.id}`, { token: s.bishnuToken, method: 'DELETE' })).status, 404);
  assert.equal((await call(`/attachments/${own.id}`, { method: 'DELETE' })).status, 401);
  // A health worker cannot delete a doctor's upload, but can delete their own duplicate.
  assert.equal((await call(`/attachments/${docs.id}`, { token: s.sita, method: 'DELETE' })).status, 403);
  assert.equal((await call(`/attachments/${own.id}`, { token: s.sita, method: 'DELETE' })).status, 200);
  assert.equal((await query('SELECT count(*)::int AS n FROM attachments WHERE id = $1', [own.id])).rows[0].n, 0);
  // Sent to the patient, then deleted by the doctor: gone from the patient's dashboard too.
  assert.equal((await call(`/attachments/${docs.id}/send`, { token: s.doc, body: {} })).status, 200);
  assert.ok((await call('/me/documents', { token: s.bishnuToken })).attachments.some((a) => a.id === docs.id));
  assert.equal((await call(`/attachments/${docs.id}`, { token: s.doc, method: 'DELETE' })).status, 200);
  assert.ok(!(await call('/me/documents', { token: s.bishnuToken })).attachments.some((a) => a.id === docs.id));
  assert.equal((await call(`/attachments/${docs.id}`, { token: s.bishnuToken, raw: true })).status, 404);
  assert.equal((await call(`/attachments/${docs.id}`, { token: s.doc, method: 'DELETE' })).status, 404, 'deleting twice is a plain 404');
});

test('lab reports: only a doctor deletes; a sent report disappears from the patient\'s account with its alert', async () => {
  assert.equal((await call(`/lab-reports/${s.report.id}`, { token: s.bishnuToken, method: 'DELETE' })).status, 403);
  assert.equal((await call(`/lab-reports/${s.report.id}`, { token: s.sita, method: 'DELETE' })).status, 403);
  const r = await call(`/lab-reports/${s.report.id}`, { token: s.doc, method: 'DELETE' });
  assert.equal(r.status, 200, r.error);
  assert.ok(!(await call('/me/lab-reports', { token: s.bishnuToken })).reports.some((x) => x.id === s.report.id));
  assert.equal((await call(`/me/lab-reports/${s.report.id}/file`, { token: s.bishnuToken, raw: true })).status, 404);
  assert.ok(!(await call('/alerts', { token: s.bishnuToken })).alerts.some((a) => a.data?.reportId === s.report.id));
  assert.equal((await query('SELECT count(*)::int AS n FROM lab_reports WHERE id = $1', [s.report.id])).rows[0].n, 0);
  assert.equal((await query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'lab_report.delete' AND target = $1", [s.report.id])).rows[0].n, 1);
});

test('a document whose file was lost from storage is not sent, and says why', async () => {
  const up = await call('/attachments', { token: s.doc, body: { recordId: s.bishnu, filename: 'lost.pdf', contentType: 'application/pdf', dataBase64: s.pdf.toString('base64') } });
  assert.equal(up.status, 201, up.error);
  const a = (await query('SELECT object_key, storage FROM attachments WHERE id = $1', [up.id])).rows[0];
  // Simulate a server whose disk was wiped (Render's free plan) or a lost object.
  if (a.storage === 'database') await query("DELETE FROM stored_objects WHERE bucket = 'attachments' AND key = $1", [a.object_key]);
  else {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    await fs.rm(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'storage', 'attachments', a.object_key), { force: true });
  }
  const send = await call(`/attachments/${up.id}/send`, { token: s.doc, body: {} });
  assert.equal(send.status, 410);
  assert.match(send.error, /no longer in storage/);
  assert.equal((await call(`/attachments/${up.id}`, { token: s.doc })).status, 410);
  assert.ok(!(await call('/me/documents', { token: s.bishnuToken })).attachments.some((x) => x.id === up.id), 'the patient never gets a broken document');
  assert.equal((await call(`/attachments/${up.id}`, { token: s.doc, method: 'DELETE' })).status, 200, 'and it can still be deleted');
});

test('root cause regression:"Documents from your doctor" loads for a linked patient', async () => {
  const r = await call('/me/documents', { token: s.bishnuToken });
  assert.equal(r.status, 200, r.error);
  assert.ok(Array.isArray(r.attachments));
  const cols = (await query("SELECT column_name FROM information_schema.columns WHERE table_name = 'attachments'")).rows.map((x) => x.column_name);
  assert.ok(cols.includes('sent_to_patient_at') && cols.includes('sent_to_patient_by'), 'migration 012 is applied');
});

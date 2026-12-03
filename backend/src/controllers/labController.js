// Laboratory connection. A lab's system sends results here with its secret key
// (header X-Lab-Key = LAB_API_KEY). Each result is matched to the examination where the
// sample was collected (by sample number), saved as a lab result record (so it syncs to
// phones like any other record), and the patient's doctor gets an alert.
import crypto from 'node:crypto';
import { query } from '../database/pool.js';
import { serverWrite } from '../services/syncService.js';
import { audit } from '../middleware/auth.js';
import { validateChanges } from '../../../shared/schema.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

function keyOk(req) {
  const expected = process.env.LAB_API_KEY || '';
  const given = String(req.get('x-lab-key') || '');
  if (expected.length < 16 || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** The account lab results are saved under (it cannot sign in). */
async function labAccount() {
  const { rows } = await query(
    `INSERT INTO users (username, password_hash, full_name, role, wards, active, approved)
     VALUES ('lab-system', 'no-login', 'Laboratory system', 'supervisor', '{NP}', false, false)
     ON CONFLICT (username) DO UPDATE SET full_name = users.full_name
     RETURNING id, username, full_name AS name, role, wards`,
  );
  return rows[0];
}

export async function receiveResults(req, res) {
  if (!process.env.LAB_API_KEY) throw fail(503, 'The laboratory connection is not set up on this server (LAB_API_KEY).');
  if (!keyOk(req)) throw fail(401, 'Wrong or missing laboratory key.');
  const items = Array.isArray(req.body?.results) ? req.body.results : [req.body];
  if (!items.length || items.length > 200) throw fail(400, 'Send between 1 and 200 results.');
  const lab = await labAccount();
  const out = [];
  for (const item of items) {
    const sampleId = String(item?.sampleId || '').trim();
    if (!sampleId) { out.push({ sampleId, status: 'rejected', reason: 'sampleId is required' }); continue; }
    const visit = (await query(
      `SELECT id, ward, data FROM records WHERE entity = 'visit' AND NOT deleted AND lower(data->>'sampleId') = lower($1)
       ORDER BY updated_at DESC LIMIT 1`, [sampleId],
    )).rows[0];
    if (!visit) { out.push({ sampleId, status: 'not_found', reason: 'No examination has this sample number yet (it may not have synced).' }); continue; }
    const changes = {
      patientId: visit.data.patientId, visitId: visit.id, sampleId,
      testName: String(item.testName || '').trim(), result: String(item.result ?? '').trim(),
      unit: item.unit ? String(item.unit) : undefined, referenceRange: item.referenceRange ? String(item.referenceRange) : undefined,
      flag: ['normal', 'abnormal', 'critical'].includes(item.flag) ? item.flag : undefined,
      labName: item.labName ? String(item.labName) : undefined,
      resultDate: /^\d{4}-\d{2}-\d{2}$/.test(String(item.resultDate || '')) ? item.resultDate : new Date().toISOString().slice(0, 10),
    };
    for (const k of Object.keys(changes)) if (changes[k] === undefined) delete changes[k];
    const problems = validateChanges('labresult', changes, { requireAll: true });
    if (problems.length) { out.push({ sampleId, status: 'rejected', reason: problems.join('; ') }); continue; }
    const r = await serverWrite(lab, { entity: 'labresult', ward: visit.ward, op: 'CREATE', changes });
    out.push({ sampleId, status: r.status === 'applied' ? 'saved' : r.status, recordId: r.recordId, reason: r.reason });
  }
  await audit({ id: lab.id, username: lab.username }, 'lab.results', null, { count: items.length, saved: out.filter((o) => o.status === 'saved').length }, req.ip);
  res.status(out.some((o) => o.status === 'saved') ? 201 : 200).json({ results: out });
}

/** For administrators: is the lab connection set up? (never shows the key) */
export function labStatus(_req, res) {
  res.json({ configured: Boolean(process.env.LAB_API_KEY && process.env.LAB_API_KEY.length >= 16), endpoint: '/api/lab/results' });
}

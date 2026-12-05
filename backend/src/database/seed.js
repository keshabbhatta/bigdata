// A SMALL, realistic demo: one doctor, two FCHVs in the same ward, an administrator and
// five patients with a believable history (no real people; names are common Nepali names).
// Everything is inserted through the real sync pipeline, recorded by the person who would
// really have done it, so timelines, alerts and analytics look like real use.
//
// Readings follow Nepal's national guidelines: ANC contacts around weeks 12, 16, 20-24, 28, 32
// and 36 (8-contact WHO model); anaemia in pregnancy = haemoglobin below 11 g/dL; TD vaccine,
// iron + folic acid, calcium and albendazole as in the Safe Motherhood programme.
// Facility names are real (Department of Health Services list in database/reference).
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import { query, withTransaction } from './pool.js';
import { processEvent, writeInTransaction } from '../services/syncService.js';
import { HybridLogicalClock } from '../../../shared/hlc.js';
import { eddFromLmp } from '../../../shared/schema.js';
import { DEMO_WARDS, NATION } from '../../../shared/areas.js';

// Demo area: ward 1 of Indrawati Rural Municipality, Sindhupalchok, Bagmati Province.
const [W1] = DEMO_WARDS;

export const DEMO_USERS = [
  { username: 'admin', password: 'admin123', fullName: 'System Admin', role: 'admin', wards: [NATION] },
  { username: 'supervisor', password: 'super123', fullName: 'Dr. Anita Sharma', role: 'supervisor', wards: [NATION] },
  { username: 'sita', password: 'fchv123', fullName: 'Sita Tamang', role: 'worker', wards: [W1] },
  { username: 'gita', password: 'fchv123', fullName: 'Gita Gurung', role: 'worker', wards: [W1] },
];

const day = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export async function seedUsers() {
  for (const u of DEMO_USERS) {
    const hash = await bcrypt.hash(u.password, 10);
    await query(
      `INSERT INTO users (username, password_hash, full_name, role, wards) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (username) DO NOTHING`,
      [u.username, hash, u.fullName, u.role, u.wards],
    );
  }
}

// Demo patient account ("mother" / patient123), linked to the pregnant demo patient.
export async function seedPatientUser() {
  const exists = await query("SELECT 1 FROM users WHERE username = 'mother'");
  if (exists.rowCount) return;
  const { rows } = await query(
    `SELECT pt.id, pt.data->>'name' AS name FROM records pr
     JOIN records pt ON pt.id::text = pr.data->>'patientId'
     WHERE pr.entity = 'pregnancy' AND pr.ward = $1 AND pr.data->>'status' = 'active' AND NOT pr.deleted
     ORDER BY pr.created_at LIMIT 1`, [W1],
  );
  if (!rows[0]) return;
  await query(
    `INSERT INTO users (username, password_hash, full_name, role, wards, patient_id, approved)
     VALUES ('mother', $1, $2, 'patient', $4, $3, TRUE) ON CONFLICT (username) DO NOTHING`,
    [await bcrypt.hash('patient123', 10), rows[0].name, rows[0].id, [W1]],
  );
}

export async function seedDemoData({ force = false } = {}) {
  await seedUsers();
  const existing = (await query('SELECT count(*)::int AS n FROM records')).rows[0].n;
  if (existing > 0 && !force) { await seedPatientUser(); return { skipped: true }; }

  const who = async (username) => (await query('SELECT id, username, full_name AS name, role, wards FROM users WHERE username = $1', [username])).rows[0];
  const sita = await who('sita');
  const gita = await who('gita');
  const doctor = await who('supervisor');
  const today = new Date();
  let counter = 0;
  let clockNow = Date.now();
  const clock = new HybridLogicalClock('seed-device', { now: () => clockNow });
  let count = 0;

  const emit = async (user, entity, changes, at) => {
    clockNow = at.getTime();
    counter += 1;
    const recordId = crypto.randomUUID();
    const r = await processEvent({
      eventId: crypto.randomUUID(), recordId, entity, ward: W1, op: 'CREATE', changes,
      seenVV: {}, dot: { d: `seed-${user.username}`, c: counter }, hlc: clock.now(), schemaVersion: 2, createdAt: at.toISOString(),
    }, user, `seed-${user.username}`);
    if (r.status === 'rejected') throw new Error(`Seed event rejected: ${r.reason}`);
    count += 1;
    return recordId;
  };

  // ---- Patient 1: Sabina Tamang, 24, second pregnancy, now 26 weeks, mild anaemia ----
  const lmp = addDays(today, -26 * 7);
  const wk = (w, extra = 0) => addDays(lmp, w * 7 + extra);
  const sabina = await emit(sita, 'patient', {
    name: 'Sabina Tamang', age: 24, sex: 'female', phone: '', village: 'Simle', household: 'H-12',
    bloodGroup: 'B+', allergies: '', chronicConditions: '', smsConsent: 'no',
    notes: 'Second pregnancy. First child (3 years) born at Melamchi Primary health centre.',
    assignedDoctorId: String(doctor.id), assignedDoctorName: doctor.name,
  }, wk(10));
  await emit(sita, 'visit', {
    patientId: sabina, type: 'registration', date: day(wk(10)), bpSystolic: 108, bpDiastolic: 70, heartRate: 82,
    temperatureC: 36.7, weightKg: 48, hemoglobin: 10.8, condition: 'stable',
    symptoms: 'Nausea in the mornings', findings: 'Pregnancy registered. Iron and folic acid started.',
    followUpDate: day(wk(16)),
  }, wk(10));
  const preg = await emit(sita, 'pregnancy', {
    patientId: sabina, lmp: day(lmp), edd: eddFromLmp(day(lmp)), gravida: 2, parity: 1, riskLevel: 'moderate',
    bpSystolic: 112, bpDiastolic: 72, hemoglobin: 10.2, weightKg: 52, dangerSigns: '', status: 'active',
    nextVisitDate: day(wk(28)),
  }, wk(10, 1));
  await emit(sita, 'visit', {
    patientId: sabina, pregnancyId: preg, type: 'ANC', date: day(wk(16)), bpSystolic: 110, bpDiastolic: 70,
    weightKg: 49, condition: 'stable', findings: 'TD vaccine (1st dose) given. Taking iron daily.', followUpDate: day(wk(20)),
  }, wk(16));
  await emit(sita, 'visit', {
    patientId: sabina, pregnancyId: preg, type: 'ANC', date: day(wk(20)), bpSystolic: 112, bpDiastolic: 74,
    weightKg: 50, condition: 'stable', findings: 'TD vaccine (2nd dose) and albendazole given. Calcium started.',
    followUpDate: day(wk(24)),
  }, wk(20));
  const anc24 = await emit(sita, 'visit', {
    patientId: sabina, pregnancyId: preg, type: 'ANC', date: day(wk(24)), bpSystolic: 112, bpDiastolic: 72,
    heartRate: 88, weightKg: 52, condition: 'attention', symptoms: 'Tired, short of breath on the hill path',
    findings: 'Looks pale. Blood sent to check haemoglobin.',
    sampleCollected: 'yes', sampleType: 'Blood', sampleId: 'MH-2411', sampleSentTo: 'Melamchi Primary health centre laboratory',
    followUpDate: day(wk(28)),
  }, wk(24));
  await emit(doctor, 'labresult', {
    patientId: sabina, visitId: anc24, sampleId: 'MH-2411', testName: 'Haemoglobin', result: '10.2', unit: 'g/dL',
    referenceRange: '11.0-14.0', flag: 'abnormal', labName: 'Melamchi Primary health centre laboratory', resultDate: day(wk(24, 2)),
  }, wk(24, 2));
  const sabinaReport = await emit(doctor, 'report', {
    patientId: sabina, visitId: anc24, reportDate: day(wk(24, 3)), labResults: 'Haemoglobin 10.2 g/dL (normal 11.0-14.0)',
    summary: 'Mild anaemia in the second trimester. Blood pressure and weight gain are normal.',
    diagnosis: 'Mild anaemia in pregnancy', medicines: 'Iron 60 mg + folic acid 400 mcg, one tablet daily. Calcium 500 mg twice daily.',
    instructions: 'Take iron with lemon water, not with tea. Eat green leafy vegetables, beans and eggs. Come at once if there is bleeding, severe headache or swelling of the face.',
    followUpDate: day(wk(28)), severity: 'attention',
  }, wk(24, 3));

  // ---- Patient 2: Bishnu Prasad Shrestha, 58, high blood pressure, ran out of tablets ----
  const reg = addDays(today, -21);
  const bishnu = await emit(gita, 'patient', {
    name: 'Bishnu Prasad Shrestha', age: 58, sex: 'male', phone: '', village: 'Dhuseni', household: 'H-47',
    bloodGroup: 'O+', allergies: '', chronicConditions: 'High blood pressure (since 2021)', smsConsent: 'no',
    notes: 'Farmer. Smokes about 5 bidis a day.',
    assignedDoctorId: String(doctor.id), assignedDoctorName: doctor.name,
  }, reg);
  const first = await emit(gita, 'visit', {
    patientId: bishnu, type: 'registration', date: day(reg), bpSystolic: 152, bpDiastolic: 96, heartRate: 84,
    temperatureC: 36.6, spo2: 97, weightKg: 64, condition: 'attention',
    symptoms: 'Headache in the mornings for two weeks; ran out of blood pressure tablets a month ago',
    findings: 'BP high on two readings, 5 minutes apart. Referred to the doctor.', referredTo: 'Choutara Hospital', followUpDate: day(addDays(reg, 14)),
  }, reg);
  await emit(doctor, 'report', {
    patientId: bishnu, visitId: first, reportDate: day(addDays(reg, 1)),
    summary: 'Known high blood pressure, not controlled after stopping treatment.',
    diagnosis: 'Hypertension, stage 2 (uncontrolled)', medicines: 'Amlodipine 5 mg once daily in the morning.',
    instructions: 'Do not stop the tablets when you feel well. Less salt, stop smoking. FCHV to recheck BP in 2 weeks.',
    followUpDate: day(addDays(reg, 14)), severity: 'attention',
  }, addDays(reg, 1));
  await emit(gita, 'visit', {
    patientId: bishnu, type: 'general', date: day(addDays(reg, 14)), bpSystolic: 136, bpDiastolic: 86, heartRate: 78,
    condition: 'stable', findings: 'Taking amlodipine daily. Headache gone. BP better.', followUpDate: day(addDays(reg, 44)),
  }, addDays(reg, 14));

  // ---- Patient 3: Laxmi Gurung, 41, type 2 diabetes found at a screening ----
  const l0 = addDays(today, -35);
  const laxmi = await emit(sita, 'patient', {
    name: 'Laxmi Gurung', age: 41, sex: 'female', phone: '', village: 'Kalimati', household: 'H-23',
    bloodGroup: 'A+', allergies: '', chronicConditions: '', smsConsent: 'no',
    notes: 'Mother had diabetes. Came to the screening camp at the ward office.',
    assignedDoctorId: String(doctor.id), assignedDoctorName: doctor.name,
  }, l0);
  const lv = await emit(sita, 'visit', {
    patientId: laxmi, type: 'registration', date: day(l0), bpSystolic: 128, bpDiastolic: 82, heartRate: 80, weightKg: 71,
    bloodSugar: 212, condition: 'attention', symptoms: 'Thirsty, passing urine often at night',
    findings: 'Random blood sugar high on the glucometer. Fasting sample sent.',
    sampleCollected: 'yes', sampleType: 'Blood (fasting)', sampleId: 'MH-2502', sampleSentTo: 'Melamchi Primary health centre laboratory',
  }, l0);
  await emit(doctor, 'labresult', {
    patientId: laxmi, visitId: lv, sampleId: 'MH-2502', testName: 'Fasting blood sugar', result: '148', unit: 'mg/dL',
    referenceRange: '70-100', flag: 'abnormal', labName: 'Melamchi Primary health centre laboratory', resultDate: day(addDays(l0, 2)),
  }, addDays(l0, 2));
  await emit(doctor, 'report', {
    patientId: laxmi, visitId: lv, reportDate: day(addDays(l0, 3)), labResults: 'Fasting blood sugar 148 mg/dL (normal 70-100)',
    summary: 'Blood sugar high on two tests.', diagnosis: 'Type 2 diabetes, newly found',
    medicines: 'Metformin 500 mg once daily after the evening meal.',
    instructions: 'Less rice and sweets, walk 30 minutes a day. FCHV to check blood sugar again in 4 weeks.',
    followUpDate: day(addDays(l0, 31)), severity: 'attention',
  }, addDays(l0, 3));
  await emit(sita, 'followup', {
    patientId: laxmi, date: day(addDays(today, 2)), time: '10:00', reason: 'Recheck blood sugar after 4 weeks of metformin',
    instructions: 'Come without eating breakfast.', assignedDoctorId: String(doctor.id), assignedDoctorName: doctor.name, status: 'scheduled',
  }, addDays(today, -1));

  // ---- Patient 4: Aarav Tamang, 9 months, routine vaccination ----
  const a0 = addDays(today, -9);
  const aarav = await emit(gita, 'patient', {
    name: 'Aarav Tamang', age: 0, sex: 'male', phone: '', village: 'Bhimtar', household: 'H-31',
    bloodGroup: '', allergies: '', chronicConditions: '', smsConsent: 'no',
    notes: 'Born at home. Mother: Sunita Tamang.',
  }, a0);
  await emit(gita, 'visit', {
    patientId: aarav, type: 'immunization', date: day(a0), temperatureC: 36.8, weightKg: 8.1, condition: 'stable',
    findings: 'Measles-rubella (1st dose) given at 9 months. Weight on the normal curve.',
  }, a0);

  // ---- Patient 5: Hari Bahadur Thapa, 67, cough and breathlessness, referred ----
  const h0 = addDays(today, -4);
  const hari = await emit(gita, 'patient', {
    name: 'Hari Bahadur Thapa', age: 67, sex: 'male', phone: '', village: 'Thulogaun', household: 'H-08',
    bloodGroup: '', allergies: 'Penicillin', chronicConditions: '', smsConsent: 'no',
    notes: 'Cooks on an open wood fire. Smoked for 40 years, stopped last year.',
    assignedDoctorId: String(doctor.id), assignedDoctorName: doctor.name,
  }, h0);
  await emit(gita, 'visit', {
    patientId: hari, type: 'referral', date: day(h0), bpSystolic: 134, bpDiastolic: 84, heartRate: 102, temperatureC: 37.4, spo2: 91,
    condition: 'urgent', symptoms: 'Cough with sputum for 3 weeks, breathless on walking',
    findings: 'Oxygen low. Referred for a chest X-ray and sputum test.', referredTo: 'Choutara Hospital',
  }, h0);

  console.log(`[seed] inserted ${count} demo records`);
  await seedPatientUser();
  // The demo patient ("mother") has an account, so the doctor's report has been sent to her.
  if ((await query("SELECT 1 FROM users WHERE username = 'mother' AND patient_id = $1", [sabina])).rowCount) {
    await withTransaction((client) => writeInTransaction(client, doctor, {
      entity: 'report', recordId: sabinaReport, ward: W1, op: 'UPDATE', changes: { sentToPatientAt: addDays(lmp, 24 * 7 + 3).toISOString(), sentToPatientBy: doctor.name },
    }));
  }
  return { inserted: count };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { migrate } = await import('./migrate.js');
  await migrate();
  const r = await seedDemoData({ force: process.argv.includes('--force') });
  console.log(r);
  process.exit(0);
}

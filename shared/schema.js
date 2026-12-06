// Shared data model for Sewika.
// Used by BOTH the React app and the Node backend so the two sides always agree
// on what a record looks like (DDIA Ch.3 — data models; Ch.5 — encoding & evolution).
//
// Records are stored as JSON documents (document model). Each entity lists its
// fields, and which of those fields are *clinical*. Clinical fields are never
// silently overwritten when two workers edit them concurrently — both values are
// kept and the record is flagged for review.

import { DEMO_WARDS, areaLabel } from './areas.js';

export const SCHEMA_VERSION = 2;

// Wards are real wards of Nepal (7 provinces, 77 districts, 753 local levels,
// 6,743 wards). See shared/areas.js. WARDS lists only the demo wards.
export const WARDS = DEMO_WARDS.map((id) => ({ id, name: areaLabel(id, { short: true }) }));

export const ENTITIES = {
  patient: {
    label: 'Patient',
    appendOnly: false,
    topic: 'patient-events',
    fields: {
      name: { type: 'string', required: true, label: 'Full name' },
      age: { type: 'number', min: 0, max: 120, label: 'Age (years)' },
      dob: { type: 'date', label: 'Date of birth' },
      sex: { type: 'enum', values: ['female', 'male', 'other'], label: 'Sex' },
      phone: { type: 'string', label: 'Phone' },
      village: { type: 'string', required: true, label: 'Village / tole' },
      household: { type: 'string', label: 'Household no.' },
      bloodGroup: { type: 'enum', values: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], label: 'Blood group' },
      allergies: { type: 'string', label: 'Allergies' },
      chronicConditions: { type: 'string', label: 'Chronic conditions' },
      notes: { type: 'string', label: 'Notes' },
      // The doctor this patient is referred to (a user id and name, so it shows offline too).
      assignedDoctorId: { type: 'string', label: 'Assigned doctor' },
      assignedDoctorName: { type: 'string', label: 'Assigned doctor name' },
      // Agreed to receive health messages by SMS on the phone number above.
      smsConsent: { type: 'enum', values: ['', 'yes', 'no'], label: 'Agrees to SMS / WhatsApp messages' },
      emergencyContact: { type: 'string', label: 'Emergency contact' },
      // Set when a doctor confirms this registration is the same person as another patient.
      // The record and its history are kept; the app shows both under the other patient.
      mergedInto: { type: 'string', label: 'Same person as' },
    },
    clinical: ['bloodGroup', 'allergies', 'chronicConditions'],
  },

  pregnancy: {
    label: 'Pregnancy',
    appendOnly: false,
    topic: 'maternal-health-events',
    fields: {
      patientId: { type: 'string', required: true, label: 'Patient' },
      lmp: { type: 'date', label: 'Last menstrual period' },
      edd: { type: 'date', label: 'Expected delivery date' },
      gravida: { type: 'number', min: 1, max: 20, label: 'Gravida' },
      parity: { type: 'number', min: 0, max: 20, label: 'Parity' },
      riskLevel: { type: 'enum', values: ['low', 'moderate', 'high'], label: 'Risk level' },
      bpSystolic: { type: 'number', min: 50, max: 260, label: 'BP systolic' },
      bpDiastolic: { type: 'number', min: 30, max: 160, label: 'BP diastolic' },
      hemoglobin: { type: 'number', min: 2, max: 20, label: 'Hemoglobin (g/dL)' },
      weightKg: { type: 'number', min: 20, max: 200, label: 'Weight (kg)' },
      dangerSigns: { type: 'string', label: 'Danger signs' },
      status: { type: 'enum', values: ['active', 'delivered', 'closed'], label: 'Status' },
      nextVisitDate: { type: 'date', label: 'Next ANC visit' },
      deliveryDate: { type: 'date', label: 'Delivery date' },
      outcome: { type: 'string', label: 'Outcome' },
    },
    clinical: ['lmp', 'edd', 'riskLevel', 'bpSystolic', 'bpDiastolic', 'hemoglobin', 'weightKg', 'dangerSigns'],
  },

  // Visits are append-only (an immutable event log of what happened).
  // A wrong visit is never edited; a new visit that corrects it is recorded instead.
  visit: {
    label: 'Visit',
    appendOnly: true,
    topic: 'clinic-visit-events',
    fields: {
      patientId: { type: 'string', required: true, label: 'Patient' },
      pregnancyId: { type: 'string', label: 'Pregnancy' },
      type: { type: 'enum', values: ['registration', 'ANC', 'PNC', 'general', 'immunization', 'referral'], label: 'Visit type' },
      date: { type: 'date', required: true, label: 'Visit date' },
      bpSystolic: { type: 'number', min: 50, max: 260, label: 'BP systolic' },
      bpDiastolic: { type: 'number', min: 30, max: 160, label: 'BP diastolic' },
      weightKg: { type: 'number', min: 1, max: 200, label: 'Weight (kg)' },
      temperatureC: { type: 'number', min: 30, max: 45, label: 'Temperature (°C)' },
      heartRate: { type: 'number', min: 20, max: 250, label: 'Heart rate (per minute)' },
      spo2: { type: 'number', min: 50, max: 100, label: 'Oxygen saturation (%)' },
      symptoms: { type: 'string', label: 'Symptoms' },
      // The health worker's first impression; the doctor makes the medical assessment.
      condition: { type: 'enum', values: ['', 'stable', 'attention', 'urgent', 'critical'], label: 'Patient condition' },
      sampleCollected: { type: 'enum', values: ['', 'yes', 'no'], label: 'Sample collected' },
      sampleType: { type: 'string', label: 'Sample type' },
      sampleId: { type: 'string', label: 'Sample number' },
      sampleSentTo: { type: 'string', label: 'Sample sent to' },
      hemoglobin: { type: 'number', min: 2, max: 20, label: 'Hemoglobin (g/dL)' },
      bloodSugar: { type: 'number', min: 20, max: 600, label: 'Blood sugar (mg/dL)' },
      findings: { type: 'string', label: 'Findings' },
      referredTo: { type: 'string', label: 'Referred to' },
      followUpDate: { type: 'date', label: 'Follow-up date' },
      correctsVisitId: { type: 'string', label: 'Corrects visit' },
      // Written only by the server when a doctor resolves a conflict: this examination
      // holds the readings the doctor confirmed (the patient's verified record).
      verifiesConflictId: { type: 'string', label: 'Verified by doctor' },
      sentToPatientAt: { type: 'string', label: 'Sent to the patient' },
      sentToPatientBy: { type: 'string', label: 'Sent by' },
    },
    clinical: [],
  },

  // Doctor's report: lab results, assessment, medicines and advice. Append-only like
  // visits: a changed report is a new report, so nothing a doctor wrote is ever lost.
  report: {
    label: 'Report',
    appendOnly: true,
    topic: 'clinic-visit-events',
    staffOnly: true,
    fields: {
      patientId: { type: 'string', required: true, label: 'Patient' },
      visitId: { type: 'string', label: 'Examination' },
      reportDate: { type: 'date', required: true, label: 'Report date' },
      labResults: { type: 'string', label: 'Laboratory results' },
      summary: { type: 'string', label: 'Report summary' },
      diagnosis: { type: 'string', label: 'Diagnosis / assessment' },
      medicines: { type: 'string', label: 'Medicines' },
      instructions: { type: 'string', label: 'Treatment instructions' },
      followUpDate: { type: 'date', label: 'Follow-up date' },
      severity: { type: 'enum', values: ['', 'normal', 'attention', 'urgent', 'critical'], label: 'Doctor assessment' },
      // Set only by the server when a doctor shares this record with the patient's account.
      sentToPatientAt: { type: 'string', label: 'Sent to the patient' },
      sentToPatientBy: { type: 'string', label: 'Sent by' },
    },
    clinical: [],
  },

  // A follow-up visit a doctor or health worker schedules. The server reminds the patient
  // (WhatsApp or SMS, with consent) when it is saved and again the day before.
  followup: {
    label: 'Follow-up',
    appendOnly: false,
    topic: 'clinic-visit-events',
    fields: {
      patientId: { type: 'string', required: true, label: 'Patient' },
      date: { type: 'date', required: true, label: 'Follow-up date' },
      time: { type: 'string', pattern: /^([01]\d|2[0-3]):[0-5]\d$/, label: 'Time' },
      reason: { type: 'string', required: true, label: 'Reason for the follow-up' },
      instructions: { type: 'string', label: 'Instructions for the patient' },
      assignedDoctorId: { type: 'string', label: 'Doctor' },
      assignedDoctorName: { type: 'string', label: 'Doctor name' },
      status: { type: 'enum', values: ['scheduled', 'done', 'missed', 'cancelled'], label: 'Status' },
    },
    clinical: [],
  },

  // A laboratory result, sent by the lab's system and matched to the examination by the
  // sample number. Append-only; a corrected result is a new result.
  labresult: {
    label: 'Lab result',
    appendOnly: true,
    topic: 'clinic-visit-events',
    staffOnly: true,
    fields: {
      patientId: { type: 'string', required: true, label: 'Patient' },
      visitId: { type: 'string', label: 'Examination' },
      sampleId: { type: 'string', required: true, label: 'Sample number' },
      testName: { type: 'string', required: true, label: 'Test' },
      result: { type: 'string', required: true, label: 'Result' },
      unit: { type: 'string', label: 'Unit' },
      referenceRange: { type: 'string', label: 'Normal range' },
      flag: { type: 'enum', values: ['', 'normal', 'abnormal', 'critical'], label: 'Result flag' },
      labName: { type: 'string', label: 'Laboratory' },
      resultDate: { type: 'date', required: true, label: 'Result date' },
      sentToPatientAt: { type: 'string', label: 'Sent to the patient' },
      sentToPatientBy: { type: 'string', label: 'Sent by' },
    },
    clinical: [],
  },
};

/** The patient condition scale, most serious last (used for sorting and colours). */
export const CONDITIONS = ['stable', 'attention', 'urgent', 'critical'];

/**
 * How likely two patient registrations are the same person (0-100).
 * Uses phone, name (allowing small spelling differences), age, household and village.
 * Name alone is never enough: a name match without another matching detail stays low.
 */
export function patientMatchScore(a = {}, b = {}, { ignoreSex = false } = {}) {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\u0900-\u097f ]/g, '').replace(/\s+/g, ' ').trim();
  const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
  let score = 0;
  const pa = digits(a.phone); const pb = digits(b.phone);
  if (pa.length >= 7 && pa === pb) score += 45;
  const na = norm(a.name); const nb = norm(b.name);
  if (na && nb) {
    if (na === nb) score += 30;
    else if (editDistance(na, nb) <= Math.max(1, Math.floor(Math.min(na.length, nb.length) / 6))) score += 22;
    else if (na.split(' ')[0] === nb.split(' ')[0]) score += 10;
  }
  if (Number.isFinite(a.age) && Number.isFinite(b.age) && a.age !== null && b.age !== null) {
    const d = Math.abs(a.age - b.age);
    if (d === 0) score += 12; else if (d <= 2) score += 7; else if (d > 5) score -= 15;
  }
  if (norm(a.household) && norm(a.household) === norm(b.household)) score += 15;
  if (norm(a.village) && norm(a.village) === norm(b.village)) score += 5;
  // While a form is being filled the sex may still be the default, so it is only used when asked.
  if (!ignoreSex && a.sex && b.sex && a.sex !== b.sex) score -= 30;
  return Math.max(0, Math.min(100, score));
}

/** Levenshtein distance, for small spelling differences in names. */
export function editDistance(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** A likely match (show "possible same person") and a strong match (suggest linking). */
export const MATCH_POSSIBLE = 45;
export const MATCH_STRONG = 70;

// ---- Patient identity (used by the server during sync) -----------------------
// Two health workers can register the same person on two phones while offline, so the
// two registrations get different ids. The server compares the identifying details:
// full name, age or date of birth, and blood group. They are matching attributes, not
// a key: the record id stays the identity, and a match only links the two records.
//
//   same      name, age (or date of birth) and blood group all agree     -> linked automatically
//   possible  close but not certain (spelling, age off by 1-2 years,
//             blood group missing on one side or different)              -> a doctor decides
//   none      different people

export function normalizeName(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9ऀ-ॿ ]/g, '').replace(/\s+/g, ' ').trim();
}

/** Age in whole years: from the date of birth when known, otherwise the age entered. */
export function ageInYears(p = {}, today = new Date()) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(p.dob || ''))) {
    const [y, m, d] = p.dob.split('-').map(Number);
    let age = today.getUTCFullYear() - y;
    if (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d)) age -= 1;
    return age >= 0 ? age : null;
  }
  return typeof p.age === 'number' && Number.isFinite(p.age) ? p.age : null;
}

/**
 * @returns {{ level: 'same'|'possible'|'none', name?: string, age?: string, bloodGroup?: string, sex?: string }}
 */
export function patientIdentity(a = {}, b = {}, today = new Date()) {
  const na = normalizeName(a.name);
  const nb = normalizeName(b.name);
  if (!na || !nb) return { level: 'none' };
  const name = na === nb ? 'same' : editDistance(na, nb) <= Math.max(1, Math.floor(Math.min(na.length, nb.length) / 6)) ? 'similar' : 'different';
  if (name === 'different') return { level: 'none' };

  let age;
  const ya = ageInYears(a, today);
  const yb = ageInYears(b, today);
  if (a.dob && b.dob) age = a.dob === b.dob ? 'same' : Math.abs(ya - yb) <= 1 ? 'close' : 'different';
  else if (ya === null || yb === null) age = 'unknown';
  else age = ya === yb ? 'same' : Math.abs(ya - yb) <= 2 ? 'close' : 'different';
  if (age === 'different') return { level: 'none' };

  const bloodGroup = a.bloodGroup && b.bloodGroup ? (a.bloodGroup === b.bloodGroup ? 'same' : 'different') : 'unknown';
  const sex = a.sex && b.sex ? (a.sex === b.sex ? 'same' : 'different') : 'unknown';
  // Phone and house number support a match. A shared family phone alone never does
  // (the name must match too), and a different phone stops an automatic link.
  const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
  const pa = digits(a.phone); const pb = digits(b.phone);
  const phone = pa.length >= 7 && pb.length >= 7 ? (pa === pb ? 'same' : 'different') : 'unknown';
  const norm = (s) => normalizeName(s);
  const household = norm(a.household) && norm(b.household) && norm(a.village) === norm(b.village)
    ? (norm(a.household) === norm(b.household) ? 'same' : 'different') : 'unknown';
  const details = { name, age, bloodGroup, sex, phone, household };
  const noContradiction = sex !== 'different' && bloodGroup !== 'different' && phone !== 'different';
  if (name === 'same' && age === 'same' && bloodGroup === 'same' && noContradiction) return { level: 'same', ...details };
  if (name === 'same' && age !== 'close' && phone === 'same' && noContradiction && (age === 'same' || household === 'same')) return { level: 'same', ...details };
  // A different blood group only stays a question when everything else is identical
  // (most likely a mistake when typing); otherwise these are two different people.
  if (bloodGroup === 'different' && !(name === 'same' && age === 'same')) return { level: 'none', ...details };
  return { level: 'possible', ...details };
}

// ---- Comparing two examinations of the same patient --------------------------
// Readings that matter clinically, and how far apart two workers' readings must be
// before a doctor has to decide. Smaller differences are normal measurement variation
// and are treated as the same reading (no conflict).
export const EXAM_LIMITS = {
  bpSystolic: 10, bpDiastolic: 10, bloodSugar: 10, heartRate: 15, temperatureC: 0.5, spo2: 3, weightKg: 2, hemoglobin: 1,
};
export const EXAM_READINGS = [...Object.keys(EXAM_LIMITS), 'condition'];

/** The readings of one examination (only the fields that were filled in). */
export function examReadings(d = {}) {
  return Object.fromEntries(EXAM_READINGS.filter((f) => d[f] !== undefined && d[f] !== null && d[f] !== '').map((f) => [f, d[f]]));
}

/** Fields where two examinations disagree enough to need a doctor. */
export function differingReadings(a = {}, b = {}) {
  const diff = [];
  for (const [f, limit] of Object.entries(EXAM_LIMITS)) {
    if (typeof a[f] === 'number' && typeof b[f] === 'number' && Math.abs(a[f] - b[f]) >= limit - 1e-9) diff.push(f);
  }
  if (a.condition && b.condition && a.condition !== b.condition) diff.push('condition');
  return diff;
}

export const OPS = ['CREATE', 'UPDATE', 'DELETE'];

export function isClinical(entity, field) {
  return Boolean(ENTITIES[entity]?.clinical.includes(field));
}

// Validate a set of field changes. Returns a list of human readable problems.
export function validateChanges(entity, changes, { requireAll = false } = {}) {
  const def = ENTITIES[entity];
  if (!def) return [`Unknown entity "${entity}"`];
  const problems = [];
  for (const [field, value] of Object.entries(changes || {})) {
    const spec = def.fields[field];
    if (!spec) { problems.push(`Unknown field "${field}"`); continue; }
    if (value === null || value === '' || value === undefined) continue;
    if (spec.type === 'number') {
      if (typeof value !== 'number' || Number.isNaN(value)) problems.push(`${spec.label} must be a number`);
      else if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max))
        problems.push(`${spec.label} must be between ${spec.min} and ${spec.max}`);
    } else if (spec.type === 'enum') {
      if (!spec.values.includes(value)) problems.push(`${spec.label} must be one of: ${spec.values.filter(Boolean).join(', ')}`);
    } else if (spec.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) problems.push(`${spec.label} must be a date (YYYY-MM-DD)`);
    } else if (typeof value !== 'string') {
      problems.push(`${spec.label} must be text`);
    } else if (spec.pattern && !spec.pattern.test(value)) {
      problems.push(`${spec.label} is not in the right format`);
    } else if (value.length > 2000) {
      problems.push(`${spec.label} is too long`);
    }
  }
  if (requireAll) {
    for (const [field, spec] of Object.entries(def.fields)) {
      if (spec.required && (changes?.[field] === undefined || changes[field] === '')) problems.push(`${spec.label} is required`);
    }
  }
  return problems;
}

// ---- Schema evolution (DDIA Ch.5) -------------------------------------------
// Phones in the field cannot all be updated at once, so the server must accept
// events written by older app versions. "Upcasters" translate old events into
// the current shape. Version 1 of the app stored blood pressure as one string
// ("120/80") and weight as "weight"; version 2 splits them.
export function upcastEvent(event) {
  let e = { ...event, changes: { ...(event.changes || {}) } };
  const v = e.schemaVersion || 1;
  if (v < 2) {
    const c = e.changes;
    if (typeof c.bp === 'string' && c.bp.includes('/')) {
      const [s, d] = c.bp.split('/').map((x) => Number(x.trim()));
      if (!Number.isNaN(s)) c.bpSystolic = s;
      if (!Number.isNaN(d)) c.bpDiastolic = d;
    }
    delete c.bp;
    if (c.weight !== undefined) { c.weightKg = Number(c.weight); delete c.weight; }
    e.schemaVersion = 2;
    e.upcastedFrom = v;
  }
  return e;
}

// Gestational age in weeks from LMP (used by the maternal health screens).
export function gestationalWeeks(lmp, today = new Date()) {
  if (!lmp) return null;
  const days = Math.floor((today - new Date(lmp + 'T00:00:00')) / 86400000);
  if (days < 0) return null;
  return Math.floor(days / 7);
}

export function eddFromLmp(lmp) {
  if (!lmp) return '';
  const d = new Date(lmp + 'T00:00:00');
  d.setDate(d.getDate() + 280);
  return d.toISOString().slice(0, 10);
}

// WHO: anaemia in pregnancy is haemoglobin below 11 g/dL (mild 10-10.9, moderate 7-9.9, severe < 7).
export const ANAEMIA_HB = 11;

// Simple rule-based danger flags (shown as "needs attention" in the app).
export function riskFlags(p = {}) {
  const flags = [];
  if (p.bpSystolic >= 140 || p.bpDiastolic >= 90) flags.push('High blood pressure');
  if (p.hemoglobin && p.hemoglobin < ANAEMIA_HB) flags.push('Low hemoglobin');
  if (p.dangerSigns && p.dangerSigns.trim()) flags.push('Danger signs reported');
  if (p.riskLevel === 'high') flags.push('Marked high risk');
  return flags;
}

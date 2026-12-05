// A form generated from the shared schema. The same field rules are checked
// here (instantly, offline) and again on the server.
import { useState } from 'react';
import { ENTITIES, isClinical, eddFromLmp, validateChanges, ageInYears } from '../../../shared/schema.js';
import { saveRecord, ValidationError } from '../offline/repository.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Drawer, Field, Input, Select, Textarea, cx } from './ui.jsx';
import { wardFullName } from '../utils/format.js';
import { useFacilities, facilityName } from './NepalReference.jsx';

const FACILITY_FIELDS = new Set(['sampleSentTo', 'referredTo']);
import { AreaPicker } from './AreaPicker.jsx';
import { t, tMsg } from '../i18n/index.jsx';
import { isValidWard, inScope, upgradeWard } from '../../../shared/areas.js';
import { ConditionPicker } from './Condition.jsx';
import { DoctorSelect } from './DoctorSelect.jsx';

const LONG_TEXT = new Set(['notes', 'findings', 'dangerSigns', 'outcome', 'symptoms', 'labResults', 'summary', 'diagnosis', 'medicines', 'instructions', 'reason']);
// Fields that use the whole row.
const WIDE = new Set(['name', 'condition', 'assignedDoctorId', 'severity']);
// Fields shown only when they apply.
const SHOW_IF = {
  sampleType: (v) => v.sampleCollected === 'yes', sampleId: (v) => v.sampleCollected === 'yes', sampleSentTo: (v) => v.sampleCollected === 'yes',
};
const ENUM_LABELS = {
  female: 'Female', male: 'Male', other: 'Other', low: 'Low', moderate: 'Moderate', high: 'High',
  active: 'Active', delivered: 'Delivered', closed: 'Closed', general: 'General', immunization: 'Immunization',
  referral: 'Referral', ANC: 'ANC (antenatal)', PNC: 'PNC (postnatal)', '': 'Not known',
  registration: 'Registration', yes: 'Yes', no: 'No',
  scheduled: 'Scheduled', done: 'Done', missed: 'Missed', cancelled: 'Cancelled',
};

function toForm(entity, fields, data) {
  const out = {};
  for (const f of fields) out[f] = data?.[f] ?? '';
  return out;
}

function fromForm(entity, values) {
  const spec = ENTITIES[entity].fields;
  const out = {};
  for (const [k, v] of Object.entries(values)) {
    if (spec[k]?.type === 'number') out[k] = v === '' || v === null ? null : Number(v);
    else out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out;
}

/**
 * @param {object} p
 * @param {'patient'|'pregnancy'|'visit'} p.entity
 * @param {string[]} p.fields        which fields to show, in order
 * @param {object} [p.record]        existing record to edit
 * @param {object} [p.fixed]         values set by the caller (e.g. patientId)
 * @param {string[]} [p.wards]       wards the user can choose from (new records)
 * @param {Function} [p.afterSave]   extra local writes after saving (same offline queue)
 */
export function RecordForm({ entity, title, fields, record, fixed = {}, wards = [], villages = [], afterSave, onClose, saveLabel, extra, extraTop, subform }) {
  const def = ENTITIES[entity];
  const [values, setValues] = useState(() => toForm(entity, fields.includes('assignedDoctorId') ? [...fields, 'assignedDoctorName'] : fields, record?.data || fixed.defaults));
  // `wards` are the user's area scopes. A new record needs one real ward inside them;
  // if the user covers exactly one ward it is chosen automatically.
  const scopes = wards.map(upgradeWard);
  const singleWard = scopes.length === 1 && isValidWard(scopes[0]) ? scopes[0] : '';
  const [ward, setWard] = useState(record?.ward || fixed.ward || singleWard);
  const choosesWard = !record && !fixed.ward && !singleWard;
  const facilities = useFacilities(record?.ward || fixed.ward || ward);
  // Optional second record saved together with this one (e.g. the examination done at registration).
  const [subValues, setSubValues] = useState(() => (subform ? toForm(subform.entity, subform.fields, subform.defaults) : {}));
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const sync = useSync();
  const toast = useToast();

  const set = (k, v) => setValues((cur) => {
    const next = { ...cur, [k]: v };
    if (k === 'lmp' && entity === 'pregnancy' && v && !cur.edd) next.edd = eddFromLmp(v);
    return next;
  });

  const submit = async (e) => {
    e.preventDefault();
    setErrors([]);
    if (!record && (!isValidWard(ward) || (scopes.length && !inScope(ward, scopes)))) {
      setErrors([t('Choose the province, district, municipality and ward.')]);
      return;
    }
    setBusy(true);
    try {
      const { defaults, ward: _w, ...fixedValues } = fixed;
      const changes = { ...fromForm(entity, values), ...fixedValues };
      if (!record) for (const k of Object.keys(changes)) if (changes[k] === null || changes[k] === '') delete changes[k];
      // Check the sub-form before anything is saved, so nothing is saved half-way.
      let subChanges = null;
      if (subform) {
        subChanges = Object.fromEntries(Object.entries(fromForm(subform.entity, subValues)).filter(([, v]) => v !== null && v !== ''));
        const problems = validateChanges(subform.entity, { ...subChanges, ...subform.fixed, patientId: 'x' }, { requireAll: true });
        if (problems.length) throw new ValidationError(problems);
      }
      const saved = await saveRecord({ entity, id: record?.id, ward, op: record ? 'UPDATE' : 'CREATE', changes });
      if (subform && saved?.id) {
        await saveRecord({ entity: subform.entity, ward, op: 'CREATE', changes: { ...subChanges, ...subform.fixed, patientId: saved.id } });
      }
      if (afterSave) await afterSave(saved, changes, ward);
      sync.schedule(800);
      toast(sync.isOffline ? t('Saved on this phone. It will sync when you are back online.') : t('Saved. Syncing now.'), sync.isOffline ? 'pending' : 'ok');
      onClose(saved);
    } catch (err) {
      setErrors((err instanceof ValidationError ? err.problems : [err.message]).map(tMsg));
    } finally {
      setBusy(false);
    }
  };

  // One control per field, built from the shared schema (also used for the sub-form).
  const renderFields = (ent, list, vals, setVals) => {
    const fdef = ENTITIES[ent];
    const setOne = (k, v) => setVals((cur) => {
      const next = { ...cur, [k]: v };
      if (k === 'lmp' && ent === 'pregnancy' && v && !cur.edd) next.edd = eddFromLmp(v);
      // Date of birth known: fill in the age from it (both are used to recognise the same patient).
      if (k === 'dob' && v && (cur.age === '' || cur.age === null || cur.age === undefined)) {
        const age = ageInYears({ dob: v });
        if (age !== null) next.age = String(age);
      }
      return next;
    });
    return list.filter((f) => !SHOW_IF[f] || SHOW_IF[f](vals)).map((f) => {
      const spec = fdef.fields[f];
      const full = LONG_TEXT.has(f) || WIDE.has(f);
      const common = { value: vals[f] ?? '', onChange: (e) => setOne(f, e.target.value), id: `${ent}-${f}`, name: f };
      let control;
      if (f === 'condition' || f === 'severity') {
        control = <ConditionPicker id={common.id} value={vals[f] || ''} onChange={(v) => setOne(f, v)}
          values={f === 'severity' ? ['normal', 'attention', 'urgent', 'critical'] : undefined} />;
      } else if (f === 'assignedDoctorId') {
        control = <DoctorSelect id={common.id} ward={record?.ward || ward} value={vals.assignedDoctorId} name={vals.assignedDoctorName}
          onChange={(id, name) => setVals((cur) => ({ ...cur, assignedDoctorId: id, assignedDoctorName: name }))} />;
      } else if (spec.type === 'enum') {
        control = (
          <Select {...common}>
            {!spec.values.includes('') && <option value="">{t('Choose…')}</option>}
            {spec.values.map((v) => <option key={v} value={v}>{ENUM_LABELS[v] ? t(ENUM_LABELS[v]) : v}</option>)}
          </Select>
        );
      } else if (LONG_TEXT.has(f)) {
        control = <Textarea {...common} rows={3} />;
      } else if (spec.type === 'number') {
        control = <Input {...common} type="number" inputMode="decimal" step="any" min={spec.min} max={spec.max} />;
      } else if (spec.type === 'date') {
        control = <Input {...common} type="date" />;
      } else if (f === 'time') {
        control = <Input {...common} type="time" />;
      } else {
        control = <Input {...common} type={f === 'phone' || f === 'emergencyContact' ? 'tel' : 'text'} list={f === 'village' ? 'villages' : FACILITY_FIELDS.has(f) ? 'facilities' : undefined} autoComplete="off" />;
      }
      return (
        <Field key={`${ent}-${f}`} label={`${t(spec.label)}${spec.required ? ' *' : ''}`} clinical={isClinical(ent, f)} className={cx(full && 'sm:col-span-2')}>
          {control}
        </Field>
      );
    });
  };

  const formId = `form-${entity}`;
  return (
    <Drawer
      title={title}
      onClose={() => onClose(null)}
      footer={(
        <>
          <Button variant="ghost" type="button" onClick={() => onClose(null)}>{t('Cancel')}</Button>
          <Button type="submit" form={formId} disabled={busy}>{busy ? t('Saving…') : saveLabel || (record ? t('Save changes') : t({ patient: 'Save patient', pregnancy: 'Save pregnancy', visit: 'Save visit', report: 'Save report', followup: 'Save follow-up' }[entity]))}</Button>
        </>
      )}
    >
      <form id={formId} onSubmit={submit} className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2" noValidate>
        {errors.length > 0 && (
          <div className="rounded-md bg-lali-wash px-3.5 py-2.5 text-sm text-lali-deep sm:col-span-2" role="alert">
            {errors.map((x) => <div key={x}>{x}</div>)}
          </div>
        )}
        {choosesWard && (
          <div className="sm:col-span-2">
            <AreaPicker value={ward} onChange={setWard} level="ward" within={scopes.length ? scopes : null} />
          </div>
        )}
        {!record && !choosesWard && ward && (
          <p className="text-sm text-ink-soft sm:col-span-2">{t('Ward')}: <b className="text-ink">{wardFullName(ward)}</b></p>
        )}
        {extraTop && <div className="sm:col-span-2 empty:hidden">{extraTop(values, ward)}</div>}
        {renderFields(entity, fields, values, setValues)}
        {subform && (
          <fieldset className="mt-1 grid grid-cols-1 gap-x-4 gap-y-3.5 rounded-xl border border-line p-4 sm:col-span-2 sm:grid-cols-2">
            <legend className="px-1.5 text-[15px] font-semibold text-ink">{subform.title}</legend>
            {subform.hint && <p className="-mt-1 text-[13px] text-ink-soft sm:col-span-2">{subform.hint}</p>}
            {renderFields(subform.entity, subform.fields, subValues, setSubValues)}
          </fieldset>
        )}
        <datalist id="villages">{villages.map((v) => <option key={v} value={v} />)}</datalist>
        {/* Real health facilities of the patient's district (Department of Health Services list). */}
        <datalist id="facilities">{facilities.map((f) => <option key={`${f.type}-${f.vdc}`} value={facilityName(f)} />)}</datalist>
        {extra && <div className="sm:col-span-2">{typeof extra === 'function' ? extra(values, ward) : extra}</div>}
      </form>
    </Drawer>
  );
}

// Name, age or date of birth, and blood group come first: the server uses them to
// recognise a person another health worker already registered.
export const PATIENT_FIELDS = ['name', 'age', 'dob', 'sex', 'bloodGroup', 'phone', 'village', 'household', 'emergencyContact', 'assignedDoctorId', 'allergies', 'chronicConditions', 'notes'];
export const PREGNANCY_FIELDS = ['lmp', 'edd', 'gravida', 'parity', 'riskLevel', 'bpSystolic', 'bpDiastolic', 'hemoglobin', 'weightKg', 'dangerSigns', 'nextVisitDate', 'status'];
export const VISIT_FIELDS = ['type', 'date', 'condition', 'bpSystolic', 'bpDiastolic', 'heartRate', 'temperatureC', 'spo2', 'weightKg', 'hemoglobin', 'bloodSugar',
  'symptoms', 'findings', 'sampleCollected', 'sampleType', 'sampleId', 'sampleSentTo', 'referredTo', 'followUpDate'];
// The examination recorded together with a new registration (same fields, no visit type).
export const EXAM_FIELDS = ['condition', 'bpSystolic', 'bpDiastolic', 'heartRate', 'temperatureC', 'spo2', 'weightKg', 'bloodSugar', 'symptoms',
  'sampleCollected', 'sampleType', 'sampleId', 'sampleSentTo'];
// A follow-up visit: the date and reason are needed; the patient is reminded (with consent).
export const FOLLOWUP_FIELDS = ['date', 'time', 'reason', 'instructions', 'assignedDoctorId'];
export const REPORT_FIELDS = ['reportDate', 'severity', 'labResults', 'summary', 'diagnosis', 'medicines', 'instructions', 'followUpDate'];

// One conflict for a doctor to resolve. Every original reading is shown with who
// recorded it, when and on which phone; nothing is overwritten until a doctor decides.
//
//   examination  two health workers examined the same patient and the readings differ
//   identity     a new registration may be the same person as an existing patient
//   <field>      two phones changed the same clinical value (e.g. blood group) offline
//
// On wide screens the readings are compared in a table; on phones each reading is a card.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { GitMerge, Stethoscope, Users2, CheckCircle2, PencilLine, ShieldCheck } from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth, isStaff } from '../context/AuthContext.jsx';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ENTITIES, ageInYears, differingReadings } from '../../../shared/schema.js';
import { Badge, Button, Field, Input, cx } from './ui.jsx';
import { FIELD_LABELS, UNITS, formatDate, formatDateTime } from '../utils/format.js';
import { hlcToDate } from '../../../shared/hlc.js';
import { t, tMsg } from '../i18n/index.jsx';
import { ConditionBadge, ConditionPicker } from './Condition.jsx';

const LETTERS = 'ABCDEFGH';
const letter = (i) => LETTERS[i] || String(i + 1);

// Rows of the comparison: [key, label, fields it covers, how to show it].
const ROWS = [
  ['bp', () => t('Blood pressure'), ['bpSystolic', 'bpDiastolic'], (r) => r.bpSystolic != null && `${r.bpSystolic}/${r.bpDiastolic ?? '–'} mmHg`],
  ['bloodSugar', () => t('Blood sugar'), ['bloodSugar'], (r) => r.bloodSugar != null && `${r.bloodSugar} mg/dL`],
  ['heartRate', () => t('Pulse'), ['heartRate'], (r) => r.heartRate != null && `${r.heartRate} /min`],
  ['temperatureC', () => t('Temperature'), ['temperatureC'], (r) => r.temperatureC != null && `${r.temperatureC} °C`],
  ['spo2', () => t('Oxygen saturation'), ['spo2'], (r) => r.spo2 != null && `${r.spo2}%`],
  ['weightKg', () => t('Weight'), ['weightKg'], (r) => r.weightKg != null && `${r.weightKg} kg`],
  ['hemoglobin', () => t('Hemoglobin'), ['hemoglobin'], (r) => r.hemoglobin != null && `${r.hemoglobin} g/dL`],
  ['condition', () => t('Patient condition'), ['condition'], (r) => r.condition && <ConditionBadge value={r.condition} />],
];
// The readings a doctor can correct, in form order.
const NUMBER_FIELDS = ['bpSystolic', 'bpDiastolic', 'bloodSugar', 'heartRate', 'temperatureC', 'spo2', 'weightKg', 'hemoglobin'];

/** What kind of conflict this is, in words. */
export function conflictTypeLabel(type) {
  if (type === 'examination') return t('Examination readings differ');
  if (type === 'identity') return t('Possible duplicate patient');
  return t('Conflicting value');
}
export const conflictType = (c) => (c.field === 'examination' || c.field === 'identity' ? c.field : 'field');

function whenOf(o) {
  return o.at || (o.hlc ? hlcToDate(o.hlc).toISOString() : null);
}
function deviceOf(o) {
  if (!o.deviceId) return null;
  return o.deviceId === 'server' ? t('on the server') : t('on phone {id}', { id: o.deviceId.replace('dev-', '').slice(0, 12) });
}

/** Rows (of ROWS) that differ between this reading and at least one other. */
function differingRows(obs, i) {
  const mine = obs[i].value?.readings || {};
  const out = new Set();
  obs.forEach((o, j) => {
    if (j === i) return;
    for (const f of differingReadings(mine, o.value?.readings || {})) out.add(ROWS.find(([, , fields]) => fields.includes(f))?.[0]);
  });
  return out;
}

function useResolve(conflict) {
  const sync = useSync();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (value, note, readings, okText) => {
    setBusy(true);
    try {
      await api.resolveConflict(conflict.id, value, note, readings);
      toast(okText);
      sync.syncNow();
    } catch (e) {
      toast(e.offline ? t('Connect to the internet to resolve conflicts.') : tMsg(e.message), 'bad');
    } finally { setBusy(false); }
  };
  return { busy, run };
}

/** Name, age and blood group of the patient the conflict is about. */
function PatientStrip({ patient }) {
  if (!patient) return null;
  const d = patient.data || {};
  const age = ageInYears(d);
  const bits = [
    age !== null && t('{n} yrs', { n: age }),
    d.dob && t('born {date}', { date: formatDate(d.dob) }),
    d.bloodGroup && t('Blood group {group}', { group: d.bloodGroup }),
    d.village,
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-line-soft px-4 py-2.5 sm:px-5">
      <Link to={`/patients/${patient.data?.mergedInto || patient.id}`} className="font-semibold text-ink hover:underline">{d.name || t('Unknown patient')}</Link>
      <span className="text-[13px] text-ink-soft">{bits.join(' · ') || t('Age and blood group not recorded')}</span>
    </div>
  );
}

function Shell({ conflict, icon: Icon, children, showPatient, focused }) {
  const open = conflict.status === 'open';
  const type = conflictType(conflict);
  return (
    <article id={`conflict-${conflict.id}`} aria-label={conflictTypeLabel(type)}
      className={cx('scroll-mt-28 overflow-hidden rounded-xl border bg-surface transition-shadow',
        open ? 'border-lali/30' : 'border-line', focused && 'ring-4 ring-marigold/50')}>
      <header className={cx('flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 sm:px-5', open ? 'bg-lali-wash' : 'bg-line-soft/60')}>
        <Icon size={18} className={open ? 'text-lali-deep' : 'text-ink-soft'} />
        <span className={cx('font-semibold', open ? 'text-lali-deep' : 'text-ink')}>{conflictTypeLabel(type)}</span>
        <Badge tone={open ? 'lali' : 'pine'} className="ml-auto">{open ? t('Needs review') : t('Resolved')}</Badge>
      </header>
      {showPatient && <PatientStrip patient={conflict.patient} />}
      {children}
    </article>
  );
}

function WorkerLine({ o, i, verified }) {
  const when = whenOf(o);
  return (
    <div className="min-w-0 text-[13px] leading-snug text-ink-soft">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="grid size-6 flex-none place-items-center rounded-full bg-ink text-[12px] font-bold text-surface">{letter(i)}</span>
        <b className="truncate text-ink">{o.userName || t('Unknown')}</b>
        {verified && <Badge tone="pine"><ShieldCheck size={12} /> {t('Doctor verified')}</Badge>}
      </div>
      {o.value?.date && <div className="mt-1">{t('Examined {date}', { date: formatDate(o.value.date) })}</div>}
      {when && <div>{t('Saved {time}', { time: formatDateTime(when) })}{deviceOf(o) ? `, ${deviceOf(o)}` : ''}</div>}
    </div>
  );
}

/** Two health workers examined the same patient and the readings differ. */
function ExaminationReview({ conflict, showPatient, focused }) {
  const { user } = useAuth();
  const obs = conflict.observations || [];
  const canResolve = isStaff(user) && conflict.status === 'open';
  const [choice, setChoice] = useState(null); // visit id | 'corrected' | 'all'
  const [draft, setDraft] = useState({});
  const [note, setNote] = useState('');
  const { busy, run } = useResolve(conflict);

  const rows = ROWS.filter(([, , , show]) => obs.some((o) => show(o.value?.readings || {})));
  const diffs = useMemo(() => obs.map((_, i) => differingRows(obs, i)), [obs]);
  const chosen = obs.find((o) => o.value?.visitId === choice);
  const fields = NUMBER_FIELDS.filter((f) => obs.some((o) => o.value?.readings?.[f] != null) || (f === 'bpDiastolic' && obs.some((o) => o.value?.readings?.bpSystolic != null)));

  const startCorrect = () => {
    const base = (chosen || obs[0])?.value?.readings || {};
    setDraft(Object.fromEntries([...fields, 'condition'].map((f) => [f, base[f] ?? ''])));
    setChoice('corrected');
  };
  const finalReadings = () => {
    if (choice !== 'corrected') return undefined;
    const out = {};
    for (const [k, v] of Object.entries(draft)) {
      if (v === '' || v === null || v === undefined) continue;
      out[k] = k === 'condition' ? v : Number(v);
    }
    return out;
  };
  const needsNote = choice === 'corrected' || choice === 'all';
  const ready = choice && (!needsNote || note.trim()) && (choice !== 'corrected' || Object.keys(finalReadings()).length);
  const confirm = () => run(choice, note.trim(), finalReadings(), t('Final record saved. Both original readings stay in the history.'));

  const res = conflict.resolution;
  const acceptButton = (o, i) => {
    const picked = choice === o.value?.visitId;
    return (
      <Button variant={picked ? 'primary' : 'ghost'} className="w-full sm:w-auto" aria-pressed={picked}
        onClick={() => setChoice(o.value?.visitId)}>
        {picked ? <><CheckCircle2 size={16} /> {t('Reading {x} selected', { x: letter(i) })}</> : t('Accept reading {x}', { x: letter(i) })}
      </Button>
    );
  };

  return (
    <Shell conflict={conflict} icon={Stethoscope} showPatient={showPatient} focused={focused}>
      <p className="px-4 pt-3 text-[13px] text-ink-soft sm:px-5">
        {t('{n} health workers examined this patient and recorded different readings. Both examinations are kept exactly as recorded.', { n: obs.length })}
      </p>

      {/* Phones: one card per reading. */}
      <ol className="flex flex-col gap-3 px-4 py-3 md:hidden">
        {obs.map((o, i) => {
          const r = o.value?.readings || {};
          const picked = choice === o.value?.visitId;
          return (
            <li key={o.value?.visitId || i} className={cx('rounded-lg border p-3.5', picked ? 'border-pine ring-2 ring-pine-wash' : 'border-line')}>
              <WorkerLine o={o} i={i} verified={o.value?.verified} />
              <dl className="mt-2.5 divide-y divide-line-soft text-sm">
                {rows.map(([key, label, , show]) => (
                  <div key={key} className={cx('flex items-center justify-between gap-3 py-1.5', diffs[i].has(key) && 'font-semibold text-lali-deep')}>
                    <dt className="text-ink-soft">{label()}</dt>
                    <dd className="text-right">{show(r) || '–'}</dd>
                  </div>
                ))}
              </dl>
              {canResolve && <div className="mt-3">{acceptButton(o, i)}</div>}
            </li>
          );
        })}
      </ol>

      {/* Wider screens: the readings side by side. */}
      <div className="hidden px-5 py-3 md:block">
        <table className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr>
              <th className="w-40 border-b border-line py-2 pr-3 text-left text-[13px] font-semibold text-ink-soft">{t('Reading')}</th>
              {obs.map((o, i) => (
                <th key={o.value?.visitId || i} className={cx('border-b border-line px-3 py-2 text-left align-top font-normal', choice === o.value?.visitId && 'bg-pine-wash/50')}>
                  <WorkerLine o={o} i={i} verified={o.value?.verified} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, label, , show]) => (
              <tr key={key}>
                <th scope="row" className="border-b border-line-soft py-2 pr-3 text-left font-medium text-ink-2">{label()}</th>
                {obs.map((o, i) => (
                  <td key={o.value?.visitId || i} className={cx('border-b border-line-soft px-3 py-2', choice === o.value?.visitId && 'bg-pine-wash/50')}>
                    <span className={cx(diffs[i].has(key) && 'rounded-md bg-lali-wash px-1.5 py-0.5 font-semibold text-lali-deep')}>{show(o.value?.readings || {}) || '–'}</span>
                  </td>
                ))}
              </tr>
            ))}
            {canResolve && (
              <tr>
                <td />
                {obs.map((o, i) => <td key={o.value?.visitId || i} className="px-3 pt-3">{acceptButton(o, i)}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {conflict.status === 'resolved' && res && <ExaminationOutcome res={res} obs={obs} />}

      {canResolve && (
        <div className="border-t border-line-soft px-4 py-4 sm:px-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button variant={choice === 'corrected' ? 'primary' : 'ghost'} className="w-full sm:w-auto" aria-pressed={choice === 'corrected'} onClick={startCorrect}>
              <PencilLine size={16} /> {t('Enter a corrected value')}
            </Button>
            <Button variant={choice === 'all' ? 'primary' : 'ghost'} className="w-full sm:w-auto" aria-pressed={choice === 'all'} onClick={() => setChoice('all')}>
              {t('All readings are valid')}
            </Button>
          </div>

          {choice === 'corrected' && (
            <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-line p-3 sm:grid-cols-4">
              {fields.map((f) => (
                <Field key={f} label={`${t(FIELD_LABELS[f] || ENTITIES.visit.fields[f]?.label || f)}${UNITS[f] ? ` (${UNITS[f]})` : ''}`}>
                  <Input type="number" inputMode="decimal" step="any" value={draft[f] ?? ''}
                    min={ENTITIES.visit.fields[f]?.min} max={ENTITIES.visit.fields[f]?.max}
                    onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))} />
                </Field>
              ))}
              <div className="col-span-2 sm:col-span-4">
                <Field label={t('Patient condition')}>
                  <ConditionPicker value={draft.condition || ''} onChange={(v) => setDraft((d) => ({ ...d, condition: v }))} />
                </Field>
              </div>
            </div>
          )}

          {choice && choice !== 'all' && (
            <FinalPreview readings={choice === 'corrected' ? finalReadings() : chosen?.value?.readings || {}} />
          )}

          <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <Field label={needsNote ? t('Note for the record (required)') : t('Note for the record')} className="min-w-0 flex-1">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('For example: rechecked at the health post')} />
            </Field>
            <Button onClick={confirm} disabled={busy || !ready} className="h-[42px] w-full sm:w-auto">
              {busy ? t('Saving…') : t('Confirm final record')}
            </Button>
          </div>
        </div>
      )}
      {!isStaff(user) && conflict.status === 'open' && (
        <p className="px-4 pb-4 text-[13px] text-ink-soft sm:px-5">{t('A doctor will review these examinations. Both are kept.')}</p>
      )}
    </Shell>
  );
}

/** The readings that will become the verified record, before the doctor confirms. */
function FinalPreview({ readings }) {
  const shown = ROWS.map(([key, label, , show]) => [key, label, show(readings || {})]).filter(([, , v]) => v);
  return (
    <div className="mt-3 rounded-lg bg-pine-wash/50 px-3.5 py-2.5">
      <div className="text-[13px] font-semibold text-pine">{t('Verified record after you confirm')}</div>
      {shown.length ? (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {shown.map(([key, label, v]) => <span key={key}><span className="text-ink-soft">{label()}:</span> <b>{v}</b></span>)}
        </div>
      ) : <div className="mt-1 text-sm text-ink-soft">{t('Enter at least one reading.')}</div>}
    </div>
  );
}

function ExaminationOutcome({ res, obs }) {
  const from = obs.findIndex((o) => o.value?.visitId === res.value);
  const label = res.value === 'all' ? t('All readings are valid')
    : res.value === 'corrected' ? t('Corrected value entered by the doctor')
      : t('Reading {x} accepted ({name})', { x: letter(from), name: obs[from]?.userName || t('Unknown') });
  const shown = ROWS.map(([key, l, , show]) => [key, l, show(res.readings || {})]).filter(([, , v]) => v);
  return (
    <div className="mx-4 mb-4 rounded-lg border border-pine/30 bg-pine-wash/40 px-3.5 py-3 text-sm sm:mx-5">
      <div className="flex flex-wrap items-center gap-2"><CheckCircle2 size={16} className="text-pine" /><b>{label}</b></div>
      {shown.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
          {shown.map(([key, l, v]) => <span key={key}><span className="text-ink-soft">{l()}:</span> <b>{v}</b></span>)}
        </div>
      )}
      <div className="mt-1.5 text-[13px] text-ink-soft">{t('by {name}', { name: res.by })}, {formatDateTime(res.at)}{res.note ? `. ${res.note}` : ''}</div>
    </div>
  );
}

const MATCH_TEXT = {
  name: { same: () => t('Name matches'), similar: () => t('Name spelled differently') },
  age: { same: () => t('Age matches'), close: () => t('Age differs slightly'), unknown: () => t('Age not recorded') },
  bloodGroup: { same: () => t('Blood group matches'), different: () => t('Blood group differs'), unknown: () => t('Blood group not recorded') },
  sex: { different: () => t('Sex differs') },
};

/** A new registration may be the same person as an existing patient. */
function IdentityReview({ conflict, focused }) {
  const { user } = useAuth();
  const obs = conflict.observations || [];
  const canResolve = isStaff(user) && conflict.status === 'open';
  const [note, setNote] = useState('');
  const { busy, run } = useResolve(conflict);
  const match = obs[1]?.value?.match || {};
  const chips = Object.entries(MATCH_TEXT).map(([k, texts]) => [k, match[k], texts[match[k]]]).filter(([, , text]) => text);
  const res = conflict.resolution;
  return (
    <Shell conflict={conflict} icon={Users2} showPatient={false} focused={focused}>
      <p className="px-4 pt-3 text-[13px] text-ink-soft sm:px-5">
        {t('A health worker registered someone whose details are close to a patient already registered. They are kept apart until a doctor decides.')}
      </p>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pt-2.5 sm:px-5">
          {chips.map(([k, v, text]) => <Badge key={k} tone={v === 'same' ? 'pine' : v === 'unknown' ? 'neutral' : 'marigold'}>{text()}</Badge>)}
        </div>
      )}
      <div className="grid gap-3 px-4 py-3 sm:grid-cols-2 sm:px-5">
        {obs.slice(0, 2).map((o, i) => {
          const d = o.value || {};
          const age = ageInYears(d);
          return (
            <div key={d.patientId || i} className="min-w-0 rounded-lg border border-line p-3.5">
              <div className="text-[12px] font-semibold tracking-wide text-ink-soft uppercase">{i === 0 ? t('Registered first') : t('New registration')}</div>
              <Link to={`/patients/${d.patientId}`} className="mt-0.5 block truncate text-[17px] font-semibold text-ink hover:underline">{d.name || t('Unknown patient')}</Link>
              <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                <dt className="text-ink-soft">{t('Age')}</dt><dd>{age !== null ? t('{n} yrs', { n: age }) : '–'}{d.dob ? ` (${formatDate(d.dob)})` : ''}</dd>
                <dt className="text-ink-soft">{t('Blood group')}</dt><dd>{d.bloodGroup || '–'}</dd>
                {d.sex && <><dt className="text-ink-soft">{t('Sex')}</dt><dd>{{ female: t('Female'), male: t('Male'), other: t('Other') }[d.sex] || d.sex}</dd></>}
                {d.village && <><dt className="text-ink-soft">{t('Village / tole')}</dt><dd className="truncate">{d.village}</dd></>}
                {d.phone && <><dt className="text-ink-soft">{t('Phone')}</dt><dd>{d.phone}</dd></>}
              </dl>
              <div className="mt-2 text-[13px] text-ink-soft">{t('Registered by {name}', { name: o.userName || t('Unknown') })}{whenOf(o) ? `, ${formatDateTime(whenOf(o))}` : ''}</div>
            </div>
          );
        })}
      </div>
      {conflict.status === 'resolved' && res && (
        <div className="mx-4 mb-4 rounded-lg border border-pine/30 bg-pine-wash/40 px-3.5 py-3 text-sm sm:mx-5">
          <b>{res.value === 'same' ? t('Same person: the records were linked') : t('Different people: kept separate')}</b>
          <div className="mt-1 text-[13px] text-ink-soft">{t('by {name}', { name: res.by })}, {formatDateTime(res.at)}{res.note ? `. ${res.note}` : ''}</div>
        </div>
      )}
      {canResolve && (
        <div className="flex flex-col gap-2.5 border-t border-line-soft px-4 py-4 sm:flex-row sm:flex-wrap sm:items-end sm:px-5">
          <Field label={t('Note for the record')} className="min-w-0 flex-1 sm:min-w-[220px]">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('For example: same phone number and household')} />
          </Field>
          <Button disabled={busy} className="h-[42px] w-full sm:w-auto" onClick={() => run('same', note.trim(), undefined, t('Linked. Both registrations now show as one patient.'))}>
            {t('Same person: link records')}
          </Button>
          <Button variant="ghost" disabled={busy} className="h-[42px] w-full sm:w-auto" onClick={() => run('different', note.trim(), undefined, t('Kept as two different patients.'))}>
            {t('Different people')}
          </Button>
        </div>
      )}
      {!isStaff(user) && conflict.status === 'open' && (
        <p className="px-4 pb-4 text-[13px] text-ink-soft sm:px-5">{t('A doctor will check whether this is the same person.')}</p>
      )}
    </Shell>
  );
}

/** Two phones changed the same clinical value while offline. */
function FieldConflict({ conflict, showPatient, focused }) {
  const { user } = useAuth();
  const [chosen, setChosen] = useState(null);
  const [custom, setCustom] = useState('');
  const [note, setNote] = useState('');
  const { busy, run } = useResolve(conflict);
  const spec = ENTITIES[conflict.entity]?.fields[conflict.field];
  const label = t(FIELD_LABELS[conflict.field] || spec?.label || conflict.field);
  const unit = UNITS[conflict.field] || '';
  const canResolve = isStaff(user) && conflict.status === 'open';

  const resolve = () => {
    let value = custom !== '' ? custom : chosen;
    if (value === null || value === undefined) return;
    if (spec?.type === 'number') value = Number(value);
    run(value, note, undefined, t('Conflict resolved. Every phone will receive the decision on its next sync.'));
  };

  return (
    <Shell conflict={conflict} icon={GitMerge} showPatient={showPatient} focused={focused}>
      <p className="px-4 pt-3 text-sm font-semibold sm:px-5">{label}</p>
      <div className="grid grid-cols-1 gap-3 px-4 py-3 sm:grid-cols-[repeat(auto-fit,minmax(200px,1fr))] sm:px-5">
        {conflict.observations.map((o, i) => {
          const isChosen = chosen !== null && chosen === o.value && custom === '';
          return (
            <div key={`${o.value}-${i}`} className={cx('flex flex-col gap-2 rounded-lg border p-3.5', isChosen ? 'border-pine ring-2 ring-pine-wash' : 'border-line')}>
              <WorkerLine o={o} i={i} />
              <div className="font-condensed text-[28px] leading-tight font-semibold">
                {String(o.value ?? '–')}<small className="ml-1 font-sans text-[13px] font-medium text-ink-soft">{unit}</small>
              </div>
              {canResolve && (
                <Button variant={isChosen ? 'primary' : 'ghost'} className="mt-auto w-full sm:w-auto sm:self-start" aria-pressed={isChosen}
                  onClick={() => { setChosen(o.value); setCustom(''); }}>
                  {isChosen ? t('Reading {x} selected', { x: letter(i) }) : t('Accept reading {x}', { x: letter(i) })}
                </Button>
              )}
            </div>
          );
        })}
      </div>

      {conflict.status === 'resolved' && conflict.resolution && (
        <div className="mx-4 mb-4 rounded-lg border border-pine/30 bg-pine-wash/40 px-3.5 py-3 text-sm sm:mx-5">
          <b>{t('Kept {value}', { value: `${String(conflict.resolution.value)} ${unit}`.trim() })}</b>
          <div className="mt-1 text-[13px] text-ink-soft">{t('by {name}', { name: conflict.resolution.by })}, {formatDateTime(conflict.resolution.at)}{conflict.resolution.note ? `. ${conflict.resolution.note}` : ''}</div>
        </div>
      )}

      {canResolve && (
        <div className="flex flex-col gap-2.5 border-t border-line-soft px-4 py-4 sm:flex-row sm:flex-wrap sm:items-end sm:px-5">
          <Field label={t('Or enter a corrected value')} className="min-w-0 sm:w-44">
            <Input type={spec?.type === 'number' ? 'number' : 'text'} step="any" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={unit} />
          </Field>
          <Field label={t('Note for the record')} className="min-w-0 flex-1 sm:min-w-[200px]">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('For example: rechecked at the health post')} />
          </Field>
          <Button onClick={resolve} disabled={busy || (chosen === null && custom === '')} className="h-[42px] w-full sm:w-auto">
            {busy ? t('Saving…') : t('Confirm final record')}
          </Button>
        </div>
      )}
      {!isStaff(user) && conflict.status === 'open' && (
        <p className="px-4 pb-4 text-[13px] text-ink-soft sm:px-5">{t('A doctor will review these readings. Both are kept until then.')}</p>
      )}
    </Shell>
  );
}

export function ConflictCard({ conflict, showPatient = true, focused = false }) {
  if (conflict.field === 'examination') return <ExaminationReview conflict={conflict} showPatient={showPatient} focused={focused} />;
  if (conflict.field === 'identity') return <IdentityReview conflict={conflict} focused={focused} />;
  return <FieldConflict conflict={conflict} showPatient={showPatient} focused={focused} />;
}

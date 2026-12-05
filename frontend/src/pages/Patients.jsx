// Patients: newest first, search, filters, "View data" for doctors, and help against
// registering the same person twice (a warning while typing, and a duplicates check).
import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Plus, Search, Users2, ClipboardList, Check, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../offline/indexedDB.js';
import { saveRecord } from '../offline/repository.js';
import { useAuth, isStaff } from '../context/AuthContext.jsx';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { RecordForm, PATIENT_FIELDS, EXAM_FIELDS } from '../components/RecordForm.jsx';
import { ConditionBadge } from '../components/Condition.jsx';
import { Avatar, Badge, Button, Empty, Input, PageHead, Panel, Select } from '../components/ui.jsx';
import { patientMatchScore, MATCH_POSSIBLE, MATCH_STRONG, CONDITIONS } from '../../../shared/schema.js';
import { scopesLabel, today, formatDate } from '../utils/format.js';
import { t } from '../i18n/index.jsx';

const SEX = { female: 'Female', male: 'Male', other: 'Other' };
const PAGE = 40;
const DISMISSED_KEY = 'rh.notDuplicates';

/** Patients (merged registrations hidden) with their latest examination. */
function usePatientList() {
  return useLiveQuery(async () => {
    const [patients, visits, pregs] = await Promise.all([
      db.records.where('entity').equals('patient').filter((r) => !r.deleted).toArray(),
      db.records.where('entity').equals('visit').filter((r) => !r.deleted).toArray(),
      db.records.where('entity').equals('pregnancy').filter((r) => !r.deleted && r.data.status === 'active').toArray(),
    ]);
    const mergedInto = new Map(patients.filter((p) => p.data.mergedInto).map((p) => [p.id, p.data.mergedInto]));
    const owner = (id) => mergedInto.get(id) || id;
    const latest = new Map();
    for (const v of visits) {
      const k = owner(v.data.patientId);
      const cur = latest.get(k);
      const at = Math.max(Date.parse(v.data.date || 0) || 0, v.updatedAt || 0);
      if (!cur || at > cur.at) latest.set(k, { at, date: v.data.date, condition: v.data.condition || cur?.condition || '' });
    }
    const pregnant = new Set(pregs.map((p) => owner(p.data.patientId)));
    return patients.filter((p) => !p.data.mergedInto).map((p) => ({
      ...p,
      created: Date.parse(p.createdAt) || p.updatedAt || 0,
      activity: Math.max(p.updatedAt || 0, latest.get(p.id)?.at || 0),
      lastVisit: latest.get(p.id) || null,
      pregnant: pregnant.has(p.id),
    }));
  }, [], undefined);
}

/** Pairs of registrations that are probably the same person (for doctors to confirm). */
function findDuplicates(patients, dismissed) {
  const groups = new Map();
  const key = (p) => [String(p.data.phone || '').replace(/\D/g, '').slice(-10), String(p.data.name || '').toLowerCase().slice(0, 3)];
  for (const p of patients) {
    for (const k of key(p)) if (k.length >= 3) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  }
  const seen = new Set(); const pairs = [];
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const [a, b] = list[i].created <= list[j].created ? [list[i], list[j]] : [list[j], list[i]];
        const id = `${a.id}|${b.id}`;
        if (seen.has(id) || dismissed.includes(id)) continue;
        seen.add(id);
        const score = patientMatchScore(a.data, b.data);
        if (score >= MATCH_STRONG) pairs.push({ id, keep: a, other: b, score });
      }
    }
  }
  return pairs.sort((x, y) => y.score - x.score);
}

function PersonLine({ p }) {
  const d = p.data;
  return (
    <span className="text-[13px] text-ink-soft">
      {[d.age && t('{n} yrs', { n: d.age }), SEX[d.sex] ? t(SEX[d.sex]) : d.sex, d.phone, d.household && t('House {n}', { n: d.household }), d.village].filter(Boolean).join(', ')}
    </span>
  );
}

/** Shown in the registration form while typing: "is this someone already registered?" */
function PossibleSamePerson({ values, patients, onOpen }) {
  const matches = useMemo(() => {
    if (!patients || (String(values.name || '').trim().length < 2 && String(values.phone || '').replace(/\D/g, '').length < 7)) return [];
    const typed = { ...values, age: values.age === '' ? null : Number(values.age) };
    return patients.map((p) => ({ p, score: patientMatchScore(typed, p.data, { ignoreSex: true }) }))
      .filter((m) => m.score >= MATCH_POSSIBLE).sort((a, b) => b.score - a.score).slice(0, 3);
  }, [values, patients]);
  if (!matches.length) return null;
  return (
    <div role="status" className="rounded-xl border border-marigold/50 bg-marigold-wash p-3.5">
      <div className="flex items-center gap-2 font-semibold text-marigold-deep"><Users2 size={17} /> {t('This may be someone already registered')}</div>
      <p className="mt-1 text-[13px] text-ink-2">{t('If it is the same person, open their record and add a new examination instead of registering them again.')}</p>
      <ul className="mt-2.5 flex flex-col gap-2">
        {matches.map(({ p, score }) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface px-3 py-2">
            <span className="min-w-0 flex-1"><b className="block">{p.data.name}</b><PersonLine p={p} /></span>
            <Badge tone={score >= MATCH_STRONG ? 'lali' : 'marigold'}>{score >= MATCH_STRONG ? t('Very likely the same') : t('Possibly the same')}</Badge>
            <Button size="sm" variant="ghost" type="button" onClick={() => onOpen(p.id)}>{t('Open this patient')}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Patients() {
  const { user } = useAuth();
  const staff = isStaff(user);
  const patients = usePatientList();
  const navigate = useNavigate();
  const sync = useSync();
  const toast = useToast();
  const location = useLocation();
  const [q, setQ] = useState('');
  const [village, setVillage] = useState('');
  const [condition, setCondition] = useState('');
  const [doctor, setDoctor] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('new');
  const [shown, setShown] = useState(PAGE);
  const [adding, setAdding] = useState(Boolean(location.state?.add));
  const [showDupes, setShowDupes] = useState(false);
  const [dismissed, setDismissed] = useState(() => { try { return JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]'); } catch { return []; } });

  const villages = useMemo(() => [...new Set((patients || []).map((p) => p.data.village).filter(Boolean))].sort(), [patients]);
  const doctors = useMemo(() => [...new Map((patients || []).filter((p) => p.data.assignedDoctorId)
    .map((p) => [p.data.assignedDoctorId, p.data.assignedDoctorName || t('Assigned doctor')])).entries()], [patients]);
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digits = term.replace(/\D/g, '');
    const out = (patients || []).filter((p) => {
      const d = p.data;
      if (village && d.village !== village) return false;
      if (condition && p.lastVisit?.condition !== condition) return false;
      if (doctor && d.assignedDoctorId !== doctor) return false;
      if (status === 'pending' && !p.pendingCount) return false;
      if (status === 'review' && !p.openConflicts) return false;
      if (!term) return true;
      return [d.name, d.village, d.household].some((x) => (x || '').toLowerCase().includes(term))
        || (digits.length >= 3 && String(d.phone || '').replace(/\D/g, '').includes(digits))
        || (term.length >= 4 && p.id.toLowerCase().startsWith(term));
    });
    const by = {
      new: (a, b) => b.created - a.created,
      activity: (a, b) => b.activity - a.activity,
      name: (a, b) => (a.data.name || '').localeCompare(b.data.name || ''),
      condition: (a, b) => CONDITIONS.indexOf(b.lastVisit?.condition) - CONDITIONS.indexOf(a.lastVisit?.condition) || b.activity - a.activity,
    }[sort];
    return out.sort(by);
  }, [patients, q, village, condition, doctor, status, sort]);
  const dupes = useMemo(() => (staff && patients ? findDuplicates(patients, dismissed) : []), [staff, patients, dismissed]);

  const sameAs = async (pair) => {
    await saveRecord({ entity: 'patient', id: pair.other.id, ward: pair.other.ward, changes: { mergedInto: pair.keep.id } });
    sync.schedule(800);
    toast(t('Linked. {name} now shows both records and all their examinations.', { name: pair.keep.data.name }), sync.isOffline ? 'pending' : 'ok');
  };
  const notSame = (pair) => {
    const next = [...dismissed, pair.id];
    setDismissed(next);
    try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };

  return (
    <>
      <PageHead title={t('Patients')} subtitle={patients ? t('{n} people registered in {area}.', { n: patients.length, area: scopesLabel(user.wards) }) : ' '}>
        <Button onClick={() => setAdding(true)}><Plus size={18} /> {t('Register patient')}</Button>
      </PageHead>

      {staff && dupes.length > 0 && (
        <div className="mb-4 rounded-xl border border-marigold/50 bg-marigold-wash">
          <button type="button" onClick={() => setShowDupes((v) => !v)} className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left font-semibold text-marigold-deep">
            <Users2 size={18} /> {t('{n} possible duplicate registrations to check', { n: dupes.length })}
            <span className="ml-auto text-sm underline">{showDupes ? t('Hide') : t('Check')}</span>
          </button>
          {showDupes && (
            <ul className="flex flex-col gap-2.5 px-4 pb-4">
              {dupes.slice(0, 20).map((pair) => (
                <li key={pair.id} className="rounded-lg bg-surface p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {[pair.keep, pair.other].map((p, i) => (
                      <div key={p.id} className="rounded-md border border-line-soft px-3 py-2">
                        <span className="text-[12px] text-ink-soft">{i === 0 ? t('Registered first') : t('Registered later')} · {formatDate(new Date(p.created).toISOString().slice(0, 10))}{p.createdByName ? ` · ${p.createdByName}` : ''}</span>
                        <b className="block">{p.data.name}</b><PersonLine p={p} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => sameAs(pair)}><Check size={15} /> {t('Same person: link them')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => notSame(pair)}><X size={15} /> {t('Different people')}</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2.5">
        <div className="relative max-w-[440px] min-w-[220px] flex-1">
          <Search size={17} className="absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft" />
          <Input className="pl-[38px]" placeholder={t('Search by name, phone, house number or patient ID')} value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} aria-label={t('Search patients')} />
        </div>
        <Select className="w-auto" value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('Sort patients')}>
          <option value="new">{t('Newest first')}</option>
          <option value="activity">{t('Latest examination first')}</option>
          <option value="condition">{t('Most serious first')}</option>
          <option value="name">{t('Name A–Z')}</option>
        </Select>
        <Select className="w-auto" value={condition} onChange={(e) => setCondition(e.target.value)} aria-label={t('Filter by condition')}>
          <option value="">{t('Any condition')}</option>
          {CONDITIONS.map((c) => <option key={c} value={c}>{t({ stable: 'Stable / normal', attention: 'Needs attention', urgent: 'Urgent', critical: 'Critical' }[c])}</option>)}
        </Select>
        {doctors.length > 0 && (
          <Select className="w-auto" value={doctor} onChange={(e) => setDoctor(e.target.value)} aria-label={t('Filter by doctor')}>
            <option value="">{t('Any doctor')}</option>
            {doctors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        )}
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('Filter by status')}>
          <option value="">{t('Any status')}</option>
          <option value="review">{t('Needs doctor review')}</option>
          <option value="pending">{t('Not synced yet')}</option>
        </Select>
        {villages.length > 1 && (
          <Select className="w-auto" value={village} onChange={(e) => setVillage(e.target.value)} aria-label={t('Filter by village')}>
            <option value="">{t('All villages')}</option>
            {villages.map((v) => <option key={v}>{v}</option>)}
          </Select>
        )}
      </div>

      <Panel>
        {patients && list.length === 0 ? (
          <Empty title={patients.length ? t('No patients match your search') : t('No patients yet')}
            action={!patients.length && <Button onClick={() => setAdding(true)}>{t('Register patient')}</Button>}>
            {patients.length ? t('Try another name or clear the filters.') : t('Patients you register appear here, even before they sync.')}
          </Empty>
        ) : (
          <ul>
            {list.slice(0, shown).map((p) => (
              <li key={p.id} className="flex items-center gap-2 border-t border-line-soft pr-3 first:border-t-0">
                <button type="button" onClick={() => navigate(`/patients/${p.id}`)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 px-5 py-3 text-left transition-colors hover:bg-pine-wash/40">
                  <Avatar name={p.data.name} seed={p.data.village} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{p.data.name}</div>
                    <div className="truncate"><PersonLine p={p} /></div>
                    {(p.lastVisit || p.data.assignedDoctorName) && (
                      <div className="mt-0.5 truncate text-[12px] text-ink-soft">
                        {[p.lastVisit?.date && t('Last examined {date}', { date: formatDate(p.lastVisit.date) }), p.data.assignedDoctorName && t('Doctor: {name}', { name: p.data.assignedDoctorName })].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <ConditionBadge value={p.lastVisit?.condition} short />
                    {p.pregnant && <Badge tone="pine">{t('Pregnant')}</Badge>}
                    {p.openConflicts > 0 && <Badge tone="lali">{t('Needs review')}</Badge>}
                    {p.pendingCount > 0 && <Badge tone="marigold">{t('Not synced')}</Badge>}
                  </div>
                </button>
                {staff && (
                  <Button size="sm" variant="ghost" className="flex-none" onClick={() => navigate(`/patients/${p.id}#data`)}>
                    <ClipboardList size={15} /> {t('View data')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {list.length > shown && (
          <div className="border-t border-line-soft p-3 text-center">
            <Button variant="ghost" onClick={() => setShown((n) => n + PAGE)}>{t('Show {n} more', { n: Math.min(PAGE, list.length - shown) })}</Button>
          </div>
        )}
      </Panel>

      {adding && (
        <RecordForm
          entity="patient" title={t('Register patient')} fields={PATIENT_FIELDS} wards={user.wards} villages={villages}
          fixed={{ defaults: { sex: 'female' } }}
          extraTop={(values) => <PossibleSamePerson values={values} patients={patients} onOpen={(id) => { setAdding(false); navigate(`/patients/${id}`); }} />}
          subform={{
            entity: 'visit', fields: EXAM_FIELDS, title: t('Examination today'),
            hint: t('Fill in what you measured. It is saved as the first visit, so the doctor can see it.'),
            fixed: { type: 'registration', date: today() }, defaults: {},
          }}
          onClose={(saved) => { setAdding(false); if (saved) navigate(`/patients/${saved.id}`, { state: { created: true } }); }}
        />
      )}
    </>
  );
}

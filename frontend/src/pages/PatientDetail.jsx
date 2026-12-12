import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Stethoscope, Baby, Paperclip, Upload, FileText, Send, UserRound, FlaskConical, ShieldCheck, CalendarClock, Copy, CheckCircle2, Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../offline/indexedDB.js';
import { saveRecord } from '../offline/repository.js';
import { api } from '../services/api.js';
import { useRecord, useRelated } from '../hooks/useRecords.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { RecordForm, PATIENT_FIELDS, PREGNANCY_FIELDS, VISIT_FIELDS, REPORT_FIELDS, FOLLOWUP_FIELDS } from '../components/RecordForm.jsx';
import { FollowUps } from '../components/FollowUps.jsx';
import { AccountPanel, useAccountStatus } from '../components/AccountPanel.jsx';
import { PatientLabReports } from '../components/LabReports.jsx';
import { ConditionBadge } from '../components/Condition.jsx';
import { useAuth, isStaff } from '../context/AuthContext.jsx';
import { ConflictCard } from '../components/ConflictCard.jsx';
import { Avatar, Badge, Button, Empty, Panel, PanelHead, WeeksBar, cx } from '../components/ui.jsx';
import { gestationalWeeks, riskFlags, ANAEMIA_HB } from '../../../shared/schema.js';
import { formatDate, formatDateTime, today, wardName, bytes } from '../utils/format.js';
import { t, tMsg } from '../i18n/index.jsx';

const SEX = { female: 'Female', male: 'Male', other: 'Other' };
const RISK = { high: 'High risk', moderate: 'Moderate risk', low: 'Low risk' };
const STATUS = { active: 'Active', delivered: 'Delivered', closed: 'Closed' };
const VISIT_TITLE = { registration: 'Registration examination', ANC: 'Antenatal check', PNC: 'Postnatal check', general: 'General visit', immunization: 'Immunization visit', referral: 'Referral visit' };

const RISK_TONE = { high: 'lali', moderate: 'marigold', low: 'pine' };
// The permanent ID, shortened for reading out (the full ID is in Profile and copied by the button).
const shortId = (id) => String(id).slice(0, 8).toUpperCase();

function Vital({ label, value, unit, bad }) {
  return (
    <div className="border-line-soft px-3.5 py-3 [&:not(:first-child)]:border-l max-sm:[&:nth-child(3)]:border-l-0 max-sm:[&:nth-child(n+3)]:border-t">
      <div className={cx('font-condensed text-2xl font-semibold', bad && 'text-lali')}>
        {value ?? '–'}{value != null && unit && <small className="ml-0.5 font-sans text-[13px] font-medium text-ink-soft">{unit}</small>}
      </div>
      <div className="text-xs text-ink-soft">{label}</div>
    </div>
  );
}

// Documents (photos of ANC cards, lab report PDFs) kept on the server. A doctor sends one to
// the patient's own account with "Send to patient"; it then shows on the patient's dashboard.
function Attachments({ recordId, staff, account, userId }) {
  const sync = useSync();
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [justUploaded, setJustUploaded] = useState('');
  const load = () => api.attachments(recordId)
    .then((r) => { setItems(r.attachments); setError(''); })
    .catch((e) => setError(e.offline ? t('Documents need a connection') : tMsg(e.message)));
  useEffect(() => { if (!sync.isOffline) load(); }, [recordId, sync.isOffline]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const dataBase64 = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1]);
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      const saved = await api.upload(recordId, file, dataBase64);
      // Show it at once (with its Send button), then refresh from the server.
      setItems((list) => [{ id: saved.id, filename: saved.filename, size_bytes: saved.size, created_at: new Date().toISOString(), sent_to_patient_at: null }, ...(list || []).filter((x) => x.id !== saved.id)]);
      setJustUploaded(saved.id);
      toast(staff ? t('Document uploaded. Press Send to patient so the patient can see it.') : t('Document uploaded. A doctor can send it to the patient.'));
      load();
    } catch (err) {
      toast(err.offline ? t('Uploading needs an internet connection.') : tMsg(err.message), 'bad');
    } finally {
      setBusy(false);
    }
  };
  const open = async (id) => {
    try {
      const blob = await api.download(id);
      window.open(URL.createObjectURL(blob), '_blank');
    } catch (err) {
      toast(tMsg(err.message), 'bad');
    }
  };
  const [deleting, setDeleting] = useState('');
  // Doctors may delete any document; health workers only their own upload not sent yet.
  const canDelete = (a) => staff || (a.uploaded_by_id === userId && !a.sent_to_patient_at);
  const remove = async (a) => {
    const question = a.sent_to_patient_at
      ? t('Delete {file}? It was sent to the patient and will also disappear from their account.', { file: a.filename })
      : t('Delete {file}?', { file: a.filename });
    if (deleting || !window.confirm(question)) return;
    setDeleting(a.id);
    try {
      await api.deleteAttachment(a.id);
      setItems((list) => (list || []).filter((x) => x.id !== a.id));
      toast(t('Document deleted.'));
    } catch (err) {
      toast(err.offline ? t('Deleting needs an internet connection.') : tMsg(err.message), 'bad');
    } finally {
      setDeleting('');
    }
  };
  const [sending, setSending] = useState('');
  // Known to have no linked account: sending is not possible yet. Unknown: the server checks.
  const noAccount = Boolean(account) && account.status !== 'linked';
  const send = async (a) => {
    if (sending) return;
    setSending(a.id);
    try {
      const r = await api.sendAttachment(a.id);
      setItems((list) => (list || []).map((x) => (x.id === a.id ? { ...x, sent_to_patient_at: r.sentToPatientAt, sent_to_patient_by: r.sentToPatientBy || x.sent_to_patient_by } : x)));
      setJustUploaded('');
      toast(t('Document sent. The patient can now view and download it in their account.'));
      load();
    } catch (err) {
      toast(err.offline ? t('Sending needs an internet connection.') : tMsg(err.message), 'bad');
    } finally {
      setSending('');
    }
  };

  return (
    <Panel>
      <PanelHead title={t('Documents')} hint={sync.isOffline ? t('Available when online') : t('Stored on the server')}>
        {!sync.isOffline && (
          <label className="ml-2 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line px-3 text-[13px] font-semibold hover:border-ink-soft">
            <Upload size={14} /> {busy ? t('Uploading…') : t('Upload')}
            <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={upload} disabled={busy} />
          </label>
        )}
      </PanelHead>
      {sync.isOffline ? (
        <Empty title={t('Documents need a connection')}>{t('Photos of ANC cards and lab reports are kept on the server, not on the phone.')}</Empty>
      ) : error && !items?.length ? (
        <Empty title={t('Unable to load documents. Please try again.')} action={<Button size="sm" variant="ghost" onClick={load}>{t('Try again')}</Button>}>{error}</Empty>
      ) : !items?.length ? (
        <Empty title={t('No documents')}>{t('Upload a photo of the ANC card or a lab report.')}</Empty>
      ) : (
        <ul>
          {items.map((a) => (
            <li key={a.id} className={cx('border-t border-line-soft px-5 py-3 first:border-t-0', justUploaded === a.id && 'bg-pine-wash/50')}>
              <div className="flex items-center gap-3">
                <Paperclip size={16} className="flex-none text-ink-soft" />
                <button type="button" className="min-w-0 cursor-pointer truncate font-semibold text-pine" onClick={() => open(a.id)}>{a.filename}</button>
                <span className="ml-auto flex-none text-[13px] text-ink-soft">{bytes(a.size_bytes)}, {formatDateTime(a.created_at)}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 pl-7">
                {a.sent_to_patient_at ? (
                  <>
                    <Button size="sm" variant="ghost" disabled className="border-pine/40 text-pine"><CheckCircle2 size={14} /> {t('Sent')}</Button>
                    <span className="text-[13px] text-ink-soft">{t('Sent to the patient on {date}', { date: formatDateTime(a.sent_to_patient_at) })}{a.sent_to_patient_by ? ` · ${a.sent_to_patient_by}` : ''}</span>
                  </>
                ) : staff ? (
                  <>
                    <Button size="sm" variant="electric" onClick={() => send(a)} disabled={Boolean(sending) || noAccount}>
                      <Send size={14} /> {sending === a.id ? t('Sending…') : t('Send to patient')}
                    </Button>
                    {noAccount
                      ? <span className="text-[13px] text-ink-soft">{t('The patient has not created an account yet.')}</span>
                      : <span className="text-[13px] text-ink-soft">{t('Not sent to the patient yet')}</span>}
                  </>
                ) : <span className="text-[13px] text-ink-soft">{t('Not sent to the patient yet. A doctor can send it.')}</span>}
                {canDelete(a) && (
                  <Button size="sm" variant="ghost" className="ml-auto text-lali-deep hover:border-lali" onClick={() => remove(a)} disabled={Boolean(deleting)} aria-label={t('Delete {file}', { file: a.filename })}>
                    <Trash2 size={14} /> {deleting === a.id ? t('Deleting…') : t('Delete')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const READINGS = [
  ['bpSystolic', (d) => d.bpSystolic && `${t('BP')} ${d.bpSystolic}/${d.bpDiastolic ?? '–'}`, (d) => d.bpSystolic >= 140 || d.bpDiastolic >= 90],
  ['heartRate', (d) => d.heartRate && t('Pulse {n}/min', { n: d.heartRate }), (d) => d.heartRate > 110 || d.heartRate < 50],
  ['temperatureC', (d) => d.temperatureC && `${d.temperatureC} °C`, (d) => d.temperatureC >= 38],
  ['spo2', (d) => d.spo2 && `SpO₂ ${d.spo2}%`, (d) => d.spo2 < 94],
  ['weightKg', (d) => d.weightKg && `${d.weightKg} kg`, () => false],
  ['hemoglobin', (d) => d.hemoglobin && `${t('Hb')} ${d.hemoglobin}`, (d) => d.hemoglobin < ANAEMIA_HB],
  ['bloodSugar', (d) => d.bloodSugar && t('Sugar {n} mg/dL', { n: d.bloodSugar }), (d) => d.bloodSugar >= 200 || d.bloodSugar < 70],
];

function SendRecordAction({ record, staff, account, onSend }) {
  const sync = useSync();
  const [busy, setBusy] = useState(false);
  const d = record.data;
  const linked = account?.status === 'linked';
  const send = async () => {
    setBusy(true);
    try { await onSend(record); } finally { setBusy(false); }
  };
  if (d.sentToPatientAt) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" disabled className="border-pine/40 text-pine"><CheckCircle2 size={14} /> {t('Sent')}</Button>
        <span className="text-[13px] text-ink-soft">{t('Sent to the patient on {date}', { date: formatDateTime(d.sentToPatientAt) })}{d.sentToPatientBy ? ` · ${d.sentToPatientBy}` : ''}</span>
      </div>
    );
  }
  if (!staff) return <p className="mt-2 text-[13px] text-ink-soft">{t('Not sent to the patient yet')}</p>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="electric" onClick={send} disabled={busy || !linked || sync.isOffline}>
        <Send size={14} /> {busy ? t('Sending…') : t('Send to patient')}
      </Button>
      <span className="text-[13px] text-ink-soft">
        {sync.isOffline ? t('Sending needs an internet connection.')
          : !account ? '' : !linked ? t('The patient has not created an account yet.')
            : record.localOnly || record.pendingCount > 0 ? t('It is synced first, then sent.') : t('Only the patient sees it, in their own account.')}
      </span>
    </div>
  );
}

function ExamItem({ v, labs, staff, account, onSend }) {
  const d = v.data;
  const chips = READINGS.map(([k, text, bad]) => [k, text(d), bad(d)]).filter(([, text]) => text);
  return (
    <li className={cx('relative ml-1.5 border-l-2 border-line-soft py-3.5 pl-6.5 before:absolute before:top-[18px] before:-left-[7px] before:size-3 before:rounded-full before:border-2 before:bg-surface',
      d.condition === 'critical' || d.condition === 'urgent' ? 'before:border-lali' : d.condition === 'attention' ? 'before:border-marigold' : 'before:border-pine')}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-soft">
        <span>{formatDate(d.date)}</span>
        {v.createdByName && <span>· {t('Recorded by {name}', { name: v.createdByName })}</span>}
        {v.pendingCount ? <Badge tone="marigold">{t('Not synced yet')}</Badge> : null}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t(VISIT_TITLE[d.type] || 'Visit')}</span>
        <ConditionBadge value={d.condition} />
        {d.verifiesConflictId && <Badge tone="pine"><ShieldCheck size={12} /> {t('Verified by doctor')}</Badge>}
      </div>
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {chips.map(([k, text, bad]) => <span key={k} className={cx('rounded-md border px-2 py-0.5 text-[13px] font-medium', bad ? 'border-lali/30 bg-lali-wash text-lali-deep' : 'border-line-soft bg-paper text-ink-2')}>{text}</span>)}
        </div>
      )}
      <div className="mt-1.5 space-y-0.5 text-sm text-ink-2">
        {d.symptoms && <div><b>{t('Symptoms')}:</b> {d.symptoms}</div>}
        {d.findings && <div><b>{t('Findings')}:</b> {d.findings}</div>}
        {d.sampleCollected === 'yes' && (
          <div className="flex items-start gap-1.5"><FlaskConical size={15} className="mt-0.5 flex-none text-sky" />
            <span>{t('Sample collected')}: {[d.sampleType, d.sampleId && `#${d.sampleId}`, d.sampleSentTo && t('sent to {place}', { place: d.sampleSentTo })].filter(Boolean).join(', ') || t('Yes')}
              {' '}{labs?.length ? <Badge tone="sky">{t('Result received')}</Badge> : <Badge tone="neutral">{t('Waiting for the result')}</Badge>}</span></div>
        )}
        {d.referredTo && <div>{t('Referred to {place}', { place: d.referredTo })}</div>}
        {d.followUpDate && <div>{t('Follow-up on {date}', { date: formatDate(d.followUpDate) })}</div>}
      </div>
      <SendRecordAction record={v} staff={staff} account={account} onSend={onSend} />
    </li>
  );
}

function LabItem({ l, staff, account, onSend }) {
  const d = l.data;
  const tone = d.flag === 'critical' ? 'lali' : d.flag === 'abnormal' ? 'marigold' : 'pine';
  return (
    <li className="relative ml-1.5 border-l-2 border-line-soft py-3.5 pl-6.5 before:absolute before:top-[18px] before:-left-[7px] before:size-3 before:rounded-full before:border-2 before:border-sky before:bg-surface">
      <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-ink-soft">
        <span>{formatDate(d.resultDate)}</span>
        {d.labName && <span>· {d.labName}</span>}
        {d.sampleId && <span>· {t('Sample')} #{d.sampleId}</span>}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-sky"><FlaskConical size={16} /> {t('Lab result')}: {d.testName}</span>
        {d.flag && <Badge tone={tone}>{t({ normal: 'Normal', abnormal: 'Abnormal', critical: 'Critical' }[d.flag])}</Badge>}
      </div>
      <p className="mt-1 text-sm text-ink-2"><b className="text-ink">{d.result}{d.unit ? ` ${d.unit}` : ''}</b>{d.referenceRange ? ` · ${t('normal')} ${d.referenceRange}` : ''}</p>
      <SendRecordAction record={l} staff={staff} account={account} onSend={onSend} />
    </li>
  );
}

function ReportItem({ r, staff, account, onSend }) {
  const d = r.data;
  const rows = [['Laboratory results', d.labResults], ['Report summary', d.summary], ['Diagnosis / assessment', d.diagnosis],
    ['Medicines', d.medicines], ['Treatment instructions', d.instructions]].filter(([, v]) => v);
  return (
    <li className="relative ml-1.5 border-l-2 border-line-soft py-3.5 pl-6.5 before:absolute before:top-[18px] before:-left-[7px] before:size-3 before:rounded-full before:border-2 before:border-sky before:bg-sky">
      <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-ink-soft">
        <span>{formatDate(d.reportDate)}</span>
        {r.createdByName && <span>· {r.createdByName}</span>}
        {r.pendingCount ? <Badge tone="marigold">{t('Not synced yet')}</Badge> : null}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-sky"><FileText size={16} /> {t('Doctor\'s report')}</span>
        <ConditionBadge value={d.severity} />
      </div>
      <dl className="mt-1.5 grid gap-1 rounded-lg border border-sky/20 bg-sky-wash/50 p-3 text-sm">
        {rows.map(([k, v]) => <div key={k}><dt className="inline font-semibold text-ink">{t(k)}: </dt><dd className="inline whitespace-pre-line text-ink-2">{v}</dd></div>)}
        {d.followUpDate && <div><dt className="inline font-semibold text-ink">{t('Follow-up date')}: </dt><dd className="inline">{formatDate(d.followUpDate)}</dd></div>}
      </dl>
      <SendRecordAction record={r} staff={staff} account={account} onSend={onSend} />
    </li>
  );
}

export function PatientDetail() {
  const { id } = useParams();
  const patient = useRecord(id);
  const { user } = useAuth();
  const staff = isStaff(user);
  // Registrations a doctor confirmed as the same person: their history shows here too.
  const linked = useLiveQuery(() => db.records.where('entity').equals('patient').filter((r) => r.data.mergedInto === id).toArray(), [id], []);
  const related = useLiveQuery(async () => {
    const ids = [id, ...linked.map((l) => l.id)];
    return (await db.records.where('patientId').anyOf(ids).toArray()).filter((r) => !r.deleted);
  }, [id, linked], []);
  const sync = useSync();
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [account, reloadAccount] = useAccountStatus(patient);
  const justCreated = useLocation().state?.created;
  const navigate = useNavigate();
  const deletePatient = async () => {
    if (!window.confirm(t('Delete {name}? The patient and their examinations, reports and follow-ups will no longer appear in the app.', { name: patient.data.name }))) return;
    try {
      // Registrations linked as the same person are removed together with this one.
      for (const r of [patient, ...linked]) await saveRecord({ entity: 'patient', id: r.id, ward: r.ward, op: 'DELETE', changes: {} });
      sync.schedule(300);
      toast(t('Patient deleted.'), sync.isOffline ? 'pending' : 'ok');
      navigate('/patients');
    } catch (e) {
      toast(tMsg(e.message), 'bad');
    }
  };
  const sendRecord = async (r) => {
    try {
      // A record written moments ago must reach the server before it can be sent.
      for (let i = 0; i < 2; i++) {
        const fresh = await db.records.get(r.id);
        if (!fresh?.localOnly && !fresh?.pendingCount) break;
        await sync.syncNow();
      }
      const synced = await db.records.get(r.id);
      if (synced?.localOnly || synced?.pendingCount) {
        toast(t('The record could not be synced yet. Try again in a moment.'), 'bad');
        return;
      }
      await api.sendRecord(r.id);
      toast(t('Sent to the patient. They can view it after their next sync.'));
      sync.syncNow();
    } catch (e) {
      toast(e.offline ? t('Sending needs an internet connection.') : tMsg(e.message), 'bad');
      reloadAccount();
    }
  };
  const conflicts = useLiveQuery(async () => {
    const ids = [id, ...related.map((r) => r.id)];
    return db.conflicts.where('recordId').anyOf(ids).filter((c) => c.status === 'open').toArray();
  }, [id, related], []);

  const pregnancies = useMemo(() => related.filter((r) => r.entity === 'pregnancy').sort((a, b) => (b.data.lmp || '').localeCompare(a.data.lmp || '')), [related]);
  const visits = useMemo(() => related.filter((r) => r.entity === 'visit').sort((a, b) => (b.data.date || '').localeCompare(a.data.date || '')), [related]);
  // Examinations and doctor reports together, newest first.
  const timeline = useMemo(() => related.filter((r) => ['visit', 'report', 'labresult'].includes(r.entity))
    .map((r) => ({ r, date: r.entity === 'report' ? r.data.reportDate : r.entity === 'labresult' ? r.data.resultDate : r.data.date }))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.r.updatedAt || 0) - (a.r.updatedAt || 0)), [related]);
  const latestCondition = visits.find((v) => v.data.condition)?.data.condition;
  const followups = useMemo(() => related.filter((r) => r.entity === 'followup'), [related]);
  const labs = useMemo(() => related.filter((r) => r.entity === 'labresult').sort((a, b) => (b.data.resultDate || '').localeCompare(a.data.resultDate || '')), [related]);
  const labsByVisit = useMemo(() => labs.reduce((m, l) => m.set(l.data.visitId, [...(m.get(l.data.visitId) || []), l]), new Map()), [labs]);
  // Lab results that came in after the last report: offered in the new report.
  const lastReport = related.filter((r) => r.entity === 'report').map((r) => r.data.reportDate || '').sort().pop() || '';
  const newLabText = labs.filter((l) => (l.data.resultDate || '') >= lastReport)
    .map((l) => `${l.data.testName}: ${l.data.result}${l.data.unit ? ` ${l.data.unit}` : ''}${l.data.referenceRange ? ` (${t('normal')} ${l.data.referenceRange})` : ''}${l.data.flag && l.data.flag !== 'normal' ? ` [${t(l.data.flag === 'critical' ? 'Critical' : 'Abnormal')}]` : ''}`).join(String.fromCharCode(10));

  // Opened with "View data": jump to the examinations.
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (['data', 'followups', 'messages'].includes(target) && patient) setTimeout(() => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth' }), 150);
  }, [patient]);
  const activePreg = pregnancies.find((p) => p.data.status === 'active');

  if (patient === null) return null;
  if (!patient) {
    return <Empty title={t('Patient not found')} action={<Link to="/patients" className="font-semibold text-pine">{t('Back to patients')}</Link>}>{t('This record is not on this phone.')}</Empty>;
  }
  const d = patient.data;
  const villages = [d.village].filter(Boolean);

  const updatePregnancyFromVisit = async (_saved, changes) => {
    if (!activePreg || changes.type !== 'ANC' || !form?.syncVitals) return;
    const vitals = {};
    for (const k of ['bpSystolic', 'bpDiastolic', 'hemoglobin', 'weightKg']) if (changes[k] != null) vitals[k] = changes[k];
    if (changes.followUpDate) vitals.nextVisitDate = changes.followUpDate;
    if (Object.keys(vitals).length) await saveRecord({ entity: 'pregnancy', id: activePreg.id, ward: activePreg.ward, changes: vitals });
  };

  const markDelivered = async () => {
    await saveRecord({ entity: 'pregnancy', id: activePreg.id, ward: activePreg.ward, changes: { status: 'delivered', deliveryDate: today() } });
    sync.schedule(800);
    toast(t('Pregnancy marked as delivered.'), sync.isOffline ? 'pending' : 'ok');
  };

  const flags = activePreg ? riskFlags(activePreg.data) : [];
  const weeks = activePreg ? gestationalWeeks(activePreg.data.lmp) : null;

  return (
    <>
      <Link to="/patients" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft no-underline hover:text-ink">
        <ArrowLeft size={16} /> {t('Patients')}
      </Link>

      <div className="mb-6 flex flex-wrap items-center gap-4.5">
        <Avatar name={d.name} seed={d.village} size="lg" />
        <div>
          <h1 className="font-condensed text-[30px] font-semibold md:text-[32px]">{d.name}</h1>
          <p className="mb-0.5 flex items-center gap-1.5 text-[13px] text-ink-soft" title={patient.id}>
            {t('Patient ID')}: <span className="font-mono font-semibold tracking-wide text-ink-2 select-all">{shortId(patient.id)}</span>
            <button type="button" className="cursor-pointer rounded p-0.5 hover:bg-paper" aria-label={t('Copy the full patient ID')} onClick={() => navigator.clipboard?.writeText(patient.id).then(() => toast(t('Patient ID copied.')))}><Copy size={13} /></button>
          </p>
          <p className="text-ink-soft">{[d.age && t('{n} years', { n: d.age }), SEX[d.sex] ? t(SEX[d.sex]) : d.sex, d.village, wardName(patient.ward)].filter(Boolean).join(', ')}</p>
          {d.assignedDoctorName && (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-2"><UserRound size={15} className="text-pine" /> {t('Doctor: {name}', { name: d.assignedDoctorName })}</p>
          )}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <ConditionBadge value={latestCondition} />
            {patient.openConflicts > 0 && <Badge tone="lali">{t('Needs doctor review')}</Badge>}
            {linked.length > 0 && <Badge tone="sky">{t('{n} linked registrations', { n: linked.length + 1 })}</Badge>}
            {patient.pendingCount > 0 && <Badge tone="marigold">{patient.pendingCount === 1 ? t('1 change not synced') : t('{n} changes not synced', { n: patient.pendingCount })}</Badge>}
            {patient.localOnly && <Badge tone="marigold">{t('Created offline')}</Badge>}
            {!patient.pendingCount && !patient.localOnly && <Badge tone="pine">{t('Synced, version {n}', { n: patient.version })}</Badge>}
          </div>
        </div>
        <div className="flex w-full flex-wrap gap-2.5 md:ml-auto md:w-auto">
          <Button variant="ghost" onClick={() => setForm({ kind: 'patient' })}><Pencil size={16} /> {t('Edit')}</Button>
          {d.sex === 'female' && !activePreg && <Button variant="ghost" onClick={() => setForm({ kind: 'pregnancy' })}><Baby size={16} /> {t('Register pregnancy')}</Button>}
          <Button onClick={() => setForm({ kind: 'visit', syncVitals: true })}><Stethoscope size={16} /> {t('New examination')}</Button>
          <Button variant="ghost" onClick={() => setForm({ kind: 'followup' })}><CalendarClock size={16} /> {t('Schedule follow-up')}</Button>
          {staff && <Button variant="electric" onClick={() => setForm({ kind: 'report' })}><FileText size={16} /> {t('Add report')}</Button>}
          {staff && <Button variant="danger" onClick={deletePatient}><Trash2 size={16} /> {t('Delete patient')}</Button>}
        </div>
      </div>

      {justCreated && (
        <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-pine/30 bg-pine-wash/50 px-5 py-4">
          <ShieldCheck size={22} className="flex-none text-pine" />
          <div className="min-w-0 flex-1">
            <b>{t('Patient registered')}</b>
            <p className="text-sm text-ink-2">{t("This is the patient's permanent ID. Every examination and report is kept under it, on any phone.")}</p>
          </div>
          <span className="font-mono text-2xl font-semibold tracking-wider select-all">{shortId(patient.id)}</span>
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="mb-5">
          {conflicts.map((c) => <div key={c.id} className="mb-3"><ConflictCard conflict={c} showPatient={false} /></div>)}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
        <div className="flex flex-col gap-5">
          {activePreg && (
            <Panel>
              <PanelHead title={t('Current pregnancy')}>
                <Badge tone={RISK_TONE[activePreg.data.riskLevel] || 'neutral'} className="ml-auto">{t(RISK[activePreg.data.riskLevel] || 'Unknown risk')}</Badge>
              </PanelHead>
              <div className="px-5 py-4.5">
                <WeeksBar weeks={weeks} />
                <p className="mt-2 text-sm text-ink-soft">
                  {t('Expected delivery {edd}. Next visit {next}.', { edd: formatDate(activePreg.data.edd), next: formatDate(activePreg.data.nextVisitDate) })}
                  {activePreg.data.gravida ? ` ${t('Gravida {g}, para {p}.', { g: activePreg.data.gravida, p: activePreg.data.parity ?? 0 })}` : ''}
                </p>
                <div className="mt-4 grid grid-cols-2 rounded-md border border-line-soft sm:grid-cols-4">
                  <Vital label={t('Systolic')} value={activePreg.data.bpSystolic} unit="mmHg" bad={activePreg.data.bpSystolic >= 140} />
                  <Vital label={t('Diastolic')} value={activePreg.data.bpDiastolic} unit="mmHg" bad={activePreg.data.bpDiastolic >= 90} />
                  <Vital label={t('Hemoglobin')} value={activePreg.data.hemoglobin} unit="g/dL" bad={activePreg.data.hemoglobin < ANAEMIA_HB} />
                  <Vital label={t('Weight')} value={activePreg.data.weightKg} unit="kg" />
                </div>
                {flags.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{flags.map((f) => <Badge key={f} tone="lali">{t(f)}</Badge>)}</div>}
                {activePreg.data.dangerSigns && <p className="mt-3 text-sm"><b>{t('Danger signs')}:</b> {activePreg.data.dangerSigns}</p>}
                <div className="mt-4 flex flex-wrap gap-2.5">
                  <Button size="sm" variant="ghost" onClick={() => setForm({ kind: 'pregnancy', record: activePreg })}>{t('Update pregnancy')}</Button>
                  <Button size="sm" variant="ghost" onClick={markDelivered}>{t('Mark as delivered')}</Button>
                </div>
              </div>
            </Panel>
          )}

          <Panel id="data" className="scroll-mt-20">
            <PanelHead title={t('Examinations and reports')} hint={t('{n} examinations, {m} reports', { n: visits.length, m: timeline.length - visits.length })} />
            {timeline.length === 0 ? (
              <Empty title={t('No examinations yet')} action={<Button size="sm" onClick={() => setForm({ kind: 'visit', syncVitals: true })}>{t('Record examination')}</Button>}>
                {t('Each examination is kept permanently. Corrections are recorded as a new examination.')}
              </Empty>
            ) : (
              <ol className="px-5 pb-1.5">
                {timeline.map(({ r }) => (r.entity === 'report' ? <ReportItem key={r.id} r={r} staff={staff} account={account} onSend={sendRecord} />
                  : r.entity === 'labresult' ? <LabItem key={r.id} l={r} staff={staff} account={account} onSend={sendRecord} />
                    : <ExamItem key={r.id} v={r} labs={labsByVisit.get(r.id)} staff={staff} account={account} onSend={sendRecord} />))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="flex flex-col gap-5">
          <Panel>
            <PanelHead title={t('Profile')} />
            <dl className="grid grid-cols-1 gap-x-4 gap-y-0.5 px-5 py-4.5 sm:grid-cols-[140px_1fr] sm:gap-y-2.5">
              {[['Patient ID', patient.id], ['Phone', d.phone], ['Emergency contact', d.emergencyContact], ['Household', d.household], ['Blood group', d.bloodGroup], ['Allergies', d.allergies],
                ['Chronic conditions', d.chronicConditions], ['Notes', d.notes]].map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-sm text-ink-soft">{t(k)}</dt>
                  <dd className={cx('mb-2 font-medium sm:mb-0', k === 'Patient ID' && 'font-mono text-[13px] break-all select-all')}>{v || '–'}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          {pregnancies.filter((p) => p.data.status !== 'active').length > 0 && (
            <Panel>
              <PanelHead title={t('Past pregnancies')} />
              <ul>
                {pregnancies.filter((p) => p.data.status !== 'active').map((p) => (
                  <li key={p.id} className="border-t border-line-soft px-5 py-3 text-sm first:border-t-0">
                    <b>{t(STATUS[p.data.status] || p.data.status)}</b> {p.data.deliveryDate ? t('on {date}', { date: formatDate(p.data.deliveryDate) }) : ''}
                    <div className="text-ink-soft">{t('Last period {date}', { date: formatDate(p.data.lmp) })}</div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <FollowUps followups={followups} onSchedule={() => setForm({ kind: 'followup' })} onEdit={(r) => setForm({ kind: 'followup', record: r })} />
          <AccountPanel patient={patient} status={account} reload={reloadAccount} />
          {staff && <PatientLabReports patient={patient} account={account} />}
          <Attachments recordId={patient.id} staff={staff} account={account} userId={user.id} />
        </div>
      </div>

      {form?.kind === 'patient' && (
        <RecordForm entity="patient" title={t('Edit patient')} fields={PATIENT_FIELDS} record={patient} villages={villages} onClose={() => setForm(null)} />
      )}
      {form?.kind === 'pregnancy' && (
        <RecordForm entity="pregnancy" title={form.record ? t('Update pregnancy') : t('Register pregnancy')} fields={PREGNANCY_FIELDS}
          record={form.record} fixed={form.record ? {} : { patientId: patient.id, ward: patient.ward, defaults: { status: 'active', riskLevel: 'low' } }}
          onClose={() => setForm(null)} />
      )}
      {form?.kind === 'report' && (
        <RecordForm entity="report" title={t('Doctor\'s report')} fields={REPORT_FIELDS} saveLabel={t('Save report')}
          fixed={{ patientId: patient.id, ward: patient.ward, ...(visits[0] ? { visitId: visits[0].id } : {}), defaults: { reportDate: today(), severity: latestCondition === 'stable' ? 'normal' : latestCondition || '', labResults: newLabText } }}
          onClose={() => setForm(null)} />
      )}
      {form?.kind === 'followup' && (
        <RecordForm entity="followup" title={form.record ? t('Change follow-up') : t('Schedule follow-up')} fields={FOLLOWUP_FIELDS} record={form.record}
          fixed={form.record ? {} : { patientId: patient.id, ward: patient.ward, status: 'scheduled', defaults: { assignedDoctorId: d.assignedDoctorId || '', assignedDoctorName: d.assignedDoctorName || '' } }}
          onClose={() => setForm(null)} />
      )}
      {form?.kind === 'visit' && (
        <RecordForm entity="visit" title={t('Record examination')} fields={VISIT_FIELDS} saveLabel={t('Save examination')}
          fixed={{ patientId: patient.id, ward: patient.ward, ...(activePreg ? { pregnancyId: activePreg.id } : {}),
            defaults: { type: activePreg ? 'ANC' : 'general', date: today() } }}
          afterSave={updatePregnancyFromVisit}
          extra={activePreg && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.syncVitals} onChange={(e) => setForm({ ...form, syncVitals: e.target.checked })} />
              {t('For antenatal visits, also update the pregnancy record with these readings')}
            </label>
          )}
          onClose={() => setForm(null)} />
      )}
    </>
  );
}

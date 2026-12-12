// What a patient sees: her own record only, read-only, available offline.
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSearchParams } from 'react-router-dom';
import { CalendarClock, AlertTriangle, ShieldCheck, KeyRound, Download, FileText, FlaskConical, Paperclip, Eye, RotateCcw } from 'lucide-react';
import { db, getMeta, setMeta } from '../offline/indexedDB.js';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../services/api.js';
import { syncEngine } from '../offline/syncEngine.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { LabStatusBadge, ReportViewer, errorText, saveBlob } from '../components/LabReports.jsx';
import { gestationalWeeks, ANAEMIA_HB } from '../../../shared/schema.js';
import { Badge, Button, Empty, Input, Panel, PanelHead, SkeletonRows, cx } from '../components/ui.jsx';
import { bytes, daysFromToday, formatDate, formatDateTime } from '../utils/format.js';
import { t, tMsg, num } from '../i18n/index.jsx';

const DANGER_SIGNS = [
  'Bleeding from the vagina',
  'Severe headache or blurred vision',
  'Fits or loss of consciousness',
  'Fever or feeling very weak',
  'Swelling of the face or hands',
  'The baby moves less than usual',
  'Severe pain in the belly',
  'Water breaks before labour',
];

// Documents & lab reports a doctor sent to this patient. The files are kept on the server
// (never on a public address), so opening one needs a connection. The list itself is also
// kept on this phone, so it can be read offline; it refreshes after every sync.
const CACHE_KEY = 'myDocuments';

function PatientDocuments() {
  const sync = useSync();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState({ reports: null, documents: null, error: '', loading: true, cachedAt: null });
  const [tick, setTick] = useState(0);
  const [viewing, setViewing] = useState(null);
  const [busy, setBusy] = useState('');

  // The copy saved on this phone, shown at once (and when offline).
  useEffect(() => {
    getMeta(CACHE_KEY).then((c) => {
      if (c) setState((s) => (s.reports ? s : { ...s, reports: c.reports, documents: c.documents, cachedAt: c.at }));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (sync.isOffline) { setState((s) => ({ ...s, loading: false })); return undefined; }
    let active = true;
    setState((s) => ({ ...s, loading: true, error: '' }));
    Promise.all([api.myLabReports(), api.myDocuments()])
      .then(([r, d]) => {
        if (!active) return;
        setState({ reports: r.reports, documents: d.attachments, error: '', loading: false, cachedAt: null });
        setMeta(CACHE_KEY, { reports: r.reports, documents: d.attachments, at: Date.now() }).catch(() => {});
      })
      .catch((e) => { if (active) setState((s) => ({ ...s, loading: false, error: errorText(e) })); });
    return () => { active = false; };
  }, [sync.isOffline, sync.lastSyncAt, tick]);

  const setStatus = (id, changes) => setState((s) => {
    const reports = (s.reports || []).map((r) => (r.id === id ? { ...r, ...changes } : r));
    setMeta(CACHE_KEY, { reports, documents: s.documents, at: Date.now() }).catch(() => {});
    return { ...s, reports };
  });

  // Opened from the "new lab report" alert: show that report.
  const wanted = params.get('report');
  useEffect(() => {
    if (!wanted || !state.reports) return;
    const r = state.reports.find((x) => x.id === wanted);
    if (r && !sync.isOffline) setViewing(r);
    else if (r) toast(t('Opening a report needs an internet connection.'), 'bad');
    else if (!state.loading) toast(t('This report is not available.'), 'bad');
    if (r || !state.loading) {
      setParams({}, { replace: true });
      setTimeout(() => document.getElementById('documents')?.scrollIntoView({ behavior: 'smooth' }), 100);
    }
  }, [wanted, state.reports, state.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadForView = async (r) => {
    const blob = await api.labReportFile(r.id, { mine: true });
    // The server marked it viewed; fetch the record so the status shown is the server's.
    api.openMyLabReport(r.id).then((res) => setStatus(r.id, res.report)).catch(() => {});
    return blob;
  };
  const download = async (r) => {
    setBusy(`dl:${r.id}`);
    try {
      saveBlob(await api.labReportFile(r.id, { mine: true, download: true }), r.fileName);
      setStatus(r.id, { status: 'downloaded', downloadedAt: r.downloadedAt || new Date().toISOString() });
      toast(t('Report downloaded successfully.'));
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally { setBusy(''); }
  };
  const fetchDoc = async (file, action) => {
    setBusy(`${action}:${file.id}`);
    try {
      const blob = await api.download(file.id);
      if (action === 'open') {
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } else saveBlob(blob, file.filename);
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally { setBusy(''); }
  };

  const reports = state.reports || [];
  const documents = state.documents || [];
  const fresh = reports.filter((r) => r.status === 'sent').length;
  const total = reports.length + documents.length;
  const offline = sync.isOffline;

  return (
    <Panel id="documents" className="scroll-mt-20 border-sky/30">
      <PanelHead title={t('Documents & Lab Reports')} icon={FlaskConical} hint={state.reports ? (total === 1 ? t('1 file') : t('{n} files', { n: total })) : ''}>
        {fresh > 0 && <Badge tone="lali">{fresh === 1 ? t('1 new') : t('{n} new', { n: fresh })}</Badge>}
      </PanelHead>
      {offline && state.reports && (
        <p className="mx-5 mt-3 rounded-md bg-marigold-wash px-3 py-2 text-sm text-marigold-deep">
          {t('You are offline. This is the list saved on this phone; opening or downloading a report needs an internet connection.')}
        </p>
      )}
      {state.error && state.reports && (
        <div role="alert" className="mx-5 mt-3 flex flex-wrap items-center gap-2 rounded-md bg-lali-wash px-3 py-2 text-sm text-lali-deep">
          {t('Unable to load reports. Please try again.')}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setTick((n) => n + 1)}><RotateCcw size={14} /> {t('Try again')}</Button>
        </div>
      )}
      {!state.reports ? (
        state.loading ? <SkeletonRows rows={2} />
          : offline ? <Empty title={t('Documents need an internet connection.')}>{t('Connect to the internet to see the reports your doctor sent you.')}</Empty>
            : (
              <Empty title={t('Unable to load reports. Please try again.')} action={<Button size="sm" variant="ghost" onClick={() => setTick((n) => n + 1)}><RotateCcw size={14} /> {t('Try again')}</Button>}>
                {state.error}
              </Empty>
            )
      ) : total === 0 ? (
        <Empty title={t('No lab reports available yet.')}>{t('When your doctor sends you a lab report, it appears here and you are notified.')}</Empty>
      ) : (
        <ul className="mt-1">
          {reports.map((r) => (
            <li key={r.id} className={cx('border-t border-line-soft px-5 py-3.5 first:border-t-0', r.status === 'sent' && 'bg-sky-wash/40')}>
              <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                <FlaskConical size={18} className="mt-0.5 flex-none text-sky" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><b className="break-words">{r.title}</b><LabStatusBadge status={r.status} patientView /></div>
                  <div className="text-sm text-ink-2">{[r.testType, r.laboratoryName].filter(Boolean).join(' · ') || t('Lab report')}</div>
                  <div className="text-[13px] text-ink-soft">
                    {[r.reportDate && t('Report date {date}', { date: formatDate(r.reportDate) }), r.doctorName && t('Doctor: {name}', { name: r.doctorName }),
                      t('Sent on {date}', { date: formatDateTime(r.sentAt || r.uploadedAt) })].filter(Boolean).join(' · ')}
                  </div>
                  {r.remarks && <p className="mt-1.5 rounded-lg bg-paper px-3 py-2 text-sm whitespace-pre-line text-ink-2"><b className="block text-ink">{t("Doctor's remarks")}</b>{r.remarks}</p>}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 pl-7">
                <Button size="sm" variant="ghost" onClick={() => setViewing(r)} disabled={offline || Boolean(busy)}><Eye size={14} /> {t('View report')}</Button>
                <Button size="sm" onClick={() => download(r)} disabled={offline || Boolean(busy)}>
                  <Download size={14} /> {busy === `dl:${r.id}` ? t('Downloading…') : t('Download')}
                </Button>
                <span className="self-center text-[12px] text-ink-soft">{r.fileType === 'application/pdf' ? 'PDF' : r.fileType === 'image/png' ? 'PNG' : 'JPG'} · {bytes(r.fileSize)}</span>
              </div>
            </li>
          ))}
          {documents.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft px-5 py-3 first:border-t-0">
              <Paperclip size={16} className="flex-none text-sky" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{file.filename}</div>
                <div className="text-[13px] text-ink-soft">
                  {bytes(file.size_bytes)} · {t('Sent on {date}', { date: formatDateTime(file.sent_to_patient_at) })}{file.sent_to_patient_by ? ` · ${file.sent_to_patient_by}` : ''}
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => fetchDoc(file, 'open')} disabled={offline || Boolean(busy)}>
                  <FileText size={14} /> {busy === `open:${file.id}` ? t('Opening…') : t('View')}
                </Button>
                <Button size="sm" onClick={() => fetchDoc(file, 'download')} disabled={offline || Boolean(busy)}>
                  <Download size={14} /> {busy === `download:${file.id}` ? t('Downloading…') : t('Download')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {viewing && <ReportViewer report={viewing} load={() => loadForView(viewing)} onDownload={() => download(viewing)} onClose={() => setViewing(null)} />}
    </Panel>
  );
}

function trimester(w) {
  if (w == null) return '';
  if (w < 13) return t('First trimester');
  if (w < 28) return t('Second trimester');
  return t('Third trimester');
}

function Reading({ label, value, unit, status }) {
  return (
    <div className="border-line-soft px-4 py-3.5 [&:not(:first-child)]:border-l max-sm:[&:nth-child(3)]:border-l-0 max-sm:[&:nth-child(n+3)]:border-t">
      <div className={cx('font-condensed text-[26px] font-semibold', status === 'high' && 'text-lali')}>
        {value ?? '–'}{value != null && <small className="ml-1 font-sans text-[13px] font-medium text-ink-soft">{unit}</small>}
      </div>
      <div className="text-[13px] text-ink-soft">{label}</div>
      {status && <Badge tone={status === 'high' ? 'lali' : 'pine'} className="mt-1.5">{status === 'high' ? t('Needs a check') : t('Normal')}</Badge>}
    </div>
  );
}

function LinkCodeForm() {
  const { updateUser } = useAuth();
  const sync = useSync();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const digits = code.replace(/\D/g, '');
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.linkAccount(digits);
      const { user: fresh } = await api.me();
      updateUser(fresh);
      syncEngine.sync();
    } catch (err) {
      setError(err.offline ? t('Connecting your record needs an internet connection.') : tMsg(err.message));
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 sm:max-w-[360px]">
      <label htmlFor="link-code" className="text-sm font-semibold">{t('Account code')}</label>
      <div className="flex gap-2">
        <Input id="link-code" inputMode="numeric" autoComplete="one-time-code" placeholder="1234 5678" value={code} maxLength={12}
          onChange={(e) => setCode(e.target.value)} className="font-mono text-lg tracking-[0.15em]" />
        <Button type="submit" disabled={busy || digits.length !== 8 || sync.isOffline}><KeyRound size={16} /> {busy ? t('Checking…') : t('Connect')}</Button>
      </div>
      {error && <p role="alert" className="rounded-md bg-lali-wash px-3 py-2 text-sm text-lali-deep">{error}</p>}
      {sync.isOffline && <p className="text-[13px] text-ink-soft">{t('Connecting your record needs an internet connection.')}</p>}
    </form>
  );
}

export function MyHealth() {
  const { user } = useAuth();
  const data = useLiveQuery(async () => {
    if (!user.patientId) return { me: null };
    const all = await db.records.toArray();
    const me = all.find((r) => r.entity === 'patient' && r.id === user.patientId && !r.deleted);
    if (!me) return { me: null };
    // Registrations the health post confirmed as the same person: their history is yours too.
    const group = new Set([me.id, ...all.filter((r) => r.entity === 'patient' && r.data.mergedInto === me.id).map((r) => r.id)]);
    const mine = all.filter((r) => !r.deleted && group.has(r.data.patientId));
    return {
      me,
      pregnancy: mine.filter((r) => r.entity === 'pregnancy').sort((a, b) => (b.data.lmp || '').localeCompare(a.data.lmp || ''))[0],
      visits: mine.filter((r) => r.entity === 'visit').sort((a, b) => (b.data.date || '').localeCompare(a.data.date || '')),
      reports: mine.filter((r) => r.entity === 'report').sort((a, b) => (b.data.reportDate || '').localeCompare(a.data.reportDate || '')),
      labResults: mine.filter((r) => r.entity === 'labresult').sort((a, b) => (b.data.resultDate || '').localeCompare(a.data.resultDate || '')),
      followups: mine.filter((r) => r.entity === 'followup' && (r.data.status || 'scheduled') === 'scheduled' && daysFromToday(r.data.date) >= 0)
        .sort((a, b) => (a.data.date || '').localeCompare(b.data.date || '')),
    };
  }, [user.patientId], undefined);

  const preg = data?.pregnancy?.data.status === 'active' ? data.pregnancy : null;
  const weeks = preg ? gestationalWeeks(preg.data.lmp) : null;
  const next = preg ? daysFromToday(preg.data.nextVisitDate) : null;
  const pct = useMemo(() => Math.min(100, ((weeks || 0) / 40) * 100), [weeks]);

  if (data === undefined) return null;
  if (!data.me && !user.patientId) {
    // New account, not yet connected to a record at the health post.
    return (
      <>
        <div className="mb-6">
          <h1 className="font-condensed text-[28px] font-semibold tracking-tight md:text-[34px]">{t('Namaste, {name}', { name: (user.name || '').split(' ')[0] })}</h1>
          <p className="mt-1 text-ink-soft">{t('Your account is ready.')}</p>
        </div>
        <Panel>
          <div className="flex flex-col gap-4 px-6 py-6">
            <div className="flex items-start gap-3">
              <ShieldCheck size={22} className="mt-0.5 flex-none text-pine" />
              <div>
                <b className="text-[17px]">{t('One more step: connect your health record')}</b>
                <p className="mt-1 text-ink-2">{t('Ask your health volunteer (FCHV), health post or doctor for your 8-digit account code, then enter it here. Your record is never connected by name or phone number alone.')}</p>
              </div>
            </div>
            <LinkCodeForm />
            <p className="text-ink-soft">{t('After that, your pregnancy progress, readings, reports and next check-up appear here by themselves. You do not need to sign in again.')}</p>
          </div>
        </Panel>
        <Panel className="mt-5">
          <PanelHead title={t('Go to the health post at once if you have')} />
          <ul className="grid gap-x-6 gap-y-2 px-6 py-4 sm:grid-cols-2">
            {DANGER_SIGNS.map((s) => <li key={s} className="flex items-start gap-2 text-ink-2"><AlertTriangle size={16} className="mt-1 flex-none text-lali" /> {t(s)}</li>)}
          </ul>
        </Panel>
      </>
    );
  }
  if (!data.me) {
    return <Panel><Empty title={t('Your record is on its way')}>{t('Connect to the internet once so your health record can be downloaded to this phone.')}</Empty></Panel>;
  }
  const d = data.me.data;
  const bpHigh = preg && (preg.data.bpSystolic >= 140 || preg.data.bpDiastolic >= 90);

  return (
    <>
      <div className="mb-6">
        <h1 className="font-condensed text-[28px] font-semibold tracking-tight md:text-[34px]">{t('Namaste, {name}', { name: d.name.split(' ')[0] })}</h1>
        <p className="mt-1 text-ink-soft">{t('Your health record from {village}. It is saved on this phone, so you can open it without internet.', { village: d.village })}</p>
      </div>

      {preg ? (
        <section className="mb-5 overflow-hidden rounded-2xl bg-pine text-white">
          <div className="grid gap-5 px-6 py-6 md:grid-cols-[1fr_auto] md:px-8">
            <div>
              <div className="text-white/80">{trimester(weeks)}</div>
              <div className="font-condensed text-[56px] leading-none font-semibold md:text-[72px]">{weeks === null || weeks === undefined ? '–' : t('Week {n}', { n: weeks })}</div>
              <div className="mt-1 text-white/85">{t('of about 40. Your baby is expected around {date}.', { date: formatDate(preg.data.edd) })}</div>
              <div className="relative mt-5 h-3 overflow-hidden rounded-full bg-white/20">
                <div className="absolute inset-y-0 left-0 rounded-full bg-marigold transition-[width] duration-1000" style={{ width: `${pct}%` }} />
                <span className="absolute inset-y-0 left-[32.5%] w-0.5 bg-pine" />
                <span className="absolute inset-y-0 left-[67.5%] w-0.5 bg-pine" />
              </div>
              <div className="mt-1.5 flex justify-between text-xs text-white/70"><span>{t('Week {n}', { n: 1 })}</span><span>{num(13)}</span><span>{num(27)}</span><span>{num(40)}</span></div>
            </div>
            <div className="self-start rounded-xl bg-white/12 px-5 py-4 md:min-w-[230px]">
              <div className="flex items-center gap-2 text-white/85"><CalendarClock size={18} /> {t('Next check-up')}</div>
              <div className="mt-1 font-condensed text-[28px] font-semibold">{formatDate(preg.data.nextVisitDate)}</div>
              <div className="text-sm text-white/85">
                {next == null ? t('Your health volunteer will set the date.') : next < 0 ? t('{n} days ago. Please contact your health volunteer.', { n: -next }) : next === 0 ? t('Today') : next === 1 ? t('In 1 day') : t('In {n} days', { n: next })}
              </div>
            </div>
          </div>
        </section>
      ) : (
        <Panel className="mb-5"><Empty title={t('No active pregnancy recorded')}>{t('Your visits and readings are shown below.')}</Empty></Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <div className="flex flex-col gap-5">
          {preg && (
            <Panel>
              <PanelHead title={t('Your latest readings')} hint={t('Recorded by your health volunteer')} />
              <div className="grid grid-cols-2 sm:grid-cols-4">
                <Reading label={t('Blood pressure')} value={preg.data.bpSystolic ? `${preg.data.bpSystolic}/${preg.data.bpDiastolic}` : null} unit="mmHg" status={preg.data.bpSystolic ? (bpHigh ? 'high' : 'ok') : null} />
                <Reading label={t('Hemoglobin')} value={preg.data.hemoglobin} unit="g/dL" status={preg.data.hemoglobin ? (preg.data.hemoglobin < ANAEMIA_HB ? 'high' : 'ok') : null} />
                <Reading label={t('Weight')} value={preg.data.weightKg} unit="kg" />
                <Reading label={t('Pregnancy number')} value={preg.data.gravida} unit="" />
              </div>
              {(bpHigh || preg.data.hemoglobin < ANAEMIA_HB) && (
                <p className="border-t border-line-soft px-5 py-3.5 text-sm text-ink-2">
                  {t('One of your readings needs another check. Please show this to your health volunteer and keep your next appointment.')}
                </p>
              )}
            </Panel>
          )}

          {(data.reports?.length > 0 || data.labResults?.length > 0) && (
            <Panel className="border-sky/30">
              <PanelHead title={t('From your doctor')} hint={t('{n} reports and lab results', { n: data.reports.length + data.labResults.length })} />
              <div className="flex flex-col gap-4 px-5 py-4 text-[15px]">
                {data.reports.map((report) => (
                  <article key={report.id} className="border-b border-line-soft pb-4 last:border-b-0 last:pb-0">
                    <h3 className="flex items-center gap-1.5 font-semibold"><FileText size={16} className="text-sky" /> {t('Doctor\'s report')} · {formatDate(report.data.reportDate)}</h3>
                    {(report.data.severity === 'critical' || report.data.severity === 'urgent') && (
                      <p className="mt-2 rounded-lg bg-lali-wash px-3.5 py-2.5 font-semibold text-lali-deep">{t('Your doctor wants to see you soon. Please go to the health post or hospital as soon as possible.')}</p>
                    )}
                    <div className="mt-2 flex flex-col gap-2">
                      {[['Laboratory results', 'labResults'], ['Report summary', 'summary'], ['Diagnosis / assessment', 'diagnosis'], ['Medicines', 'medicines'], ['What to do', 'instructions']].map(([label, key]) => report.data[key] && (
                        <div key={key}><b className="block text-ink">{t(label)}</b><span className="whitespace-pre-line text-ink-2">{report.data[key]}</span></div>
                      ))}
                      {report.data.followUpDate && <p><b>{t('Next check-up')}:</b> {formatDate(report.data.followUpDate)}</p>}
                      {report.createdByName && <p className="text-[13px] text-ink-soft">{report.createdByName}</p>}
                    </div>
                  </article>
                ))}
                {data.labResults.map((lab) => (
                  <article key={lab.id} className="border-b border-line-soft pb-4 last:border-b-0 last:pb-0">
                    <h3 className="flex items-center gap-1.5 font-semibold text-sky"><FlaskConical size={16} /> {t('Lab result')}: {lab.data.testName}</h3>
                    <p className="mt-1 text-sm text-ink-soft">{formatDate(lab.data.resultDate)}{lab.data.labName ? ` · ${lab.data.labName}` : ''}{lab.data.sampleId ? ` · ${t('Sample')} #${lab.data.sampleId}` : ''}</p>
                    <p className="mt-1 text-ink-2"><b>{lab.data.result}{lab.data.unit ? ` ${lab.data.unit}` : ''}</b>{lab.data.referenceRange ? ` · ${t('normal')} ${lab.data.referenceRange}` : ''}</p>
                    {lab.data.flag && <Badge className="mt-1" tone={lab.data.flag === 'critical' ? 'lali' : lab.data.flag === 'abnormal' ? 'marigold' : 'pine'}>{t({ normal: 'Normal', abnormal: 'Abnormal', critical: 'Critical' }[lab.data.flag])}</Badge>}
                  </article>
                ))}
              </div>
            </Panel>
          )}

          <PatientDocuments />

          {data.followups?.length > 0 && (
            <Panel className="border-pine/30">
              <PanelHead title={t('Your next follow-up')} />
              <ul>
                {data.followups.map((f) => {
                  const days = daysFromToday(f.data.date);
                  return (
                    <li key={f.id} className="flex items-start gap-3 border-t border-line-soft px-5 py-3.5 first:border-t-0">
                      <CalendarClock size={20} className="mt-0.5 flex-none text-pine" />
                      <div>
                        <b className="font-condensed text-xl">{formatDate(f.data.date)}{f.data.time ? `, ${f.data.time}` : ''}</b>
                        <span className="ml-2 text-sm text-ink-soft">{days === 0 ? t('Today') : days === 1 ? t('In 1 day') : t('In {n} days', { n: days })}</span>
                        <p className="text-ink-2">{f.data.reason}</p>
                        {f.data.instructions && <p className="text-sm text-ink-soft">{f.data.instructions}</p>}
                        {f.data.assignedDoctorName && <p className="text-sm text-ink-soft">{t('Doctor: {name}', { name: f.data.assignedDoctorName })}</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}

          <Panel>
            <PanelHead title={t('Your visits')} hint={t('{n} recorded', { n: data.visits.length })} />
            {data.visits.length === 0 ? <Empty title={t('No visits yet')} /> : (
              <ol className="px-5 pb-1.5">
                {data.visits.map((v) => (
                  <li key={v.id} className="relative ml-1.5 border-l-2 border-line-soft py-3.5 pl-6.5 before:absolute before:top-[18px] before:-left-[7px] before:size-3 before:rounded-full before:border-2 before:border-pine before:bg-surface">
                    <div className="text-[13px] text-ink-soft">{formatDate(v.data.date)}</div>
                    <div className="font-semibold">{v.data.type === 'ANC' ? t('Pregnancy check-up') : v.data.type === 'immunization' ? t('Vaccination') : t('Health visit')}</div>
                    <div className="text-sm text-ink-2">
                      {[v.data.bpSystolic && `${t('Blood pressure')} ${v.data.bpSystolic}/${v.data.bpDiastolic}`, v.data.hemoglobin && `${t('Hemoglobin')} ${v.data.hemoglobin}`, v.data.findings].filter(Boolean).join('. ')}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="flex flex-col gap-5">
          <Panel className="border-lali/30">
            <div className="flex items-center gap-2.5 rounded-t-[10px] bg-lali-wash px-5 py-3.5 font-semibold text-lali-deep">
              <AlertTriangle size={18} /> {t('Go to the health post at once if you have')}
            </div>
            <ul className="px-5 py-3">
              {DANGER_SIGNS.map((s) => (
                <li key={s} className="flex items-start gap-2.5 py-1.5 text-[15px]"><span className="mt-2 size-1.5 flex-none rounded-full bg-lali" />{t(s)}</li>
              ))}
            </ul>
          </Panel>
          <Panel>
            <div className="flex items-start gap-3 px-5 py-4 text-sm text-ink-2">
              <ShieldCheck size={20} className="mt-0.5 flex-none text-pine" />
              <p>{t('Only you, your health volunteer and the health post doctor can see this record. If something looks wrong, tell your health volunteer at the next visit.')}</p>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

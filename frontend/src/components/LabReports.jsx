// Lab reports: the doctor uploads the laboratory's report (PDF or photo) for a patient and
// sends it to the patient's own account; the patient views and downloads it.
// Files live on the server and are fetched with the user's sign-in (never a public link),
// so these screens need a connection. See backend/src/services/labReportService.js.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, Eye, FileText, FlaskConical, ImageIcon, Plus, RotateCcw, Send, Trash2, Upload, X } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Drawer, Empty, Field, Input, Panel, PanelHead, Select, SkeletonRows, Textarea, cx } from './ui.jsx';
import { bytes, formatDate, formatDateTime, today } from '../utils/format.js';
import { t, tMsg } from '../i18n/index.jsx';

export const MAX_REPORT_BYTES = 10 * 1024 * 1024;

const STATUS = {
  uploaded: { label: 'Uploaded', tone: 'marigold' },
  sent: { label: 'Sent', tone: 'sky' },
  viewed: { label: 'Viewed', tone: 'pine' },
  downloaded: { label: 'Downloaded', tone: 'pine' },
};
export const STATUS_OPTIONS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));

export function LabStatusBadge({ status, patientView = false }) {
  if (patientView && status === 'sent') return <Badge tone="lali">{t('New')}</Badge>;
  const s = STATUS[status] || STATUS.uploaded;
  return <Badge tone={s.tone}>{t(s.label)}</Badge>;
}

/** The question asked before a lab report is deleted. */
export const confirmDeleteText = (r) => (r.status === 'uploaded'
  ? t('Delete the lab report "{title}"?', { title: r.title })
  : t('Delete the lab report "{title}"? It was sent to the patient and will also disappear from their account.', { title: r.title }));

/** Error text for the user: offline, or the server's message. */
export const errorText = (e) => (e?.offline ? t('This needs an internet connection. Try again when you are online.') : tMsg(e?.message || ''));

/** Save a Blob as a file on the phone or computer. */
export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The real type of a file from its first bytes (same check as the server). */
async function sniff(file) {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

const readBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = () => reject(new Error('The file could not be read. Choose it again.'));
  r.readAsDataURL(file);
});

/**
 * Full-screen preview of a report (PDF in a frame, photos as images) with a download button.
 * `load` returns the file as a Blob; `onDownload` saves it.
 */
export function ReportViewer({ report, load, onDownload, onClose }) {
  const [state, setState] = useState({ url: null, error: '', loading: true });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let url = null;
    let active = true;
    setState({ url: null, error: '', loading: true });
    load()
      .then((blob) => { if (!active) return; url = URL.createObjectURL(blob); setState({ url, error: '', loading: false }); })
      .catch((e) => { if (active) setState({ url: null, error: errorText(e), loading: false }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [report.id, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Capture phase: Escape closes only this preview, not the upload form behind it.
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const download = async () => {
    setBusy(true);
    try { await onDownload(); } finally { setBusy(false); }
  };
  const isPdf = report.fileType === 'application/pdf';
  // Rendered at the end of <body>: panels animate with a transform, which would otherwise
  // trap this full-screen layer inside the panel.
  return createPortal(
    <>
      <div className="fixed inset-0 z-[70] bg-night/60 backdrop-blur-[2px]" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={report.title}
        className="fixed inset-2 z-[71] flex animate-pop flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl sm:inset-6 lg:inset-x-[max(1.5rem,calc(50%-34rem))]">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
          <span className="grid size-9 flex-none place-items-center rounded-lg bg-sky-wash text-sky">{isPdf ? <FileText size={18} /> : <ImageIcon size={18} />}</span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold">{report.title}</h2>
            <p className="truncate text-[13px] text-ink-soft">{[report.testType, report.laboratoryName, report.reportDate && formatDate(report.reportDate)].filter(Boolean).join(' · ')}</p>
          </div>
          <Button size="sm" onClick={download} disabled={busy}><Download size={14} /> {busy ? t('Downloading…') : t('Download')}</Button>
          <button type="button" onClick={onClose} aria-label={t('Close')}
            className="grid size-9 cursor-pointer place-items-center rounded-lg border border-line bg-surface hover:border-ink-soft"><X size={18} /></button>
        </div>
        <div className="relative flex-1 overflow-auto bg-line-soft/60">
          {state.loading && <div className="grid h-full place-items-center text-ink-soft">{t('Loading the report…')}</div>}
          {state.error && (
            <Empty title={t('Unable to open the report.')} action={<Button size="sm" variant="ghost" onClick={() => setAttempt((n) => n + 1)}><RotateCcw size={14} /> {t('Try again')}</Button>}>
              {state.error}
            </Empty>
          )}
          {state.url && (isPdf
            ? <iframe src={state.url} title={report.title} className="h-full min-h-[60vh] w-full border-0 bg-white" />
            : <img src={state.url} alt={report.title} className="mx-auto max-h-full max-w-full object-contain p-3" />)}
        </div>
        {state.url && isPdf && (
          <p className="border-t border-line-soft px-5 py-2.5 text-[13px] text-ink-soft">
            {t('If the preview stays blank on your phone, use Download or')} <a href={state.url} target="_blank" rel="noreferrer" className="font-semibold text-pine">{t('open it in a new tab')}</a>.
          </p>
        )}
      </div>
    </>,
    document.body,
  );
}

/** Upload form for one patient; after a successful upload it offers "Send to patient". */
export function LabReportForm({ patient, account, onClose, onChanged }) {
  const toast = useToast();
  const sync = useSync();
  const [v, setV] = useState({ title: '', testType: '', laboratoryName: '', sampleCollectionDate: '', reportDate: today(), healthWorkerId: '', remarks: '' });
  const [file, setFile] = useState(null); // { file, type, url }
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
  const [uploaded, setUploaded] = useState(null);
  const [sending, setSending] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [workers, setWorkers] = useState([]);
  const input = useRef(null);
  const busy = progress !== null;
  useEffect(() => { api.patientHealthWorkers(patient.id).then((r) => setWorkers(r.workers)).catch(() => {}); }, [patient.id]);
  useEffect(() => () => { if (file?.url) URL.revokeObjectURL(file.url); }, [file]);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: '' }); };

  const choose = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setErrors({ ...errors, file: '' });
    if (!f.size) { setErrors({ ...errors, file: t('The file is empty.') }); return; }
    if (f.size > MAX_REPORT_BYTES) { setErrors({ ...errors, file: t('The file is too large. Lab reports must be 10 MB or smaller.') }); return; }
    const type = await sniff(f);
    if (!type) { setErrors({ ...errors, file: t('This file type is not supported. Upload a PDF, JPG or PNG file.') }); return; }
    setFile({ file: f, type, url: URL.createObjectURL(f) });
    if (!v.title) setV((x) => ({ ...x, title: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 200) }));
  };

  const validate = () => {
    const e = {};
    if (!v.title.trim()) e.title = t('Report title is required.');
    if (!file) e.file = t('Choose the lab report file to upload.');
    const now = today();
    if (v.reportDate && v.reportDate > now) e.reportDate = t('Report date cannot be in the future.');
    if (v.sampleCollectionDate && v.sampleCollectionDate > now) e.sampleCollectionDate = t('Sample collection date cannot be in the future.');
    if (v.sampleCollectionDate && v.reportDate && v.sampleCollectionDate > v.reportDate) e.sampleCollectionDate = t('The sample collection date cannot be after the report date.');
    setErrors(e);
    return !Object.keys(e).length;
  };

  const submit = async (e) => {
    e?.preventDefault();
    if (busy || uploaded || !validate()) return;
    setError('');
    setProgress(0);
    try {
      const dataBase64 = await readBase64(file.file);
      const r = await api.uploadLabReport(patient.id, { ...v, fileName: file.file.name, fileType: file.type, dataBase64 }, setProgress);
      setUploaded(r.report);
      toast(t('Lab report uploaded. Check it, then send it to the patient.'));
      onChanged?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProgress(null);
    }
  };

  const send = async () => {
    if (sending) return;
    setSending(true);
    setError('');
    try {
      const r = await api.sendLabReport(uploaded.id);
      setUploaded(r.report);
      toast(r.already ? t('This report was already sent to the patient.') : t('Report sent successfully.'));
      onChanged?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSending(false);
    }
  };

  const linked = account?.status === 'linked';
  const footer = uploaded ? (
    <>
      <Button variant="ghost" onClick={onClose}>{uploaded.status === 'uploaded' ? t('Send later') : t('Done')}</Button>
      {uploaded.status === 'uploaded' && (
        <Button variant="electric" onClick={send} disabled={sending || sync.isOffline}><Send size={16} /> {sending ? t('Sending…') : t('Send to patient')}</Button>
      )}
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={onClose} disabled={busy}>{t('Cancel')}</Button>
      <Button type="submit" form="lab-report-form" disabled={busy || sync.isOffline}><Upload size={16} /> {busy ? t('Uploading… {n}%', { n: Math.round(progress * 100) }) : t('Upload report')}</Button>
    </>
  );

  return (
    createPortal(<Drawer title={t('Add lab report')} onClose={() => { if (!busy) onClose(); }} footer={footer}>
      <div className="mb-4 rounded-xl border border-line-soft bg-paper/60 px-4 py-3 text-sm">
        <div className="text-[13px] text-ink-soft">{t('Patient')}</div>
        <b className="text-[15px]">{patient.data.name}</b>
        <span className="ml-2 font-mono text-[13px] text-ink-soft">{String(patient.id).slice(0, 8).toUpperCase()}</span>
        <div className="text-ink-soft">{[patient.data.age != null && t('{n} years', { n: patient.data.age }), patient.data.sex && t({ female: 'Female', male: 'Male', other: 'Other' }[patient.data.sex] || patient.data.sex), patient.data.village].filter(Boolean).join(', ')}</div>
      </div>

      {sync.isOffline && <p role="alert" className="mb-4 rounded-md bg-marigold-wash px-3 py-2 text-sm text-marigold-deep">{t('Uploading a lab report needs an internet connection.')}</p>}
      {error && <p role="alert" className="mb-4 rounded-md bg-lali-wash px-3 py-2 text-sm text-lali-deep">{error}</p>}

      {uploaded ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl border border-pine/30 bg-pine-wash/50 px-4 py-3.5">
            <CheckCircle2 size={22} className="mt-0.5 flex-none text-pine" />
            <div className="min-w-0">
              <b>{uploaded.status === 'uploaded' ? t('Uploaded. Not sent to the patient yet.') : t('Report sent successfully.')}</b>
              <p className="text-sm text-ink-2">
                {uploaded.status === 'uploaded'
                  ? t('Check the patient and the file, then press Send to patient. Only then can the patient see it.')
                  : t('{name} can now view and download it in their account, and was notified.', { name: patient.data.name })}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-[130px_1fr] gap-y-1.5 text-sm">
            <dt className="text-ink-soft">{t('Report title')}</dt><dd className="font-semibold">{uploaded.title}</dd>
            {uploaded.testType && <><dt className="text-ink-soft">{t('Test name')}</dt><dd>{uploaded.testType}</dd></>}
            {uploaded.laboratoryName && <><dt className="text-ink-soft">{t('Laboratory')}</dt><dd>{uploaded.laboratoryName}</dd></>}
            <dt className="text-ink-soft">{t('File')}</dt><dd className="break-all">{uploaded.fileName} · {bytes(uploaded.fileSize)}</dd>
            <dt className="text-ink-soft">{t('Status')}</dt><dd><LabStatusBadge status={uploaded.status} /></dd>
          </dl>
          {file && <Button variant="ghost" size="sm" className="self-start" onClick={() => setPreviewOpen(true)}><Eye size={14} /> {t('Preview file')}</Button>}
          {uploaded.status === 'uploaded' && account && !linked && (
            <p className="rounded-md bg-marigold-wash px-3 py-2 text-sm text-marigold-deep">{t('The patient has not created an account yet. Give them an account code first; the report can be sent once their account is linked. It stays saved here until then.')}</p>
          )}
        </div>
      ) : (
        <form id="lab-report-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div>
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{t('Lab report file')} *</span>
            {file ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line px-3.5 py-3">
                {file.type === 'application/pdf' ? <FileText size={20} className="flex-none text-sky" /> : <ImageIcon size={20} className="flex-none text-sky" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{file.file.name}</div>
                  <div className="text-[13px] text-ink-soft">{bytes(file.file.size)} · {file.type === 'application/pdf' ? 'PDF' : file.type === 'image/png' ? 'PNG' : 'JPG'}</div>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={() => setPreviewOpen(true)}><Eye size={14} /> {t('Preview')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => input.current?.click()} disabled={busy}>{t('Change')}</Button>
              </div>
            ) : (
              <button type="button" onClick={() => input.current?.click()}
                className={cx('flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors hover:border-pine hover:bg-pine-wash/30', errors.file ? 'border-lali' : 'border-line')}>
                <Upload size={22} className="text-pine" />
                <b>{t('Choose the lab report')}</b>
                <span className="text-[13px] text-ink-soft">{t('PDF, JPG or PNG, up to 10 MB')}</span>
              </button>
            )}
            <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" className="sr-only" onChange={choose} tabIndex={-1} />
            {errors.file && <p className="mt-1 text-[13px] text-lali-deep">{errors.file}</p>}
            {busy && (
              <div className="mt-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                <div className="h-2 overflow-hidden rounded-full bg-line-soft"><div className="h-full rounded-full bg-pine transition-[width]" style={{ width: `${Math.max(3, progress * 100)}%` }} /></div>
                <p className="mt-1 text-[13px] text-ink-soft">{progress < 1 ? t('Uploading… {n}%', { n: Math.round(progress * 100) }) : t('Saving securely…')}</p>
              </div>
            )}
          </div>
          <Field label={`${t('Report title')} *`} note={errors.title}>
            <Input value={v.title} onChange={set('title')} maxLength={200} placeholder={t('e.g. Complete blood count')} aria-invalid={Boolean(errors.title)} className={errors.title ? 'border-lali' : ''} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Test name')}><Input value={v.testType} onChange={set('testType')} maxLength={200} placeholder={t('e.g. CBC, blood sugar')} /></Field>
            <Field label={t('Laboratory name')}><Input value={v.laboratoryName} onChange={set('laboratoryName')} maxLength={200} /></Field>
            <Field label={t('Sample collection date')} note={errors.sampleCollectionDate}><Input type="date" max={today()} value={v.sampleCollectionDate} onChange={set('sampleCollectionDate')} /></Field>
            <Field label={t('Report date')} note={errors.reportDate}><Input type="date" max={today()} value={v.reportDate} onChange={set('reportDate')} /></Field>
          </div>
          <Field label={t('Sample collected by')}>
            <Select value={v.healthWorkerId} onChange={set('healthWorkerId')}>
              <option value="">{t('Not recorded')}</option>
              {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <Field label={t("Doctor's remarks (optional)")} note={t('The patient sees these remarks with the report.')}>
            <Textarea value={v.remarks} onChange={set('remarks')} maxLength={2000} />
          </Field>
        </form>
      )}
      {previewOpen && file && (
        <ReportViewer report={{ id: 'local', title: file.file.name, fileType: file.type }} load={async () => file.file}
          onDownload={async () => saveBlob(file.file, file.file.name)} onClose={() => setPreviewOpen(false)} />
      )}
    </Drawer>, document.body)
  );
}

/** One report row for staff: details, status, view, download and send. */
export function StaffReportRow({ r, account, onChanged, showPatient = false }) {
  const toast = useToast();
  const sync = useSync();
  const [sending, setSending] = useState(false);
  const [viewing, setViewing] = useState(false);
  const download = async () => {
    try { saveBlob(await api.labReportFile(r.id, { download: true }), r.fileName); } catch (e) { toast(errorText(e), 'bad'); }
  };
  const send = async () => {
    if (sending) return;
    setSending(true);
    try {
      const res = await api.sendLabReport(r.id);
      toast(res.already ? t('This report was already sent to the patient.') : t('Report sent successfully.'));
      onChanged?.();
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally { setSending(false); }
  };
  const [deleting, setDeleting] = useState(false);
  const remove = async () => {
    if (deleting || !window.confirm(confirmDeleteText(r))) return;
    setDeleting(true);
    try {
      await api.deleteLabReport(r.id);
      toast(t('Lab report deleted.'));
      onChanged?.();
    } catch (e) {
      toast(errorText(e), 'bad');
      setDeleting(false);
    }
  };
  const linkedKnown = account !== undefined;
  const linked = account?.status === 'linked';
  return (
    <li className="border-t border-line-soft px-5 py-3.5 first:border-t-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <FlaskConical size={17} className="mt-0.5 flex-none text-sky" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><b className="break-words">{r.title}</b><LabStatusBadge status={r.status} /></div>
          {showPatient && <div className="text-sm text-ink-2">{r.patientName || t('Unknown patient')} · <span className="font-mono text-[12px]">{String(r.patientId).slice(0, 8).toUpperCase()}</span></div>}
          <div className="text-[13px] text-ink-soft">
            {[r.testType, r.laboratoryName, r.reportDate && t('Report {date}', { date: formatDate(r.reportDate) }), t('Uploaded {date}', { date: formatDateTime(r.uploadedAt) })].filter(Boolean).join(' · ')}
          </div>
          <div className="text-[13px] text-ink-soft">
            {[r.doctorName && t('By {name}', { name: r.doctorName }), r.healthWorkerName && t('Sample by {name}', { name: r.healthWorkerName }),
              r.sentAt && t('Sent {date}', { date: formatDateTime(r.sentAt) }), r.viewedAt && t('Viewed {date}', { date: formatDateTime(r.viewedAt) }),
              r.downloadedAt && t('Downloaded {date}', { date: formatDateTime(r.downloadedAt) })].filter(Boolean).join(' · ')}
          </div>
          {r.remarks && <p className="mt-1 text-sm whitespace-pre-line text-ink-2">{r.remarks}</p>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-7">
        <Button size="sm" variant="ghost" onClick={() => setViewing(true)} disabled={sync.isOffline}><Eye size={14} /> {t('View')}</Button>
        <Button size="sm" variant="ghost" onClick={download} disabled={sync.isOffline}><Download size={14} /> {t('Download')}</Button>
        {r.status === 'uploaded' && (
          <>
            <Button size="sm" variant="electric" onClick={send} disabled={sending || sync.isOffline || (linkedKnown && account && !linked)}>
              <Send size={14} /> {sending ? t('Sending…') : t('Send to patient')}
            </Button>
            {linkedKnown && account && !linked && <span className="text-[13px] text-ink-soft">{t('The patient has not created an account yet.')}</span>}
          </>
        )}
        <Button size="sm" variant="ghost" className="ml-auto text-lali-deep hover:border-lali" onClick={remove} disabled={deleting || sync.isOffline}>
          <Trash2 size={14} /> {deleting ? t('Deleting…') : t('Delete')}
        </Button>
      </div>
      {viewing && (
        <ReportViewer report={r} load={() => api.labReportFile(r.id)} onDownload={download} onClose={() => setViewing(false)} />
      )}
    </li>
  );
}

/** All lab reports of one patient, with "Add lab report" (doctor's view). */
export function PatientLabReports({ patient, account, refreshKey = 0, onChanged }) {
  const sync = useSync();
  const [state, setState] = useState({ reports: null, error: '', loading: true });
  const [adding, setAdding] = useState(false);
  const [tick, setTick] = useState(0);
  const offlineOnly = Boolean(patient?.localOnly);
  useEffect(() => {
    if (sync.isOffline || offlineOnly) return undefined;
    let active = true;
    setState((s) => ({ ...s, loading: true, error: '' }));
    api.patientLabReports(patient.id)
      .then((r) => active && setState({ reports: r.reports, error: '', loading: false }))
      .catch((e) => active && setState((s) => ({ ...s, error: errorText(e), loading: false })));
    return () => { active = false; };
  }, [patient.id, sync.isOffline, offlineOnly, refreshKey, tick]);
  const changed = () => { setTick((n) => n + 1); onChanged?.(); };
  const reports = state.reports || [];
  return (
    <Panel>
      <PanelHead title={t('Lab reports')} icon={FlaskConical} hint={state.reports ? t('{n} reports', { n: reports.length }) : ''}>
        {!sync.isOffline && !offlineOnly && <Button size="sm" className="ml-2" onClick={() => setAdding(true)}><Plus size={14} /> {t('Add lab report')}</Button>}
      </PanelHead>
      {sync.isOffline ? (
        <Empty title={t('Lab reports need a connection')}>{t('Lab report files are kept securely on the server, not on the phone.')}</Empty>
      ) : offlineOnly ? (
        <Empty title={t('Sync this patient first')}>{t('This patient was registered offline. Lab reports can be added once the record reaches the server.')}</Empty>
      ) : state.loading && !state.reports ? <SkeletonRows rows={2} /> : state.error && !state.reports ? (
        <Empty title={t('Unable to load reports. Please try again.')} action={<Button size="sm" variant="ghost" onClick={() => setTick((n) => n + 1)}><RotateCcw size={14} /> {t('Try again')}</Button>}>{state.error}</Empty>
      ) : reports.length === 0 ? (
        <Empty title={t('No lab reports yet')} action={<Button size="sm" onClick={() => setAdding(true)}><Upload size={14} /> {t('Add lab report')}</Button>}>
          {t('When the laboratory returns a result, upload the PDF or a photo of it here and send it to the patient.')}
        </Empty>
      ) : (
        <ul>{reports.map((r) => <StaffReportRow key={r.id} r={r} account={account} onChanged={changed} />)}</ul>
      )}
      {adding && <LabReportForm patient={patient} account={account} onClose={() => setAdding(false)} onChanged={changed} />}
    </Panel>
  );
}

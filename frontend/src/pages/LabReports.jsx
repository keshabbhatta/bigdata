// Doctor's lab reports: find the patient, check it is the right person, upload the
// laboratory's report and send it to the patient's account. Below: every lab report in the
// doctor's area with its delivery status, filtered by patient, date and status.
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Eye, RotateCcw, Search, Trash2, UserRound, X } from 'lucide-react';
import { usePatients } from '../hooks/useRecords.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAccountStatus } from '../components/AccountPanel.jsx';
import { PatientLabReports, LabStatusBadge, ReportViewer, STATUS_OPTIONS, confirmDeleteText, errorText, saveBlob } from '../components/LabReports.jsx';
import { Avatar, Badge, Button, Empty, Field, Input, PageHead, Panel, PanelHead, Select, SkeletonRows, Table } from '../components/ui.jsx';
import { api } from '../services/api.js';
import { formatDate, formatDateTime, wardName } from '../utils/format.js';
import { t } from '../i18n/index.jsx';

const SEX = { female: 'Female', male: 'Male', other: 'Other' };
const shortId = (id) => String(id).slice(0, 8).toUpperCase();

function PatientPicker({ patients, onPick }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!term) return [];
    return (patients || []).filter((p) => !p.data.mergedInto && [p.data.name, p.data.village, p.data.household, p.id, p.data.phone]
      .some((x) => String(x || '').toLowerCase().includes(term))).slice(0, 8);
  }, [patients, term]);
  return (
    <div>
      <label htmlFor="lab-patient-search" className="mb-1.5 block text-[13px] font-semibold text-ink-2">{t('Find the patient')}</label>
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft" />
        <Input id="lab-patient-search" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" autoComplete="off"
          placeholder={t('Name, village, household or patient ID')} />
      </div>
      {term && (
        <ul className="mt-2 overflow-hidden rounded-xl border border-line">
          {matches.length === 0 ? <li className="px-4 py-3 text-sm text-ink-soft">{t('No patient matches “{q}”.', { q })}</li> : matches.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => { onPick(p); setQ(''); }}
                className="flex w-full cursor-pointer items-center gap-3 border-t border-line-soft px-4 py-2.5 text-left first:border-t-0 hover:bg-paper">
                <Avatar name={p.data.name} seed={p.data.village} />
                <span className="min-w-0 flex-1">
                  <b className="block truncate">{p.data.name}</b>
                  <span className="text-[13px] text-ink-soft">{[p.data.age != null && t('{n} years', { n: p.data.age }), SEX[p.data.sex] && t(SEX[p.data.sex]), p.data.village].filter(Boolean).join(', ')} · <span className="font-mono">{shortId(p.id)}</span></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PatientSummary({ patient, account, onClear }) {
  const d = patient.data;
  return (
    <Panel>
      <div className="flex flex-wrap items-start gap-4 px-5 py-4">
        <Avatar name={d.name} seed={d.village} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="font-condensed text-2xl font-semibold">{d.name}</h2>
          <p className="text-[13px] text-ink-soft">{t('Patient ID')}: <span className="font-mono font-semibold text-ink-2 select-all" title={patient.id}>{shortId(patient.id)}</span></p>
          <p className="text-ink-soft">{[d.age != null && t('{n} years', { n: d.age }), SEX[d.sex] ? t(SEX[d.sex]) : d.sex, d.village, wardName(patient.ward)].filter(Boolean).join(', ')}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {account?.status === 'linked' ? <Badge tone="pine">{t('Has an account')}</Badge> : account ? <Badge tone="marigold">{t('No account yet')}</Badge> : null}
            {d.assignedDoctorName && <Badge tone="sky"><UserRound size={12} /> {d.assignedDoctorName}</Badge>}
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" as={Link} to={`/patients/${patient.id}`}>{t('Open profile')}</Button>
          <Button size="sm" variant="ghost" onClick={onClear} aria-label={t('Choose another patient')}><X size={14} /></Button>
        </div>
      </div>
      <dl className="grid gap-x-4 gap-y-1 border-t border-line-soft px-5 py-3 text-sm sm:grid-cols-[150px_1fr]">
        {[['Blood group', d.bloodGroup], ['Allergies', d.allergies], ['Chronic conditions', d.chronicConditions], ['Phone', d.phone]].map(([k, val]) => (
          <div key={k} className="contents"><dt className="text-ink-soft">{t(k)}</dt><dd className="mb-1 font-medium sm:mb-0">{val || '–'}</dd></div>
        ))}
      </dl>
    </Panel>
  );
}

function History({ patients, refreshKey, onChanged }) {
  const sync = useSync();
  const toast = useToast();
  const [f, setF] = useState({ patientId: '', status: '', from: '', to: '' });
  const [state, setState] = useState({ reports: null, error: '', loading: true });
  const [tick, setTick] = useState(0);
  const [viewing, setViewing] = useState(null);
  useEffect(() => {
    if (sync.isOffline) return undefined;
    let active = true;
    setState((s) => ({ ...s, loading: true, error: '' }));
    api.labReports(f)
      .then((r) => active && setState({ reports: r.reports, error: '', loading: false }))
      .catch((e) => active && setState((s) => ({ ...s, error: errorText(e), loading: false })));
    return () => { active = false; };
  }, [f, sync.isOffline, refreshKey, tick]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const withReports = useMemo(() => {
    const ids = new Set((state.reports || []).map((r) => r.patientId));
    if (f.patientId) ids.add(f.patientId);
    return (patients || []).filter((p) => ids.has(p.id));
  }, [patients, state.reports, f.patientId]);
  const download = async (r) => {
    try { saveBlob(await api.labReportFile(r.id, { download: true }), r.fileName); } catch (e) { toast(errorText(e), 'bad'); }
  };
  const remove = async (r) => {
    if (!window.confirm(confirmDeleteText(r))) return;
    try {
      await api.deleteLabReport(r.id);
      setState((s) => ({ ...s, reports: (s.reports || []).filter((x) => x.id !== r.id) }));
      toast(t('Lab report deleted.'));
      onChanged?.();
    } catch (e) { toast(errorText(e), 'bad'); }
  };
  const reports = state.reports || [];
  const filtered = f.patientId || f.status || f.from || f.to;

  return (
    <Panel>
      <PanelHead title={t('Report history')} hint={state.reports ? t('{n} reports', { n: reports.length }) : ''} />
      <div className="grid gap-3 border-b border-line-soft px-5 py-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-end">
        <Field label={t('Patient')}>
          <Select value={f.patientId} onChange={set('patientId')}>
            <option value="">{t('All patients')}</option>
            {withReports.map((p) => <option key={p.id} value={p.id}>{p.data.name} ({shortId(p.id)})</option>)}
          </Select>
        </Field>
        <Field label={t('Status')}>
          <Select value={f.status} onChange={set('status')}>
            <option value="">{t('Any status')}</option>
            {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
          </Select>
        </Field>
        <Field label={t('Report date from')}><Input type="date" value={f.from} max={f.to || undefined} onChange={set('from')} /></Field>
        <Field label={t('Report date to')}><Input type="date" value={f.to} min={f.from || undefined} onChange={set('to')} /></Field>
        {filtered && <Button variant="ghost" onClick={() => setF({ patientId: '', status: '', from: '', to: '' })}>{t('Clear')}</Button>}
      </div>
      {sync.isOffline ? (
        <Empty title={t('Lab reports need a connection')}>{t('Lab report files are kept securely on the server, not on the phone.')}</Empty>
      ) : state.loading && !state.reports ? <SkeletonRows rows={4} /> : state.error && !state.reports ? (
        <Empty title={t('Unable to load reports. Please try again.')} action={<Button size="sm" variant="ghost" onClick={() => setTick((n) => n + 1)}><RotateCcw size={14} /> {t('Try again')}</Button>}>{state.error}</Empty>
      ) : reports.length === 0 ? (
        <Empty title={filtered ? t('No lab reports match these filters.') : t('No lab reports yet')}>{filtered ? null : t('Find a patient above to upload the first one.')}</Empty>
      ) : (
        <>
          {/* Phones: cards. Wider screens: a table. */}
          <ul className="md:hidden">
            {reports.map((r) => (
              <li key={r.id} className="border-t border-line-soft px-5 py-3.5 first:border-t-0">
                <div className="flex flex-wrap items-center gap-2"><b>{r.title}</b><LabStatusBadge status={r.status} /></div>
                <div className="text-sm text-ink-2">{r.patientName || t('Unknown patient')} · <span className="font-mono text-[12px]">{shortId(r.patientId)}</span></div>
                <div className="text-[13px] text-ink-soft">{[r.testType, r.reportDate && t('Report {date}', { date: formatDate(r.reportDate) }), t('Uploaded {date}', { date: formatDateTime(r.uploadedAt) })].filter(Boolean).join(' · ')}</div>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setViewing(r)}><Eye size={14} /> {t('View')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => download(r)}><Download size={14} /> {t('Download')}</Button>
                  <Button size="sm" variant="ghost" className="text-lali-deep" onClick={() => remove(r)}><Trash2 size={14} /> {t('Delete')}</Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <Table head={[t('Patient'), t('Report title'), t('Test name'), t('Report date'), t('Uploaded'), t('Status'), '']}>
              {reports.map((r) => (
                <tr key={r.id} className="hover:[&_td]:bg-paper/60">
                  <td>
                    <Link to={`/patients/${r.patientId}`} className="font-semibold text-ink no-underline hover:text-pine">{r.patientName || t('Unknown patient')}</Link>
                    <div className="font-mono text-[12px] text-ink-soft">{shortId(r.patientId)}</div>
                  </td>
                  <td className="font-semibold">{r.title}</td>
                  <td className="text-ink-2">{r.testType || '–'}</td>
                  <td className="whitespace-nowrap">{formatDate(r.reportDate)}</td>
                  <td className="whitespace-nowrap text-ink-2">{formatDateTime(r.uploadedAt)}</td>
                  <td><LabStatusBadge status={r.status} /></td>
                  <td>
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setViewing(r)} aria-label={t('View')}><Eye size={14} /></Button>
                      <Button size="sm" variant="ghost" onClick={() => download(r)} aria-label={t('Download')}><Download size={14} /></Button>
                      <Button size="sm" variant="ghost" className="text-lali-deep hover:border-lali" onClick={() => remove(r)} aria-label={t('Delete')} title={t('Delete')}><Trash2 size={14} /></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        </>
      )}
      {viewing && <ReportViewer report={viewing} load={() => api.labReportFile(viewing.id)} onDownload={() => download(viewing)} onClose={() => { setViewing(null); onChanged?.(); }} />}
    </Panel>
  );
}

export function LabReports() {
  const patients = usePatients();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('patient');
  const selected = (patients || []).find((p) => p.id === selectedId) || null;
  const [account] = useAccountStatus(selected);
  const [refresh, setRefresh] = useState(0);
  const pick = (p) => setParams(p ? { patient: p.id } : {});

  return (
    <>
      <PageHead title={t('Lab reports')} subtitle={t('Upload the laboratory report for a patient, check it, and send it securely to the patient\'s own account.')} />
      <div className="grid gap-5 lg:grid-cols-[1fr_1.35fr]">
        <div className="flex flex-col gap-5">
          <Panel>
            <PanelHead title={t('1. Choose the patient')} />
            <div className="px-5 py-4">
              {patients === undefined ? <SkeletonRows rows={1} /> : <PatientPicker patients={patients} onPick={pick} />}
              {!selected && <p className="mt-3 text-sm text-ink-soft">{t('Check the name, age and patient ID before you upload, so the report goes to the right person.')}</p>}
            </div>
          </Panel>
          {selected && <PatientSummary patient={selected} account={account} onClear={() => pick(null)} />}
        </div>
        <div>
          {selected
            ? <PatientLabReports patient={selected} account={account} refreshKey={refresh} onChanged={() => setRefresh((n) => n + 1)} />
            : <Panel><Empty title={t('2. Upload and send')}>{t('Choose a patient to see their lab reports and add a new one.')}</Empty></Panel>}
        </div>
      </div>
      <div className="mt-5"><History patients={patients} refreshKey={refresh} onChanged={() => setRefresh((n) => n + 1)} /></div>
    </>
  );
}

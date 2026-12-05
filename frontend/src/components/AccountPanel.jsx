// Whether this patient has their own Sewika account, and a one-time code to link one.
// The code is shown to the health worker or doctor, who gives it to the patient in
// person. A record is never linked by name or phone number alone.
// Until the patient's account is linked, a doctor cannot send them reports.
import { useEffect, useState } from 'react';
import { KeyRound, UserCheck, UserX } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Panel, PanelHead } from './ui.jsx';
import { formatDate, formatDateTime } from '../utils/format.js';
import { t, tMsg } from '../i18n/index.jsx';

/** The patient's account status (null while unknown or offline) and a function to reload it. */
export function useAccountStatus(patient) {
  const sync = useSync();
  const [status, setStatus] = useState(null);
  const id = patient?.id;
  const local = Boolean(patient?.localOnly);
  const load = () => (id && !local ? api.accountStatus(id).then(setStatus).catch(() => {}) : Promise.resolve());
  useEffect(() => { setStatus(null); }, [id]);
  useEffect(() => { if (!sync.isOffline) load(); }, [id, local, sync.isOffline]); // eslint-disable-line react-hooks/exhaustive-deps
  return [status, load];
}

export function AccountPanel({ patient, status, reload }) {
  const sync = useSync();
  const toast = useToast();
  const [issued, setIssued] = useState(null);
  const [busy, setBusy] = useState(false);

  const issue = async () => {
    setBusy(true);
    try {
      setIssued(await api.issueLinkCode(patient.id, false));
      reload();
    } catch (e) {
      toast(e.offline ? t('This needs an internet connection.') : tMsg(e.message), 'bad');
    } finally { setBusy(false); }
  };

  const head = <PanelHead title={t('Patient account')} />;
  if (patient.localOnly) return <Panel>{head}<p className="px-5 py-4 text-sm text-ink-soft">{t('Available after this patient has synced.')}</p></Panel>;
  if (!status) return <Panel>{head}<p className="px-5 py-4 text-sm text-ink-soft">{sync.isOffline ? t('Account status needs an internet connection.') : t('Loading…')}</p></Panel>;

  if (status.status === 'linked') {
    return (
      <Panel>
        {head}
        <div className="flex items-start gap-3 px-5 py-4">
          <UserCheck size={20} className="mt-0.5 flex-none text-pine" />
          <div>
            <Badge tone="pine">{t('Patient account linked')}</Badge>
            <p className="mt-1 text-sm text-ink-2">{t('Doctors can send reports to this patient. The patient sees their examinations, sent reports and follow-ups in the app.')}</p>
            {status.since && <p className="text-[13px] text-ink-soft">{t('Account created {date}', { date: formatDate(status.since) })}</p>}
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      {head}
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex items-start gap-3">
          <UserX size={20} className="mt-0.5 flex-none text-ink-soft" />
          <div>
            <Badge tone="neutral">{t('Patient account not registered')}</Badge>
            <p className="mt-1 text-sm text-ink-2">{t('Reports can be sent to the patient once they create an account and enter the code below. Every examination and report is kept here until then.')}</p>
            {status.status === 'code_issued' && !issued && (
              <p className="mt-1 text-[13px] text-ink-soft">{t('A code was given on {date} and has not been used yet. It works until {until}.', { date: formatDate(status.codeCreatedAt), until: formatDate(status.codeExpiresAt) })}</p>
            )}
          </div>
        </div>
        {issued ? (
          <div className="rounded-lg border border-pine/30 bg-pine-wash/40 px-4 py-3">
            <div className="text-[13px] text-ink-soft">{t('Account code for this patient')}</div>
            <div className="font-condensed text-[34px] font-semibold tracking-[0.12em] select-all">{issued.code}</div>
            <div className="text-[13px] text-ink-soft">{t('Works once, until {date}. Any earlier code no longer works.', { date: formatDateTime(issued.expiresAt) })}</div>
            <p className="mt-1.5 text-[13px] text-ink-2">{t('Write it down for the patient. They sign up in Sewika and enter this code on their home screen.')}</p>
          </div>
        ) : (
          <Button size="sm" className="self-start" onClick={issue} disabled={busy || sync.isOffline}>
            <KeyRound size={15} /> {busy ? t('Creating…') : status.status === 'code_issued' ? t('Create a new code') : t('Create account code')}
          </Button>
        )}
      </div>
    </Panel>
  );
}

// A doctor sends a short SMS to the patient: start from a ready-made text for the
// patient's condition, edit it, and send. Every message is kept with its status.
// Needs a connection (SMS leaves from the server) and the patient's consent.
import { useEffect, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Empty, Panel, PanelHead, Textarea, Segmented } from './ui.jsx';
import { formatDateTime } from '../utils/format.js';
import { t, tMsg } from '../i18n/index.jsx';

const TEMPLATES = {
  critical: 'Your medical report indicates that you require urgent medical attention. Please visit the hospital as soon as possible.',
  urgent: 'Your report needs a doctor to see you soon. Please come to the health post within the next day.',
  attention: 'Your report has been reviewed. Please follow the treatment given and come for a check-up on your follow-up date.',
  normal: "Your medical report has been reviewed. Your results are currently within the expected range. Please follow the doctor's recommendations.",
};
const STATUS = {
  sent: ['pine', 'Sent'], failed: ['lali', 'Failed'], pending: ['marigold', 'Sending'], not_configured: ['marigold', 'Saved, SMS not set up'],
};

export function MessagePanel({ patient, latestCondition }) {
  const sync = useSync();
  const toast = useToast();
  const start = latestCondition === 'stable' || !latestCondition ? 'normal' : latestCondition;
  const [severity, setSeverity] = useState(start);
  const [text, setText] = useState(() => t(TEMPLATES[start]));
  const [history, setHistory] = useState(null);
  const [smsReady, setSmsReady] = useState(true);
  const [busy, setBusy] = useState(false);
  const d = patient.data;
  const consent = d.smsConsent === 'yes';
  const phoneOk = /^(\+?977)?9[78]\d{8}$/.test(String(d.phone || '').replace(/[\s-]/g, ''));

  const load = () => api.notifications(patient.id).then((r) => { setHistory(r.notifications); setSmsReady(r.smsReady); }).catch(() => setHistory(null));
  useEffect(() => { if (!sync.isOffline && !patient.localOnly) load(); }, [patient.id, sync.isOffline]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (s) => { setSeverity(s); setText(t(TEMPLATES[s])); };
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.sendNotification(patient.id, text.trim(), severity);
      toast(r.status === 'sent' ? t('Message sent to {phone}.', { phone: d.phone })
        : r.status === 'not_configured' ? t('Message saved. SMS sending is not set up on the server yet.') : t('The SMS could not be sent: {why}', { why: r.error || '' }),
      r.status === 'sent' ? 'ok' : 'pending');
      load();
    } catch (e) {
      toast(e.offline ? t('Sending a message needs an internet connection.') : tMsg(e.message), 'bad');
    } finally { setBusy(false); }
  };

  return (
    <Panel id="messages" className="scroll-mt-20">
      <PanelHead title={t('Message to the patient')} hint={d.phone || t('No phone number')} />
      <div className="flex flex-col gap-3 px-5 py-4">
        {!consent && <p className="rounded-md bg-marigold-wash px-3 py-2 text-[13px] text-marigold-deep">{t('The patient has not agreed to SMS messages. Ask them, then set "Agrees to SMS messages" to Yes in Edit.')}</p>}
        {consent && !phoneOk && <p className="rounded-md bg-marigold-wash px-3 py-2 text-[13px] text-marigold-deep">{t('Add a mobile number (10 digits starting with 97 or 98) in Edit to send messages.')}</p>}
        {!smsReady && <p className="text-[13px] text-ink-soft">{t('SMS sending is not set up on the server yet. Messages are saved and can be sent once a provider is added.')}</p>}
        <Segmented label={t('Start from a message for')} value={severity} onChange={choose}
          options={[{ value: 'critical', label: t('Critical') }, { value: 'urgent', label: t('Urgent') }, { value: 'attention', label: t('Attention') }, { value: 'normal', label: t('Normal') }]} />
        <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={480} aria-label={t('Message')} />
        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-soft">{t('{n} of 480 characters', { n: text.length })}</span>
          <Button className="ml-auto" onClick={send} disabled={busy || !consent || !phoneOk || sync.isOffline || text.trim().length < 5}>
            <Send size={15} /> {busy ? t('Sending…') : t('Send message')}
          </Button>
        </div>
        {sync.isOffline && <p className="text-[13px] text-ink-soft">{t('Sending a message needs an internet connection.')}</p>}
      </div>
      {history?.length ? (
        <ul className="border-t border-line-soft">
          {history.map((n) => (
            <li key={n.id} className="border-t border-line-soft px-5 py-3 text-sm first:border-t-0">
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-soft">
                <MessageSquare size={14} /> {formatDateTime(n.created_at)}{n.sent_by ? ` · ${n.sent_by}` : ''}
                <Badge tone={STATUS[n.status]?.[0] || 'neutral'} className="ml-auto">{t(STATUS[n.status]?.[1] || n.status)}</Badge>
              </div>
              <p className="mt-1 text-ink-2">{n.message}</p>
              {n.status === 'failed' && n.error && <p className="mt-0.5 text-[12px] text-lali-deep">{n.error}</p>}
            </li>
          ))}
        </ul>
      ) : history ? <Empty title={t('No messages sent yet')} /> : null}
    </Panel>
  );
}

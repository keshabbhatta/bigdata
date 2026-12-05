// A doctor sends a short WhatsApp or SMS message to the patient: start from a ready-made
// text, edit it, and send. Messages leave from the server (the provider's keys never
// reach the phone). Every message is kept with the status the provider reported:
// nothing is shown as sent unless the provider said so.
import { useEffect, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Empty, Panel, PanelHead, Textarea, Segmented } from './ui.jsx';
import { formatDate, formatDateTime } from '../utils/format.js';
import { t, tMsg } from '../i18n/index.jsx';

const MAX = { whatsapp: 1000, sms: 480 };
const templateText = (kind, followup) => {
  if (kind === 'followup') {
    return followup
      ? t('Your follow-up examination is scheduled for {date}. Please visit the health center on that date.', { date: formatDate(followup.data.date) + (followup.data.time ? `, ${followup.data.time}` : '') })
      : t('Please come back to the health center for a follow-up examination.');
  }
  return {
    critical: t('Your medical report indicates that you require urgent medical attention. Please visit the hospital as soon as possible.'),
    urgent: t('Your report needs a doctor to see you soon. Please come to the health post within the next day.'),
    attention: t('Your report has been reviewed. Please follow the treatment given and come for a check-up on your follow-up date.'),
    normal: t("Your medical report has been reviewed. Your results are currently within the expected range. Please follow the doctor's recommendations."),
  }[kind];
};
const STATUS = {
  not_configured: ['marigold', 'Prepared, not sent'],
  pending: ['marigold', 'Sending'],
  queued: ['sky', 'Queued'],
  sent: ['pine', 'Sent'],
  delivered: ['pine', 'Reached the phone'],
  read: ['pine', 'Read'],
  failed: ['lali', 'Failed'],
  skipped: ['neutral', 'Not sent'],
};
const statusLabel = (s) => ({
  'Prepared, not sent': t('Prepared, not sent'), Sending: t('Sending'), Queued: t('Queued'), Sent: t('Sent'), 'Reached the phone': t('Reached the phone'),
  Read: t('Read'), Failed: t('Failed'), 'Not sent': t('Not sent'),
}[STATUS[s]?.[1]] || s);
const kindLabel = (k) => (k === 'reminder' ? t('Follow-up reminder') : k === 'account_code' ? t('Account code (text hidden)') : null);

export function MessagePanel({ patient, latestCondition, nextFollowup }) {
  const sync = useSync();
  const toast = useToast();
  const start = latestCondition === 'stable' || !latestCondition ? 'normal' : latestCondition;
  const [severity, setSeverity] = useState(start);
  const [text, setText] = useState(() => templateText(start));
  const [history, setHistory] = useState(null);
  const [channels, setChannels] = useState(null);
  const [channel, setChannel] = useState('whatsapp');
  const [busy, setBusy] = useState(false);
  const d = patient.data;
  const consent = d.smsConsent === 'yes';
  const phoneOk = /^(\+?977)?9[78]\d{8}$/.test(String(d.phone || '').replace(/[\s-]/g, ''));

  const load = () => api.notifications(patient.id).then((r) => {
    setHistory(r.notifications);
    setChannels(r.channels || []);
    if (r.channels?.length && !r.channels.includes(channel)) setChannel(r.channels[0]);
  }).catch(() => setHistory(null));
  useEffect(() => { if (!sync.isOffline && !patient.localOnly) load(); }, [patient.id, sync.isOffline]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (s) => { setSeverity(s); setText(templateText(s, nextFollowup)); };
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.sendNotification(patient.id, text.trim(), severity, channel);
      const ch = r.channel === 'sms' ? 'SMS' : 'WhatsApp';
      toast(r.status === 'sent' ? t('Sent by {channel} to {phone}.', { channel: ch, phone: d.phone })
        : r.status === 'queued' ? t('Accepted by {channel}. Delivery is not confirmed yet.', { channel: ch })
          : r.status === 'not_configured' ? t('Message saved but NOT sent: messaging is not set up on the server.')
            : t('The message could not be sent: {why}', { why: r.error || '' }),
      r.status === 'sent' || r.status === 'queued' ? 'ok' : 'pending');
      load();
    } catch (e) {
      toast(e.offline ? t('Sending a message needs an internet connection.') : tMsg(e.message), 'bad');
    } finally { setBusy(false); }
  };

  const max = MAX[channel];
  return (
    <Panel id="messages" className="scroll-mt-20">
      <PanelHead title={t('Message to the patient')} hint={d.phone || t('No phone number')} />
      <div className="flex flex-col gap-3 px-5 py-4">
        {!consent && <p className="rounded-md bg-marigold-wash px-3 py-2 text-[13px] text-marigold-deep">{t('The patient has not agreed to messages. Ask them, then set "Agrees to SMS / WhatsApp messages" to Yes in Edit.')}</p>}
        {consent && !phoneOk && <p className="rounded-md bg-marigold-wash px-3 py-2 text-[13px] text-marigold-deep">{t('Add a mobile number (10 digits starting with 97 or 98) in Edit to send messages.')}</p>}
        {channels && channels.length === 0 && <p className="text-[13px] text-ink-soft">{t('WhatsApp and SMS are not set up on the server yet. Messages are saved as "Prepared, not sent"; nothing reaches the patient.')}</p>}
        {channels && channels.length > 1 && (
          <Segmented label={t('Send by')} value={channel} onChange={setChannel} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS' }]} />
        )}
        <Segmented label={t('Start from a message for')} value={severity} onChange={choose}
          options={[{ value: 'critical', label: t('Critical') }, { value: 'urgent', label: t('Urgent') }, { value: 'attention', label: t('Attention') }, { value: 'normal', label: t('Normal') }, { value: 'followup', label: t('Follow-up') }]} />
        <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={max} aria-label={t('Message')} />
        <p className="text-[12px] text-ink-soft">{t('Do not write the diagnosis or test results in a message: ask the patient to open the app or visit instead.')}</p>
        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-soft">{t('{n} of {max} characters', { n: text.length, max })}</span>
          <Button className="ml-auto" onClick={send} disabled={busy || !consent || !phoneOk || sync.isOffline || text.trim().length < 5 || text.length > max}>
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
                <MessageSquare size={14} /> {formatDateTime(n.created_at)}{n.sent_by ? ` · ${n.sent_by}` : ''}{n.channel ? ` · ${n.channel === 'sms' ? 'SMS' : 'WhatsApp'}` : ''}
                <Badge tone={STATUS[n.status]?.[0] || 'neutral'} className="ml-auto">{statusLabel(n.status)}</Badge>
              </div>
              {kindLabel(n.kind) && <div className="mt-0.5 text-[12px] font-semibold text-ink-soft">{kindLabel(n.kind)}</div>}
              {n.message && <p className="mt-1 whitespace-pre-line text-ink-2">{n.message}</p>}
              {(n.delivered_at || n.read_at) && <p className="mt-0.5 text-[12px] text-ink-soft">{n.read_at ? t('Read {when}', { when: formatDateTime(n.read_at) }) : t('Delivered {when}', { when: formatDateTime(n.delivered_at) })}</p>}
              {n.status === 'failed' && n.error && <p className="mt-0.5 text-[12px] text-lali-deep">{n.error}</p>}
            </li>
          ))}
        </ul>
      ) : history ? <Empty title={t('No messages sent yet')} /> : null}
    </Panel>
  );
}

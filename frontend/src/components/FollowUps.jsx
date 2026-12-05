// Follow-up visits of one patient: scheduled offline like any record and synced. The
// patient sees them in their own account. (Reminder messages are switched off for now.)
import { CalendarClock, Check, X, Pencil } from 'lucide-react';
import { saveRecord } from '../offline/repository.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Empty, Panel, PanelHead, cx } from './ui.jsx';
import { formatDate, today } from '../utils/format.js';
import { t } from '../i18n/index.jsx';

const statusLabel = (s) => ({ scheduled: t('Scheduled'), done: t('Done'), missed: t('Missed'), cancelled: t('Cancelled') }[s] || s);
const STATUS_TONE = { scheduled: 'sky', done: 'pine', missed: 'lali', cancelled: 'neutral' };

export function FollowUps({ followups, onSchedule, onEdit }) {
  const sync = useSync();
  const toast = useToast();
  const now = today();
  const sorted = [...followups].sort((a, b) => {
    const open = (f) => (f.data.status || 'scheduled') === 'scheduled';
    return Number(open(b)) - Number(open(a)) || (open(a) ? (a.data.date || '').localeCompare(b.data.date || '') : (b.data.date || '').localeCompare(a.data.date || ''));
  });

  const setStatus = async (f, status) => {
    await saveRecord({ entity: 'followup', id: f.id, ward: f.ward, changes: { status } });
    sync.schedule(800);
    toast(sync.isOffline ? t('Saved on this phone. It will sync when you are back online.') : t('Saved. Syncing now.'), sync.isOffline ? 'pending' : 'ok');
  };

  return (
    <Panel id="followups" className="scroll-mt-20">
      <PanelHead title={t('Follow-ups')} hint={t('The patient sees these in their account')}>
        <Button size="sm" variant="ghost" className="ml-2" onClick={onSchedule}><CalendarClock size={15} /> {t('Schedule')}</Button>
      </PanelHead>
      {sorted.length === 0 ? (
        <Empty title={t('No follow-up scheduled')}>{t("Schedule the next visit; the date shows in the patient's account.")}</Empty>
      ) : (
        <ul>
          {sorted.map((f) => {
            const d = f.data;
            const status = d.status || 'scheduled';
            const overdue = status === 'scheduled' && d.date < now;
            return (
              <li key={f.id} className="border-t border-line-soft px-5 py-3.5 first:border-t-0">
                <div className="flex flex-wrap items-center gap-2">
                  <b className={cx('font-condensed text-lg', status !== 'scheduled' && 'text-ink-soft line-through decoration-1')}>{formatDate(d.date)}{d.time ? `, ${d.time}` : ''}</b>
                  {overdue ? <Badge tone="lali">{t('Overdue')}</Badge> : <Badge tone={STATUS_TONE[status]}>{statusLabel(status)}</Badge>}
                  {f.pendingCount ? <Badge tone="marigold">{t('Not synced yet')}</Badge> : null}
                </div>
                <p className="mt-0.5 text-sm text-ink-2">{d.reason}</p>
                {d.instructions && <p className="text-[13px] text-ink-soft">{d.instructions}</p>}
                {d.assignedDoctorName && <p className="text-[13px] text-ink-soft">{t('Doctor: {name}', { name: d.assignedDoctorName })}</p>}
                {status === 'scheduled' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setStatus(f, 'done')}><Check size={14} /> {t('Mark done')}</Button>
                    {overdue && <Button size="sm" variant="ghost" onClick={() => setStatus(f, 'missed')}>{t('Missed')}</Button>}
                    <Button size="sm" variant="ghost" onClick={() => onEdit(f)}><Pencil size={14} /> {t('Change date')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setStatus(f, 'cancelled')}><X size={14} /> {t('Cancel')}</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

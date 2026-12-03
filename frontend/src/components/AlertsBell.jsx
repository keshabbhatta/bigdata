// Doctor alerts: a bell with the number of new alerts. Checks every minute and after
// each sync, pops up a message when something new arrives, and works offline from the
// last copy. Alerts: patient referred to you, examinations to review, urgent or critical
// condition, lab result received.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, UserPlus, Stethoscope, Siren, FlaskConical, CheckCheck } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { relativeTime } from '../utils/format.js';
import { t } from '../i18n/index.jsx';
import { cx } from './ui.jsx';

const KIND = {
  assigned: { icon: UserPlus, tone: 'text-pine' },
  review: { icon: Stethoscope, tone: 'text-lali' },
  urgent: { icon: Siren, tone: 'text-lali' },
  lab: { icon: FlaskConical, tone: 'text-sky' },
};

export function alertText(a) {
  const d = a.data || {};
  const name = d.patientName || t('A patient');
  if (a.kind === 'assigned') return t('{name} was referred to you by {by}.', { name, by: d.by || t('a health worker') });
  if (a.kind === 'review') return t('Two examinations of {name} differ and need your review.', { name });
  if (a.kind === 'urgent') return t('{name} was recorded as {condition} by {by}.', { name, condition: d.condition === 'critical' ? t('Critical') : t('Urgent'), by: d.by || t('a health worker') });
  if (a.kind === 'lab') return d.flag === 'critical' ? t('Critical lab result for {name}: {test}.', { name, test: d.testName || '' }) : t('Lab result for {name}: {test}.', { name, test: d.testName || '' });
  return name;
}

export function AlertsBell() {
  const { user } = useAuth();
  const sync = useSync();
  const toast = useToast();
  const navigate = useNavigate();
  const cacheKey = `rh.alerts.${user.username}`;
  const [state, setState] = useState(() => { try { return JSON.parse(localStorage.getItem(cacheKey)) || { alerts: [], unread: 0 }; } catch { return { alerts: [], unread: 0 }; } });
  const [open, setOpen] = useState(false);
  const newest = useRef(state.alerts[0]?.id || null);
  const box = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await api.alerts();
      const fresh = newest.current ? r.alerts.filter((a) => !a.read && Number(a.id) > Number(newest.current)) : [];
      if (fresh.length) toast(fresh.length === 1 ? alertText(fresh[0]) : t('{n} new alerts. Open the bell to see them.', { n: fresh.length }), fresh.some((a) => a.kind === 'urgent' || a.data?.flag === 'critical') ? 'bad' : 'ok');
      newest.current = r.alerts[0]?.id || newest.current;
      setState(r);
      try { localStorage.setItem(cacheKey, JSON.stringify(r)); } catch { /* ignore */ }
    } catch { /* offline: keep the last copy */ }
  }, [cacheKey, toast]);

  useEffect(() => { if (!sync.isOffline) load(); }, [load, sync.isOffline, sync.lastSyncAt]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden && navigator.onLine) load(); }, 60_000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const go = async (a) => {
    setOpen(false);
    if (!a.read) {
      setState((s) => ({ ...s, unread: Math.max(0, s.unread - 1), alerts: s.alerts.map((x) => (x.id === a.id ? { ...x, read: true } : x)) }));
      api.readAlerts({ ids: [a.id] }).catch(() => {});
    }
    if (a.patientId) navigate(`/patients/${a.patientId}#data`);
  };
  const readAll = async () => {
    setState((s) => ({ ...s, unread: 0, alerts: s.alerts.map((x) => ({ ...x, read: true })) }));
    api.readAlerts({ all: true }).catch(() => {});
  };

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label={t('Alerts ({n} new)', { n: state.unread })} title={t('Alerts')}
        className="relative grid size-9 cursor-pointer place-items-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20">
        <Bell size={17} className={state.unread ? 'animate-[wiggle_1s_ease-in-out_2]' : ''} />
        {state.unread > 0 && (
          <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-lali px-1 text-[11px] font-bold text-white">{state.unread > 99 ? '99+' : state.unread}</span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label={t('Alerts')} className="absolute top-11 right-0 z-50 w-[min(92vw,380px)] overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-[0_24px_50px_-20px_rgba(10,16,24,.5)]">
          <div className="flex items-center gap-2 border-b border-line-soft px-4 py-3">
            <b>{t('Alerts')}</b>
            {state.unread > 0 && <button type="button" onClick={readAll} className="ml-auto inline-flex cursor-pointer items-center gap-1 text-[13px] font-semibold text-pine hover:underline"><CheckCheck size={15} /> {t('Mark all as read')}</button>}
          </div>
          {state.alerts.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-ink-soft">{t('No alerts yet. New patients referred to you, examinations to review, urgent cases and lab results appear here.')}</p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto">
              {state.alerts.map((a) => {
                const k = KIND[a.kind] || KIND.assigned;
                return (
                  <li key={a.id}>
                    <button type="button" onClick={() => go(a)} className={cx('flex w-full cursor-pointer items-start gap-3 border-t border-line-soft px-4 py-3 text-left first:border-t-0 hover:bg-paper', !a.read && 'bg-pine-wash/40')}>
                      <k.icon size={18} className={cx('mt-0.5 flex-none', k.tone)} />
                      <span className="min-w-0 flex-1">
                        <span className={cx('block text-sm', !a.read && 'font-semibold')}>{alertText(a)}</span>
                        <span className="text-[12px] text-ink-soft">{relativeTime(a.createdAt)}</span>
                      </span>
                      {!a.read && <span className="mt-1.5 size-2 flex-none rounded-full bg-lali" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

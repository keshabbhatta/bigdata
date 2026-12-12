// Alerts: a bell with the number of new alerts. Checks every minute and after each sync,
// pops up a message when something new arrives, and works offline from the last copy.
// Doctors: patient referred to you, conflict or possible duplicate to review, urgent or
// critical condition, lab result received. Health workers: a doctor resolved a conflict
// in readings they recorded. An alert about a conflict opens that exact conflict, and
// stays pinned at the top until the conflict is resolved.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, UserPlus, Stethoscope, Siren, FlaskConical, CheckCheck, GitMerge, Users2, CheckCircle2, FileText } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth, isStaff } from '../context/AuthContext.jsx';
import { relativeTime } from '../utils/format.js';
import { t } from '../i18n/index.jsx';
import { Badge, cx } from './ui.jsx';

const KIND = {
  assigned: { icon: UserPlus, tone: 'text-pine' },
  review: { icon: Stethoscope, tone: 'text-lali' },
  urgent: { icon: Siren, tone: 'text-lali' },
  lab: { icon: FlaskConical, tone: 'text-sky' },
  conflict: { icon: GitMerge, tone: 'text-lali' },
  duplicate: { icon: Users2, tone: 'text-marigold-deep' },
  resolved: { icon: CheckCircle2, tone: 'text-pine' },
  lab_report: { icon: FileText, tone: 'text-sky' },
};

export function alertText(a) {
  const d = a.data || {};
  if (a.kind === 'lab_report') return t('New lab report received: {title}. Tap to open it.', { title: d.title || t('Lab report') });
  const name = d.patientName || t('A patient');
  if (a.kind === 'assigned') return t('{name} was referred to you by {by}.', { name, by: d.by || t('a health worker') });
  if (a.kind === 'review') return t('Two examinations of {name} differ and need your review.', { name });
  if (a.kind === 'conflict') {
    return d.field === 'examination'
      ? t('Health workers recorded different readings for {name}. Review and confirm the final record.', { name })
      : t('Conflicting values were recorded for {name}. Review and choose the correct one.', { name });
  }
  if (a.kind === 'duplicate') return t('{name} may already be registered. Check whether it is the same person.', { name });
  if (a.kind === 'resolved') return t('{by} resolved the conflict in the readings for {name}.', { name, by: d.by || t('A doctor') });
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
  const seen = useRef(null); // ids already shown, so only really new alerts pop up
  const box = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await api.alerts();
      // An alert that comes back (a new reading was added to the same conflict) has the same id,
      // so "new" means unread and not seen at this moment before.
      const key = (a) => `${a.id}:${a.createdAt}`;
      const fresh = seen.current ? r.alerts.filter((a) => !a.read && !seen.current.has(key(a))) : [];
      if (fresh.length) toast(fresh.length === 1 ? alertText(fresh[0]) : t('{n} new alerts. Open the bell to see them.', { n: fresh.length }), fresh.some((a) => a.kind === 'urgent' || a.kind === 'conflict' || a.data?.flag === 'critical') ? 'bad' : 'ok');
      seen.current = new Set(r.alerts.map(key));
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
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const go = async (a) => {
    setOpen(false);
    if (!a.read) {
      setState((s) => ({ ...s, unread: Math.max(0, s.unread - 1), alerts: s.alerts.map((x) => (x.id === a.id ? { ...x, read: true } : x)) }));
      api.readAlerts({ ids: [a.id] }).catch(() => {});
    }
    if (a.kind === 'lab_report') navigate(`/?report=${encodeURIComponent(a.data?.reportId || '')}#documents`);
    else if (a.conflictId) navigate(`/conflicts?focus=${a.conflictId}`);
    else if (a.patientId) navigate(`/patients/${a.patientId}#data`);
  };
  const readAll = async () => {
    // Alerts about open conflicts stay unread until they are opened or the conflict is resolved.
    setState((s) => ({ ...s, unread: s.alerts.filter((x) => !x.read && x.pinned).length, alerts: s.alerts.map((x) => (x.pinned ? x : { ...x, read: true })) }));
    api.readAlerts({ all: true }).catch(() => {});
  };

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label={t('Alerts ({n} new)', { n: state.unread })} title={t('Alerts')} aria-expanded={open}
        className="relative grid size-10 cursor-pointer place-items-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20 sm:size-9">
        <Bell size={17} className={state.unread ? 'animate-[wiggle_1s_ease-in-out_2]' : ''} />
        {state.unread > 0 && (
          <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-lali px-1 text-[11px] font-bold text-white ring-2 ring-ink">{state.unread > 99 ? '99+' : state.unread}</span>
        )}
      </button>
      {open && (
        // Phones: a sheet across the screen under the header, so it is never cut off at the edge.
        <div role="dialog" aria-label={t('Alerts')}
          className="fixed inset-x-2 top-[4.5rem] z-50 animate-pop overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-[0_24px_50px_-20px_rgba(10,16,24,.5)] sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-[380px]">
          <div className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5">
            <b>{t('Alerts')}</b>
            {state.unread > 0 && (
              <button type="button" onClick={readAll} className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-1 text-[13px] font-semibold text-pine hover:underline">
                <CheckCheck size={15} /> {t('Mark all as read')}
              </button>
            )}
          </div>
          {state.alerts.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-ink-soft">
              {user.role === 'patient'
                ? t('No alerts yet. When your doctor sends you a lab report, you are told here.')
                : isStaff(user)
                ? t('No alerts yet. New patients referred to you, examinations to review, urgent cases and lab results appear here.')
                : t('No alerts yet. When a doctor resolves a conflict in readings you recorded, you are told here.')}
            </p>
          ) : (
            <ul className="max-h-[calc(100dvh-8rem)] overflow-y-auto overscroll-contain sm:max-h-[60vh]">
              {state.alerts.map((a) => {
                const k = KIND[a.kind] || KIND.assigned;
                return (
                  <li key={a.id}>
                    <button type="button" onClick={() => go(a)} className={cx('flex w-full cursor-pointer items-start gap-3 border-t border-line-soft px-4 py-3 text-left first:border-t-0 hover:bg-paper', !a.read && 'bg-pine-wash/40', a.pinned && 'border-l-4 border-l-lali')}>
                      <k.icon size={18} className={cx('mt-0.5 flex-none', k.tone)} />
                      <span className="min-w-0 flex-1">
                        <span className={cx('block text-sm', !a.read && 'font-semibold')}>{alertText(a)}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-soft">
                          {relativeTime(a.createdAt)}
                          {a.pinned && <Badge tone="lali">{t('Needs review')}</Badge>}
                          {a.conflictId && a.conflictStatus === 'resolved' && a.kind !== 'resolved' && <Badge tone="pine">{t('Resolved')}</Badge>}
                        </span>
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

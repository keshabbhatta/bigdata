// Conflict review. Doctors resolve conflicts here; health workers can see what is
// waiting for a doctor. A notification opens this page at one exact conflict
// (/conflicts?focus=<id>), which is scrolled to and highlighted.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../offline/indexedDB.js';
import { useConflicts } from '../hooks/useRecords.js';
import { useAuth, isStaff } from '../context/AuthContext.jsx';
import { useSync } from '../context/SyncContext.jsx';
import { ConflictCard, conflictType, conflictTypeLabel } from '../components/ConflictCard.jsx';
import { Badge, Empty, PageHead, Panel, Segmented } from '../components/ui.jsx';
import { t } from '../i18n/index.jsx';

export function Conflicts() {
  const { user } = useAuth();
  const sync = useSync();
  const [params] = useSearchParams();
  const focus = params.get('focus');
  const focused = useLiveQuery(() => (focus ? db.conflicts.get(focus) : null), [focus], undefined);
  const [status, setStatus] = useState('open');
  const [type, setType] = useState('all');
  const conflicts = useConflicts(status);
  const fetched = useRef(false);

  // Opened from a notification: show the list the conflict is in, and fetch it if this
  // phone has not received it yet.
  useEffect(() => {
    if (!focus || focused === undefined) return;
    if (focused) { setStatus(focused.status); setType('all'); }
    else if (!fetched.current && !sync.isOffline) { fetched.current = true; sync.syncNow(); }
  }, [focus, focused, sync]);
  useEffect(() => {
    if (!focus || !conflicts?.some((c) => c.id === focus)) return undefined;
    const timer = setTimeout(() => document.getElementById(`conflict-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
    return () => clearTimeout(timer);
  }, [focus, conflicts]);

  const counts = (conflicts || []).reduce((m, c) => m.set(conflictType(c), (m.get(conflictType(c)) || 0) + 1), new Map());
  const shown = (conflicts || []).filter((c) => type === 'all' || conflictType(c) === type)
    .sort((a, b) => (b.id === focus) - (a.id === focus));

  return (
    <>
      <PageHead
        title={t('Conflicts to review')}
        subtitle={isStaff(user)
          ? t('Health workers recorded different information for the same patient. Every original reading is kept. Compare them, then accept one or enter the corrected value.')
          : t('When health workers record different information for the same patient, both are kept here until a doctor reviews them.')}
      >
        <Segmented label={t('Show')} value={status} onChange={setStatus} options={[{ value: 'open', label: t('Needs review') }, { value: 'resolved', label: t('Resolved') }]} />
      </PageHead>

      {counts.size > 1 && (
        <div className="-mt-2 mb-4 flex flex-wrap gap-2" role="group" aria-label={t('Conflict type')}>
          {[['all', t('All'), conflicts.length], ...[...counts.entries()].map(([k, n]) => [k, conflictTypeLabel(k), n])].map(([k, label, n]) => (
            <button key={k} type="button" onClick={() => setType(k)} aria-pressed={type === k}
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors ${type === k ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-ink-2 hover:border-ink-soft'}`}>
              {label} <Badge tone={type === k ? 'neutral' : 'lali'}>{n}</Badge>
            </button>
          ))}
        </div>
      )}

      {focus && focused === null && (
        <p className="mb-4 rounded-lg bg-marigold-wash px-4 py-3 text-sm text-marigold-deep" role="status">
          {sync.isOffline ? t('This conflict has not reached this phone yet. Connect to the internet to receive it.') : t('Getting this conflict from the server…')}
        </p>
      )}

      {conflicts && shown.length === 0 ? (
        <Panel>
          <Empty title={status === 'open' ? t('No conflicts to review') : t('No resolved conflicts on this phone')}>
            {status === 'open'
              ? t('When two health workers record different readings for the same patient, the conflict appears here after both phones sync.')
              : t('Resolved conflicts appear here after the next sync.')}
          </Empty>
        </Panel>
      ) : (
        <div className="flex flex-col gap-4">
          {shown.map((c) => <ConflictCard key={c.id} conflict={c} focused={c.id === focus} />)}
        </div>
      )}
    </>
  );
}

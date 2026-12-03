// Patient condition (Stable / Needs attention / Urgent / Critical): a picker for the
// examination form and a badge for lists. The health worker's choice is a first
// impression; the doctor's report holds the medical assessment.
import { AlertOctagon, AlertTriangle, CheckCircle2, Siren } from 'lucide-react';
import { t } from '../i18n/index.jsx';
import { cx } from './ui.jsx';

export const CONDITION = {
  stable: { label: 'Stable / normal', short: 'Stable', icon: CheckCircle2, chip: 'bg-pine-wash text-pine-deep border-pine/30', on: 'bg-pine text-white border-pine' },
  normal: { label: 'Normal', short: 'Normal', icon: CheckCircle2, chip: 'bg-pine-wash text-pine-deep border-pine/30', on: 'bg-pine text-white border-pine' },
  attention: { label: 'Needs attention', short: 'Attention', icon: AlertTriangle, chip: 'bg-marigold-wash text-marigold-deep border-marigold/40', on: 'bg-marigold text-night border-marigold' },
  urgent: { label: 'Urgent', short: 'Urgent', icon: Siren, chip: 'bg-lali-wash text-lali-deep border-lali/30', on: 'bg-lali text-white border-lali' },
  critical: { label: 'Critical', short: 'Critical', icon: AlertOctagon, chip: 'bg-lali-strong text-white border-lali-strong', on: 'bg-lali-strong text-white border-lali-strong ring-2 ring-lali/40' },
};

export function ConditionBadge({ value, short = false, className }) {
  const c = CONDITION[value];
  if (!c) return null;
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap', c.chip, className)}>
      <c.icon size={13} /> {t(short ? c.short : c.label)}
    </span>
  );
}

/** Big, easy buttons: one tap to choose the condition. */
export function ConditionPicker({ value, onChange, values = ['stable', 'attention', 'urgent', 'critical'], id }) {
  return (
    <div id={id} role="radiogroup" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {values.map((v) => {
        const c = CONDITION[v];
        const on = value === v;
        return (
          <button key={v} type="button" role="radio" aria-checked={on} onClick={() => onChange(on ? '' : v)}
            className={cx('flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-semibold transition',
              on ? c.on : 'border-line bg-surface text-ink-2 hover:border-ink-soft')}>
            <c.icon size={16} /> {t(c.label)}
          </button>
        );
      })}
    </div>
  );
}

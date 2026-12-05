import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useVisits, usePatients } from '../hooks/useRecords.js';
import { Badge, Button, Empty, Input, PageHead, Panel, Segmented } from '../components/ui.jsx';
import { formatDate } from '../utils/format.js';
import { ConditionBadge } from '../components/Condition.jsx';
import { t } from '../i18n/index.jsx';

const TYPE_TONE = { registration: 'pine', ANC: 'lali', PNC: 'lali', immunization: 'sky', referral: 'marigold', general: 'neutral' };
const TYPE_LABEL = { registration: 'Registration', ANC: 'Antenatal', PNC: 'Postnatal', immunization: 'Immunization', referral: 'Referral', general: 'General' };

const PAGE = 200;

export function VisitHistory() {
  const visits = useVisits();
  const patients = usePatients();
  const [type, setType] = useState('all');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [showUnseen, setShowUnseen] = useState(false);
  useEffect(() => setShown(PAGE), [type, q]);
  const term = q.trim().toLowerCase();

  // Every registered patient is either in a visit below or listed here, so the
  // patient list and the visit list always add up.
  const unseen = useMemo(() => {
    if (!visits || !patients) return [];
    const seen = new Set(visits.map((v) => v.data.patientId));
    const byId = new Map(patients.map((p) => [p.id, p]));
    for (const p of patients) if (p.data.mergedInto && seen.has(p.id)) seen.add(p.data.mergedInto);
    return patients.filter((p) => !p.data.mergedInto && !seen.has(p.id)
      && ![...byId.values()].some((o) => o.data.mergedInto === p.id && seen.has(o.id))
      && (!term || (p.data.name || '').toLowerCase().includes(term)));
  }, [visits, patients, term]);

  const groups = useMemo(() => {
    const list = (visits || []).filter((v) => (type === 'all' || v.data.type === type)
      && (!term || (v.patient?.data.name || '').toLowerCase().includes(term) || (v.data.findings || '').toLowerCase().includes(term) || (v.data.symptoms || '').toLowerCase().includes(term)));
    const map = new Map();
    for (const v of list.slice(0, shown)) {
      const k = v.data.date || 'Unknown date';
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(v);
    }
    return { entries: [...map.entries()], total: list.length };
  }, [visits, type, term, shown]);

  return (
    <>
      <PageHead title={t('Visit history')} subtitle={t('Every visit recorded in your area. Visits are never edited; a correction is saved as a new visit, so the history stays complete.')} />
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative max-w-[360px] min-w-[220px] flex-1">
          <Search size={17} className="absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft" />
          <Input className="pl-[38px]" placeholder={t('Search by patient or findings')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search visits')} />
        </div>
        <Segmented label={t('Visit type')} value={type} onChange={setType} options={[
          { value: 'all', label: t('All') }, { value: 'registration', label: t('Registration') }, { value: 'ANC', label: t('Antenatal') }, { value: 'general', label: t('General') },
          { value: 'immunization', label: t('Immunization') }, { value: 'referral', label: t('Referral') },
        ]} />
      </div>

      {(type === 'all' || type === 'registration') && unseen.length > 0 && (
        <Panel className="mb-4">
          <div className="flex flex-wrap items-center gap-3 px-5 py-3">
            <span className="font-semibold">{unseen.length === 1 ? t('1 registered patient has no examination yet') : t('{n} registered patients have no examination yet', { n: unseen.length })}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowUnseen(!showUnseen)}>{showUnseen ? t('Hide') : t('Show')}</Button>
          </div>
          {showUnseen && (
            <ul className="border-t border-line-soft">
              {unseen.slice(0, 100).map((p) => (
                <li key={p.id} className="border-t border-line-soft first:border-t-0">
                  <Link to={`/patients/${p.id}`} className="flex items-center gap-3 px-5 py-2.5 text-inherit no-underline hover:bg-[#f6f8fa]">
                    <span className="font-semibold">{p.data.name}</span>
                    <span className="text-[13px] text-ink-soft">{[p.data.age && t('{n} years', { n: p.data.age }), p.data.village].filter(Boolean).join(', ')}</span>
                    {p.pendingCount > 0 && <Badge tone="marigold" className="ml-auto">{t('Not synced')}</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {visits && groups.entries.length === 0 ? (
        <Panel><Empty title={t('No visits match')}>{t('Change the visit type or search term.')}</Empty></Panel>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.entries.map(([date, list]) => (
            <Panel key={date}>
              <div className="flex items-center gap-3 border-b border-line-soft px-5 py-3">
                <h2 className="font-semibold">{date === 'Unknown date' ? t('Unknown date') : formatDate(date)}</h2>
                <span className="ml-auto text-[13px] text-ink-soft">{list.length === 1 ? t('1 visit') : t('{n} visits', { n: list.length })}</span>
              </div>
              <ul>
                {list.map((v) => (
                  <li key={v.id} className="border-t border-line-soft first:border-t-0">
                    <Link to={`/patients/${v.patient?.data.mergedInto || v.data.patientId}`} className="flex items-start gap-3.5 px-5 py-3 text-inherit no-underline hover:bg-[#f6f8fa]">
                      <Badge tone={TYPE_TONE[v.data.type]} className="mt-0.5 w-[100px] justify-center">{TYPE_LABEL[v.data.type] ? t(TYPE_LABEL[v.data.type]) : v.data.type}</Badge>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold">{v.patient?.data.name || t('Unknown patient')}</div>
                        <div className="text-[13px] text-ink-soft">
                          {[v.data.bpSystolic && `${t('BP')} ${v.data.bpSystolic}/${v.data.bpDiastolic}`, v.data.heartRate && t('Pulse {n}/min', { n: v.data.heartRate }),
                            v.data.spo2 && `SpO₂ ${v.data.spo2}%`, v.data.hemoglobin && `${t('Hb')} ${v.data.hemoglobin}`,
                            v.data.temperatureC && `${v.data.temperatureC} °C`, v.data.symptoms, v.data.findings].filter(Boolean).join(', ') || t('No details recorded')}
                        </div>
                        {v.createdByName && <div className="text-[12px] text-ink-soft">{t('Recorded by {name}', { name: v.createdByName })}</div>}
                      </div>
                      <ConditionBadge value={v.data.condition} short />
                      {v.pendingCount > 0 && <Badge tone="marigold">{t('Not synced')}</Badge>}
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
          {groups.total > shown && (
            <div className="flex flex-col items-center gap-1.5 py-2">
              <span className="text-[13px] text-ink-soft">{t('Showing {n} of {m} visits', { n: shown, m: groups.total })}</span>
              <Button variant="ghost" onClick={() => setShown(shown + PAGE)}>{t('Show more')}</Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

// Real public data shown next to the app's own numbers:
//  - WHO Global Health Observatory figures for Nepal (maternal care, anaemia, health workers)
//  - Nepal's health facilities (Department of Health Services / Survey Department, via WHO Nepal)
// Both come from the server's reference tables and are kept on the phone for offline viewing.
import { useEffect, useState } from 'react';
import { Building2, Globe2 } from 'lucide-react';
import { api } from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { Panel, PanelHead } from './ui.jsx';
import { parseArea, NATION } from '../../../shared/areas.js';
import { t, num, getLang } from '../i18n/index.jsx';

const LABELS = {
  chw_count: 'Community health workers (FCHVs and others)',
  anc4: 'Pregnant women with at least 4 antenatal visits',
  sba: 'Births attended by skilled health personnel',
  anaemia_women: 'Women aged 15-49 with anaemia',
  anaemia_children: 'Children aged 6-59 months with anaemia',
  nmr: 'Newborn deaths in the first 28 days, per 1,000 live births',
  stillbirth: 'Stillbirths per 1,000 total births',
  nurse_density: 'Nurses and midwives per 10,000 people',
  midwives: 'Midwifery personnel',
  uhc_rmnch: 'Coverage of reproductive, maternal, newborn and child health services (index)',
};
const UNITS = { 'per 1,000': 'per 1,000', 'per 10,000': 'per 10,000', 'of 100': 'of 100' };
const ORDER = ['chw_count', 'anc4', 'sba', 'anaemia_women', 'nmr', 'stillbirth', 'nurse_density', 'uhc_rmnch', 'anaemia_children'];
const TYPES = {
  'Sub Health Post': 'Sub health posts', 'Health Post': 'Health posts', 'Primary Health Center': 'Primary health centres',
  Hospital: 'Hospitals', 'Sub Center': 'Sub centres', 'Supply Center': 'Supply centres', DPHO: 'District health offices',
  'District Cold Room': 'Vaccine cold rooms', 'Zonal Hospital': 'Zonal hospitals', 'Central Hospital': 'Central hospitals',
  'Private Hospital': 'Private hospitals',
};
// Single facility type, for a facility's name ("Melamchi Primary health centre").
const ONE = {
  'Sub Health Post': 'Sub health post', 'Health Post': 'Health post', 'Primary Health Center': 'Primary health centre',
  Hospital: 'Hospital', 'Zonal Hospital': 'Zonal hospital', 'Central Hospital': 'Central hospital', 'Private Hospital': 'Private hospital',
};
const SOURCE_HF = 'https://data.humdata.org/dataset/health-infrastructure-nepal-3-word-addresses';
const SOURCE_WHO = 'https://data.humdata.org/dataset/who-data-for-npl';

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } };

/** The current district of an area code (ward, municipality or district), or null. */
export const districtOf = (code) => parseArea(code)?.district || null;

export const facilityName = (f) => `${f.vdc} ${t(ONE[f.type] || f.type)}`;

/** Real facility names in the district of `area`, for "Sample sent to" / "Referred to". Works offline once loaded. */
export function useFacilities(area) {
  const sync = useSync();
  const district = districtOf(area);
  const key = district ? `rh.facilities.${district.id}` : null;
  const [list, setList] = useState(() => (key && read(key)?.facilities) || []);
  useEffect(() => {
    if (!key) { setList([]); return; }
    setList(read(key)?.facilities || []);
    if (sync.isOffline) return;
    api.referenceFacilities(district.id).then((r) => { write(key, r); setList(r.facilities); }).catch(() => {});
  }, [key, sync.isOffline]); // eslint-disable-line react-hooks/exhaustive-deps
  return list;
}

export function NepalReference({ area }) {
  const sync = useSync();
  const district = area && area !== NATION ? districtOf(area) : null;
  const fKey = `rh.facilities.${district ? district.id : 'np'}`;
  const [ind, setInd] = useState(() => read('rh.who') || []);
  const [fac, setFac] = useState(() => read(fKey));
  useEffect(() => {
    setFac(read(fKey));
    if (sync.isOffline) return;
    api.referenceIndicators().then((r) => { setInd(r.indicators); write('rh.who', r.indicators); }).catch(() => {});
    api.referenceFacilities(district?.id || '').then((r) => { setFac(r); write(fKey, r); }).catch(() => {});
  }, [fKey, sync.isOffline]); // eslint-disable-line react-hooks/exhaustive-deps

  const lang = getLang();
  const items = ORDER.map((k) => ind.find((x) => x.key === k)).filter(Boolean);
  const where = district ? (lang === 'ne' && district.nameNe ? district.nameNe : district.name) : t('Nepal');
  const shown = fac?.facilities?.filter((f) => !['Sub Health Post'].includes(f.type)).slice(0, 12) || [];

  if (!items.length && !fac) return null;
  return (
    <div className="mb-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      {items.length > 0 && (
        <Panel>
          <PanelHead icon={Globe2} title={t('Nepal: real national figures')} hint={t('World Health Organization')} />
          <ul className="grid grid-cols-2 sm:grid-cols-3">
            {items.map((x) => (
              <li key={x.key} className="border-t border-line-soft px-4 py-3.5 [&:nth-child(-n+2)]:border-t-0 sm:[&:nth-child(3)]:border-t-0">
                <div className="font-condensed text-[24px] leading-tight font-semibold">
                  {x.unit === 'people' ? num(Math.round(x.value).toLocaleString('en-US')) : num(x.display)}{x.unit === '%' && '%'}
                </div>
                <div className="mt-0.5 text-[13px] leading-snug text-ink-2">{t(LABELS[x.key] || x.name)}</div>
                <div className="mt-1 text-[12px] text-ink-soft">{num(x.year)}{UNITS[x.unit] ? ` · ${t(UNITS[x.unit])}` : ''}</div>
              </li>
            ))}
          </ul>
          <p className="border-t border-line-soft px-4 py-2.5 text-[12px] text-ink-soft">
            {t('Source:')} <a href={SOURCE_WHO} target="_blank" rel="noreferrer" className="text-pine">{t('WHO Global Health Observatory, Nepal')}</a>
          </p>
        </Panel>
      )}
      {fac && (
        <Panel>
          <PanelHead icon={Building2} title={t('Health facilities in {place}', { place: where })} hint={t('{n} in total', { n: num(fac.total.toLocaleString('en-US')) })} />
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 px-5 py-3.5 text-sm">
            {fac.counts.filter((c) => TYPES[c.type]).slice(0, 8).map((c) => (
              <li key={c.type} className="flex justify-between gap-2"><span className="text-ink-2">{t(TYPES[c.type])}</span><b>{num(c.n.toLocaleString('en-US'))}</b></li>
            ))}
          </ul>
          {shown.length > 0 && (
            <div className="border-t border-line-soft px-5 py-3">
              <div className="mb-1.5 text-[12px] font-semibold tracking-wide text-ink-soft uppercase">{t('Hospitals, health centres and health posts')}</div>
              <ul className="flex flex-wrap gap-1.5">
                {shown.map((f) => <li key={`${f.type}-${f.vdc}`} className="rounded-full bg-paper px-2.5 py-1 text-[12.5px] text-ink-2">{facilityName(f)}</li>)}
              </ul>
            </div>
          )}
          <p className="border-t border-line-soft px-5 py-2.5 text-[12px] text-ink-soft">
            {t('Source:')} <a href={SOURCE_HF} target="_blank" rel="noreferrer" className="text-pine">{t('Department of Health Services and Survey Department of Nepal, via WHO Nepal')}</a>
          </p>
        </Panel>
      )}
    </div>
  );
}

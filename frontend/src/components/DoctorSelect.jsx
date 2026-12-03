// Choose the doctor a patient is referred to. The list comes from the real doctor
// accounts that cover the ward; the last list is kept on the phone so it works offline.
import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { Select } from './ui.jsx';
import { t } from '../i18n/index.jsx';

const KEY = 'rh.doctors';
const cached = (ward) => { try { return JSON.parse(localStorage.getItem(KEY) || '{}')[ward] || null; } catch { return null; } };
const remember = (ward, list) => { try { const all = JSON.parse(localStorage.getItem(KEY) || '{}'); all[ward] = list; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* ignore */ } };

export function DoctorSelect({ ward, value, name, onChange, id }) {
  const [doctors, setDoctors] = useState(() => cached(ward) || []);
  const [state, setState] = useState(cached(ward) ? 'ready' : 'loading');
  useEffect(() => {
    let alive = true;
    api.doctors(ward).then((r) => { if (!alive) return; setDoctors(r.doctors); remember(ward, r.doctors); setState('ready'); })
      .catch(() => { if (alive) setState(cached(ward) ? 'ready' : 'offline'); });
    return () => { alive = false; };
  }, [ward]);
  // Keep showing an assigned doctor even if the list cannot be loaded right now.
  const options = value && !doctors.some((d) => d.id === value) ? [{ id: value, name: name || t('Assigned doctor') }, ...doctors] : doctors;
  return (
    <>
      <Select id={id} value={value || ''} onChange={(e) => {
        const d = options.find((x) => x.id === e.target.value);
        onChange(d ? d.id : '', d ? d.name : '');
      }}>
        <option value="">{state === 'loading' ? t('Loading doctors…') : t('No doctor yet')}</option>
        {options.map((d) => <option key={d.id} value={d.id}>{d.name}{d.area ? ` (${d.area})` : ''}</option>)}
      </Select>
      {state === 'offline' && <span className="text-xs text-ink-soft">{t('The list of doctors needs a connection once. You can choose a doctor later.')}</span>}
    </>
  );
}

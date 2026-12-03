// Shown once, right after the first "Continue with Google" of a new health worker or
// patient: the account exists and is signed in, it only needs its ward.
import { useState } from 'react';
import { MapPin, WifiOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../services/api.js';
import { AreaPicker } from './AreaPicker.jsx';
import { Button } from './ui.jsx';
import { isValidWard } from '../../../shared/areas.js';
import { t, tMsg } from '../i18n/index.jsx';

export const needsWard = (user) => Boolean(user) && ['worker', 'patient'].includes(user.role) && !(user.wards || []).length;

export function ChooseWard() {
  const { user, updateUser } = useAuth();
  const [ward, setWard] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const save = async () => {
    setError('');
    if (!isValidWard(ward)) return setError(t('Choose your province, district, municipality and ward.'));
    setBusy(true);
    try {
      const r = await api.chooseWard(ward);
      updateUser({ wards: r.user.wards });
    } catch (err) {
      setError(err.offline ? t('Choosing your ward needs an internet connection.') : tMsg(err.message));
    } finally { setBusy(false); }
    return undefined;
  };

  return (
    <div className="mx-auto max-w-[560px] py-6 md:py-12">
      <div className="rounded-3xl border border-line bg-surface p-6 shadow-[0_20px_50px_-35px_rgba(23,50,90,.5)] md:p-8">
        <span className="grid size-14 place-items-center rounded-2xl bg-pine text-white"><MapPin size={26} /></span>
        <h1 className="mt-5 font-display text-[26px] font-semibold leading-tight text-ink">
          {t('Welcome, {name}! One last step', { name: (user?.name || '').split(' ')[0] || user?.username })}
        </h1>
        <p className="mt-2 text-[16px] text-ink-2">
          {user?.role === 'patient'
            ? t('Choose the ward where you live, so your health volunteer can find your record.')
            : t('Choose the ward you work in. You will see and record the families of this ward.')}
        </p>
        {offline && (
          <p className="mt-4 flex items-start gap-2 rounded-md bg-marigold-wash px-3 py-2.5 text-sm text-marigold-deep">
            <WifiOff size={16} className="mt-0.5 flex-none" /> {t('Choosing your ward needs an internet connection.')}
          </p>
        )}
        <div className="mt-5 rounded-2xl border border-line p-4">
          <AreaPicker value={ward} onChange={setWard} level="ward" />
        </div>
        {error && <div role="alert" className="mt-4 rounded-md bg-lali-wash px-3.5 py-2.5 text-sm text-lali-deep">{error}</div>}
        <Button onClick={save} disabled={busy || !ward} className="mt-5 h-12 w-full rounded-xl text-base">
          {busy ? t('Saving…') : t('Save and continue')}
        </Button>
        <p className="mt-3 text-center text-[13px] text-ink-soft">{t('Only an administrator can change it later.')}</p>
      </div>
    </div>
  );
}

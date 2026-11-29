// Shown for a screen that needs the server (for example Analytics) when it is opened
// with no connection. Everything else in the app keeps working offline.
import { CloudOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { t } from '../i18n/index.jsx';
import { Button } from './ui.jsx';

export function NeedsInternet() {
  return (
    <div className="mx-auto max-w-[460px] py-16 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-full bg-marigold-wash text-marigold-deep"><CloudOff size={26} /></span>
      <h1 className="mt-4 text-xl font-semibold">{t('This screen needs the internet')}</h1>
      <p className="mt-2 text-ink-soft">{t('Analytics are calculated on the server. Patients, pregnancies, visits and syncing all keep working offline.')}</p>
      <div className="mt-6 flex justify-center gap-3">
        <Button onClick={() => window.location.reload()}>{t('Try again')}</Button>
        <Button as={Link} to="/" variant="ghost">{t('Back to dashboard')}</Button>
      </div>
    </div>
  );
}

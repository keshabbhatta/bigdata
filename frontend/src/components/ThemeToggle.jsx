// Sun / moon button that switches between light and dark mode.
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { isDark, toggleTheme, THEME_EVENT } from '../theme.js';
import { t } from '../i18n/index.jsx';
import { cx } from './ui.jsx';

/** tone="dark" on the navy bars, "light" on light headers. */
export function ThemeToggle({ tone = 'light', className }) {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const sync = () => setDark(isDark());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  const label = dark ? t('Switch to light mode') : t('Switch to dark mode');
  return (
    <button type="button" onClick={() => setDark(toggleTheme())} aria-label={label} title={label}
      className={cx('grid size-9 flex-none cursor-pointer place-items-center rounded-full transition-colors',
        tone === 'dark' ? 'border border-white/15 bg-white/10 text-white hover:bg-white/20' : 'border border-line bg-surface text-ink-2 hover:text-ink',
        className)}>
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

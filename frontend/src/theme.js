// Light / dark mode. The first visit follows the phone's setting; the sun/moon
// button saves a choice in this browser ('rh.theme').
const KEY = 'rh.theme';
export const THEME_EVENT = 'sewika:theme';
const BAR = { light: '#17325a', dark: '#090A10' };

const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const systemDark = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export const isDark = () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

export function applyTheme(choice = saved()) {
  const dark = choice ? choice === 'dark' : systemDark();
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? BAR.dark : BAR.light);
  window.dispatchEvent(new Event(THEME_EVENT));
  return dark;
}

export function toggleTheme() {
  const next = isDark() ? 'light' : 'dark';
  try { localStorage.setItem(KEY, next); } catch { /* private mode */ }
  return applyTheme(next);
}

/** Keep following the phone's setting while the person has not chosen one. */
export function watchSystemTheme() {
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!saved()) applyTheme(null); });
  applyTheme();
}

// App shell: a horizontal navigation bar on top (sticky), the connection
// ribbon under it when something needs attention, and the page content.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Users, Baby, ClipboardList, RefreshCw, GitMerge, BarChart3, ShieldCheck, LogOut, HeartPulse, ChevronDown, Info, Trash2, Menu, X, FlaskConical } from 'lucide-react';
import { useAuth, isStaff, ROLE_NAMES } from '../context/AuthContext.jsx';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { OFFLINE_READY_EVENT } from '../offline/serviceWorker.js';
import { ChooseWard, needsWard } from './ChooseWard.jsx';
import { SignalRibbon } from './SignalRibbon.jsx';
import { cx } from './ui.jsx';
import { scopesLabel, relativeTime, nameParts } from '../utils/format.js';
import { t, LanguageSwitcher } from '../i18n/index.jsx';
import { ThemeToggle } from './ThemeToggle.jsx';
import { AlertsBell } from './AlertsBell.jsx';

const BARS = { real: 4, '3g': 3, '2g': 2, flaky: 1, offline: 0 };

/** Compact connection status in the navbar; opens the Sync status page. */
function SyncChip() {
  const s = useSync();
  const navigate = useNavigate();
  let tone = 'ok';
  let label = t('Synced');
  if (s.state === 'syncing') { tone = 'sync'; label = t('Syncing'); }
  else if (s.isOffline) { tone = 'off'; label = s.pending ? t('Offline, {n} saved', { n: s.pending }) : t('Offline'); }
  else if (s.state === 'error' || s.state === 'auth') { tone = 'bad'; label = t('Sync problem'); }
  else if (s.pending) { tone = 'off'; label = t('{n} to sync', { n: s.pending }); }
  const bars = s.isOffline ? 0 : BARS[s.network] ?? 4;
  return (
    <button type="button" onClick={() => navigate('/sync')}
      title={s.lastSyncAt ? t('Last sync {time}', { time: relativeTime(s.lastSyncAt) }) : t('Not synced yet')}
      className={cx(
        'inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] font-semibold transition-all duration-300',
        tone === 'ok' && 'border-white/15 bg-white/10 text-mint hover:bg-white/15',
        tone === 'off' && 'border-marigold/40 bg-marigold text-night',
        tone === 'bad' && 'border-lali/40 bg-lali text-white',
        tone === 'sync' && 'stripes animate-flow border-mint/40 text-white',
      )}>
      <span className="flex h-3.5 items-end gap-[2px]" aria-hidden>
        {[4, 7, 10, 14].map((h, i) => (
          <i key={h} style={{ height: h, animationDelay: `${i * 0.15}s` }}
            className={cx('block w-[3px] rounded-[1px] bg-current', tone === 'sync' ? 'animate-climb' : i < bars ? 'opacity-100' : 'opacity-30')} />
        ))}
      </span>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function ConflictBell() {
  const { openConflicts } = useSync();
  return (
    <NavLink to="/conflicts" aria-label={t('Conflicts to review: {n}', { n: openConflicts })} title={t('Conflicts to review')}
      className={({ isActive }) => cx('relative grid size-10 flex-none place-items-center rounded-full border transition-colors sm:size-9',
        isActive ? 'border-white bg-surface text-ink' : 'border-white/15 bg-white/10 text-white hover:bg-white/20')}>
      <GitMerge size={17} />
      {openConflicts > 0 && (
        <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-lali px-1 text-[11px] font-bold text-white ring-2 ring-ink">
          <span className="absolute inset-0 animate-ping-soft rounded-full bg-lali" />
          <span className="relative">{openConflicts > 99 ? '99+' : openConflicts}</span>
        </span>
      )}
    </NavLink>
  );
}

/** Phones and tablets: the whole navigation, settings and account in a panel that slides in. */
function MobileMenu({ items, open, onClose }) {
  const { user, logout } = useAuth();
  const { openConflicts } = useSync();
  const location = useLocation();
  const panel = useRef(null);
  useEffect(() => { onClose(); }, [location.pathname, onClose]);
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.querySelector('a, button')?.focus();
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = overflow; };
  }, [open, onClose]);
  if (!open) return null;
  const link = ({ isActive }) => cx('flex min-h-12 items-center gap-3 rounded-xl px-3.5 text-[15px] font-semibold no-underline transition-colors',
    isActive ? 'bg-pine-wash text-pine' : 'text-ink hover:bg-paper');
  return (
    <div className="fixed inset-0 z-[60] xl:hidden">
      <div className="absolute inset-0 bg-night/50 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <nav ref={panel} aria-label={t('Main')} id="mobile-menu"
        className="absolute inset-y-0 left-0 flex w-[min(86vw,320px)] animate-slide-in-left flex-col overflow-y-auto bg-surface text-ink shadow-2xl">
        <div className="flex items-start gap-3 bg-brand px-4 pt-4 pb-3.5 text-white">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{user.name}</div>
            <div className="text-[13px] text-white/75">{t(ROLE_NAMES[user.role])}, {scopesLabel(user.wards)}</div>
          </div>
          <button type="button" onClick={onClose} aria-label={t('Close')} className="grid size-10 flex-none cursor-pointer place-items-center rounded-full bg-white/10 hover:bg-white/20">
            <X size={18} />
          </button>
        </div>
        <ul className="flex flex-col gap-0.5 p-2.5">
          {items.map((n) => (
            <li key={n.to}><NavLink to={n.to} end={n.end} className={link}><n.icon size={19} /> {t(n.label)}</NavLink></li>
          ))}
          {user.role !== 'patient' && (
            <li>
              <NavLink to="/conflicts" className={link}>
                <GitMerge size={19} /> {t('Conflicts to review')}
                {openConflicts > 0 && <span className="ml-auto grid h-6 min-w-6 place-items-center rounded-full bg-lali px-1.5 text-[12px] font-bold text-white">{openConflicts}</span>}
              </NavLink>
            </li>
          )}
          <li><NavLink to="/sync" className={link}><RefreshCw size={19} /> {t('Sync status')}</NavLink></li>
          <li><NavLink to="/home" className={link}><Info size={19} /> {t('About the project')}</NavLink></li>
        </ul>
        <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3">
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
        <div className="border-t border-line-soft p-2.5">
          <button type="button" onClick={() => logout()} className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 text-left text-[15px] font-semibold text-lali-deep hover:bg-lali-wash">
            <LogOut size={19} /> {t('Sign out')}
          </button>
          <button type="button" onClick={() => {
            if (window.confirm(t('Remove your records from this phone? Changes that have not synced yet will be lost. Use this on a shared phone.'))) logout({ removeData: true });
          }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 text-left text-[13px] text-ink-soft hover:bg-lali-wash">
            <Trash2 size={16} /> {t('Sign out and remove my data from this phone')}
          </button>
        </div>
      </nav>
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const { initials, short } = nameParts(user.name);
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu"
        className="flex h-9 cursor-pointer items-center gap-2 rounded-full border border-white/15 bg-white/10 py-0 pr-2.5 pl-0.5 text-white transition-colors hover:bg-white/20">
        <span className="grid size-8 place-items-center rounded-full bg-marigold text-[13px] font-bold text-ink">{initials}</span>
        <span className="hidden max-w-[140px] truncate text-sm font-semibold md:inline">{short}</span>
        <ChevronDown size={15} className={cx('transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <div role="menu" className="absolute top-12 right-0 z-50 w-64 origin-top-right animate-pop overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
          <div className="bg-brand px-4 py-3.5 text-white">
            <div className="font-semibold">{user.name}</div>
            <div className="text-[13px] text-white/75">{t(ROLE_NAMES[user.role])}, {scopesLabel(user.wards)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-3">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
          <Link to="/sync" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-4 py-3 text-sm text-ink no-underline hover:bg-paper">
            <RefreshCw size={16} className="text-ink-soft" /> {t('Sync status')}
          </Link>
          <Link to="/home" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 border-t border-line-soft px-4 py-3 text-sm text-ink no-underline hover:bg-paper">
            <Info size={16} className="text-ink-soft" /> {t('About the project')}
          </Link>
          <button type="button" role="menuitem" onClick={() => logout()} className="flex w-full cursor-pointer items-center gap-2.5 border-t border-line-soft px-4 py-3 text-left text-sm text-lali-deep hover:bg-lali-wash">
            <LogOut size={16} /> {t('Sign out')}
          </button>
          <button type="button" role="menuitem" onClick={() => {
            if (window.confirm(t('Remove your records from this phone? Changes that have not synced yet will be lost. Use this on a shared phone.'))) logout({ removeData: true });
          }} className="flex w-full cursor-pointer items-start gap-2.5 px-4 pb-3 text-left text-[13px] text-ink-soft hover:bg-lali-wash">
            <Trash2 size={15} className="mt-0.5" /> {t('Sign out and remove my data from this phone')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Horizontal links with a highlight that slides to the active page. */
function NavLinks({ items, mobile }) {
  const location = useLocation();
  const box = useRef(null);
  const refs = useRef({});
  const [pill, setPill] = useState(null);

  const measure = useCallback(() => {
    const active = items.find((n) => (n.end ? location.pathname === n.to : location.pathname.startsWith(n.to)));
    const el = active && refs.current[active.to];
    setPill(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
    if (el && mobile) el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [items, location.pathname, mobile]);

  useLayoutEffect(() => { measure(); }, [measure]);
  useEffect(() => {
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  return (
    <nav ref={box} aria-label={t('Main')}
      className={cx('relative flex items-center gap-1', mobile && 'scrollbar-none overflow-x-auto px-3 pb-2.5 lg:hidden', !mobile && 'hidden xl:flex')}>
      {pill && (
        <span aria-hidden className="absolute top-0 h-10 rounded-full bg-white/12 ring-1 ring-white/15 transition-all duration-300 ease-out"
          style={{ left: pill.left, width: pill.width }}>
          <span className="absolute inset-x-4 -bottom-[1px] h-[3px] rounded-full bg-marigold" />
        </span>
      )}
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} ref={(el) => { refs.current[n.to] = el; }}
          className={({ isActive }) => cx(
            'relative z-10 flex h-10 flex-none items-center gap-2 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap no-underline transition-colors',
            isActive ? 'text-white' : 'text-white/65 hover:text-white',
          )}>
          <n.icon size={17} /> {t(n.label)}
        </NavLink>
      ))}
    </nav>
  );
}

export function Layout() {
  const { user } = useAuth();
  const location = useLocation();
  const toast = useToast();
  // Tell the user once, the moment the whole app is saved on this phone.
  useEffect(() => {
    const ready = () => toast(t('Sewika is saved on this phone. It now opens and works with no internet.'), 'ok');
    window.addEventListener(OFFLINE_READY_EVENT, ready);
    return () => window.removeEventListener(OFFLINE_READY_EVENT, ready);
  }, [toast]);
  const patient = user.role === 'patient';

  const items = patient
    ? [{ to: '/', label: 'My health', icon: HeartPulse, end: true }, { to: '/sync', label: 'Sync status', icon: RefreshCw }]
    : [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/patients', label: 'Patients', icon: Users },
      { to: '/maternal', label: 'Maternal health', icon: Baby },
      { to: '/visits', label: 'Visits', icon: ClipboardList },
      ...(isStaff(user) ? [{ to: '/lab-reports', label: 'Lab reports', icon: FlaskConical }] : []),
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      ...(isStaff(user) ? [{ to: '/admin', label: 'Admin', icon: ShieldCheck }] : []),
    ];

  useEffect(() => { window.scrollTo({ top: 0 }); }, [location.pathname]);
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-40">
        <div className="bg-brand text-white shadow-[0_10px_30px_-14px_rgba(18,32,58,.7)]">
          <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-2 px-3 sm:gap-3 sm:px-4 md:px-8">
            <button type="button" onClick={() => setMenu(true)} aria-label={t('Open menu')} aria-expanded={menu} aria-controls="mobile-menu"
              className="grid size-10 flex-none cursor-pointer place-items-center rounded-full text-white hover:bg-white/10 xl:hidden">
              <Menu size={22} />
            </button>
            <Link to="/home" aria-label={t('Sewika home page')} title={t('Sewika home page')} className="flex flex-none items-center gap-2.5 rounded-xl text-white no-underline transition-opacity hover:opacity-90 sm:mr-2">
              <img src="/images/sewikalogo-cropped.png" alt="" className="h-9 w-12 object-contain" />
              <span className="hidden leading-tight sm:block">
                <strong className="block font-condensed text-[15px] font-semibold tracking-wide whitespace-nowrap sm:text-lg">Sewika</strong>
                <span className="hidden text-[11px] text-white/60 sm:block xl:hidden">{t('Community health records')}</span>
              </span>
            </Link>
            <NavLinks items={items} />
            <div className="ml-auto flex flex-none items-center gap-1.5 sm:gap-2">
              {/* Phones: language and theme are in the side menu. Wide screens: in the account menu. */}
              <div className="hidden items-center gap-2 lg:flex xl:hidden">
                <LanguageSwitcher tone="dark" />
                <ThemeToggle tone="dark" />
              </div>
              <SyncChip />
              {!patient && <ConflictBell />}
              <AlertsBell />
              <div className="hidden sm:block"><UserMenu /></div>
            </div>
          </div>
        </div>
        <SignalRibbon />
      </header>
      <MobileMenu items={items} open={menu} onClose={closeMenu} />

      <main key={location.pathname} className="mx-auto w-full max-w-[1280px] animate-page-in px-4 pt-6 pb-16 md:px-8 md:pt-8">
        {needsWard(user) ? <ChooseWard /> : <Outlet />}
      </main>
    </div>
  );
}

// Public home page ("Sajilo" design): a short promise, one main action, real photos of
// health work in Nepal, and "I am a…" tiles that open the right sign-in.
// The detailed explanations live on the three problem pages and in the project slides.
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  WifiOff, BatteryLow, Users, Smartphone, HardDrive, RefreshCw, Footprints, Stethoscope, HeartPulse,
  ArrowRight, CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button } from '../components/ui.jsx';
import { Slideshow } from '../components/Photo.jsx';
import { HERO_SLIDES } from '../content/photos.js';
import { t, num, LanguageSwitcher } from '../i18n/index.jsx';

const PROBLEMS = [
  { slug: 'signal', icon: WifiOff, title: 'The signal comes and goes' },
  { slug: 'power', icon: BatteryLow, title: 'Power cuts that last days' },
  { slug: 'shared-records', icon: Users, title: 'Two workers, one family' },
];

const ROLES = [
  { tab: 'worker', icon: Footprints, tone: 'bg-pine text-white', title: 'I am a health volunteer', text: 'Register mothers and record visits, even with no signal.' },
  { tab: 'doctor', icon: Stethoscope, tone: 'bg-sky text-white', title: 'I am a doctor', text: 'See high-risk pregnancies first and decide between different readings.' },
  { tab: 'patient', icon: HeartPulse, tone: 'bg-lali text-white', title: 'I am a mother', text: 'See your pregnancy week, next check-up and danger signs.' },
];

const STEPS = [
  { icon: Smartphone, title: 'Record anywhere', text: 'Write down visits in the village, even in airplane mode.' },
  { icon: HardDrive, title: 'Kept on the phone', text: 'Everything stays safe on the phone, even if the battery runs out.' },
  { icon: RefreshCw, title: 'Sent when there is signal', text: 'Records reach the health post by themselves. A doctor checks any different readings.' },
];

function Brand({ onClick, small }) {
  return (
    <Link to="/home" onClick={onClick} aria-label={t('Sewika home page')} className="flex items-center gap-2.5 text-ink no-underline">
      <img src="/favicon.svg" alt="" className={small ? 'size-8 rounded-[9px]' : 'size-10 rounded-[11px]'} />
      <span className="leading-none">
        <strong className="block font-display text-[19px] font-semibold tracking-tight">Sewika</strong>
        <span className="mt-1 block text-[12px] leading-none text-pine">सेविका</span>
      </span>
    </Link>
  );
}

export function Home() {
  const { session } = useAuth();
  const navigate = useNavigate();
  useEffect(() => { document.title = 'Sewika (सेविका) – Health records that work without a signal'; }, []);
  // The logo always brings you back to the very top of the home page.
  const toTop = (e) => {
    e.preventDefault();
    navigate('/home', { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const roleLink = (tab) => (session ? '/' : `/login?tab=${tab}`);

  return (
    <div className="min-h-full bg-white">
      {/* ---------- top bar: logo, language, sign in ---------- */}
      <header className="sticky top-0 z-40 border-b border-line-soft bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center gap-3 px-4 md:px-8">
          <Brand onClick={toTop} />
          <div className="ml-auto flex items-center gap-2">
            <LanguageSwitcher />
            {!session && (
              <span className="hidden sm:inline-flex">
                <Button as={Link} to="/login?mode=signup" variant="ghost" size="sm" className="h-10 rounded-xl px-4">{t('Create account')}</Button>
              </span>
            )}
            <Button as={Link} to={session ? '/' : '/login'} size="sm" className="h-10 rounded-xl px-4 text-[14px]">
              {session ? t('Open the app') : t('Sign in')}
            </Button>
          </div>
        </div>
      </header>

      {/* ---------- first screen: promise, two buttons, photos ---------- */}
      <section className="mx-auto grid max-w-[1160px] items-center gap-10 px-4 pt-8 pb-12 md:px-8 md:pt-14 md:pb-16 lg:grid-cols-[1fr_1.02fr] lg:gap-14">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full bg-pine-wash px-3 py-1 text-[14px] font-semibold text-pine-deep">
            <HeartPulse size={15} /> {t("For Nepal's female community health volunteers")}
          </p>
          <h1 className="mt-4 max-w-[16ch] font-display text-[36px] leading-[1.12] font-bold tracking-tight text-ink md:text-[52px]">
            {t('Health records that work without a signal')}
          </h1>
          <span aria-hidden className="mt-4 block h-1.5 w-16 rounded-full bg-marigold" />
          <p className="mt-5 max-w-[48ch] text-[18px] leading-relaxed text-ink-2">
            {t('Record mothers, pregnancies and visits anywhere. Sewika keeps everything on the phone and sends it when the network comes back.')}
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            {session ? (
              <Button as={Link} to="/" className="h-13 rounded-xl px-7 text-[17px]">{t('Open the app')} <ArrowRight size={19} /></Button>
            ) : (
              <>
                <Button as={Link} to="/login?mode=signup" className="h-13 rounded-xl px-7 text-[17px]">{t('Start now')} <ArrowRight size={19} /></Button>
                <Button as={Link} to="/login" variant="accent" className="h-13 rounded-xl px-7 text-[17px]">{t('Try the demo')}</Button>
              </>
            )}
          </div>
          <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-ink-2">
            {['Works fully offline', 'Syncs on weak 2G', 'Installs like an app'].map((txt) => (
              <li key={txt} className="flex items-center gap-2"><CheckCircle2 size={17} className="text-pine" /> {t(txt)}</li>
            ))}
          </ul>
        </div>
        <Slideshow photos={HERO_SLIDES} interval={5000} imgClassName="rounded-2xl" />
      </section>

      {/* ---------- who are you? ---------- */}
      <section className="bg-paper py-12 md:py-16">
        <div className="mx-auto max-w-[1160px] px-4 md:px-8">
          <h2 className="font-display text-[26px] font-semibold tracking-tight text-ink md:text-[32px]">{t('Who are you?')}</h2>
          <p className="mt-2 text-[17px] text-ink-soft">{t('Choose one to sign in to the right place.')}</p>
          <div className="mt-7 grid gap-4 md:grid-cols-3">
            {ROLES.map((r) => (
              <Link key={r.tab} to={roleLink(r.tab)}
                className="group flex items-start gap-4 rounded-2xl border border-line bg-white p-5 text-ink no-underline transition hover:-translate-y-0.5 hover:border-pine/40 hover:shadow-[0_14px_30px_-20px_rgba(11,111,147,.55)] md:flex-col md:p-6">
                <span className={`grid size-12 flex-none place-items-center rounded-2xl ${r.tone}`}><r.icon size={23} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[18px] font-semibold">{t(r.title)}</span>
                  <span className="mt-1 block text-[15px] text-ink-soft">{t(r.text)}</span>
                  <span className="mt-3 inline-flex items-center gap-1.5 text-[15px] font-semibold text-pine">
                    {session ? t('Open the app') : t('Sign in')} <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- how it works, in three steps ---------- */}
      <section className="py-12 md:py-16">
        <div className="mx-auto max-w-[1160px] px-4 md:px-8">
          <h2 className="font-display text-[26px] font-semibold tracking-tight text-ink md:text-[32px]">{t('How Sewika works')}</h2>
          <ol className="mt-7 grid list-none gap-4 p-0 md:grid-cols-3 md:gap-6">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4 md:flex-col">
                <span className="relative grid size-12 flex-none place-items-center rounded-2xl bg-pine-wash text-pine">
                  <s.icon size={22} />
                  <span className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-marigold text-[12px] font-bold text-ink">{num(String(i + 1))}</span>
                </span>
                <span>
                  <span className="block font-display text-[17px] font-semibold text-ink">{t(s.title)}</span>
                  <span className="mt-1 block text-[15px] text-ink-soft">{t(s.text)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ---------- last call to action ---------- */}
      {!session && (
        <section className="mx-auto max-w-[1160px] px-4 pb-14 md:px-8 md:pb-20">
          <div className="flex flex-col items-start gap-5 rounded-3xl bg-brand px-6 py-9 text-white md:flex-row md:items-center md:justify-between md:px-10">
            <div>
              <h2 className="font-display text-[24px] font-semibold tracking-tight md:text-[28px]">{t('Try Sewika now')}</h2>
              <p className="mt-1 max-w-[52ch] text-white/80">{t('Use a demo account, switch the phone to airplane mode, and keep working.')}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button as={Link} to="/login" variant="accent" className="h-12 rounded-xl px-6 text-base">{t('Try the demo')}</Button>
              <Button as={Link} to="/login?mode=signup" variant="light" className="h-12 rounded-xl px-6 text-base">{t('Create an account')}</Button>
            </div>
          </div>
        </section>
      )}

      {/* ---------- footer ---------- */}
      <footer className="border-t border-line-soft bg-paper text-[15px]">
        <div className="mx-auto grid max-w-[1160px] gap-9 px-4 py-11 sm:grid-cols-2 md:px-8 lg:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <Brand onClick={toTop} small />
            <p className="mt-4 max-w-[36ch] text-ink-soft">{t('Health records that work without a signal, for the volunteers who look after mothers in Nepal’s villages.')}</p>
          </div>
          <nav aria-label={t('About the project')}>
            <h3 className="text-sm font-semibold text-ink">{t('About the project')}</h3>
            <ul className="mt-3 space-y-2">
              {PROBLEMS.map((p) => (
                <li key={p.slug}><Link to={`/problems/${p.slug}`} className="inline-flex items-center gap-2 text-ink-soft no-underline hover:text-ink hover:underline"><p.icon size={15} /> {t(p.title)}</Link></li>
              ))}
            </ul>
          </nav>
          <nav aria-label={t('Use the app')}>
            <h3 className="text-sm font-semibold text-ink">{t('Use the app')}</h3>
            <ul className="mt-3 space-y-2">
              <li><Link to={session ? '/' : '/login'} className="text-ink-soft no-underline hover:text-ink hover:underline">{session ? t('Open the app') : t('Sign in')}</Link></li>
              {!session && <li><Link to="/login?mode=signup" className="text-ink-soft no-underline hover:text-ink hover:underline">{t('Create an account')}</Link></li>}
            </ul>
          </nav>
        </div>
        <div className="border-t border-line-soft">
          <div className="mx-auto flex max-w-[1160px] flex-col gap-2 px-4 py-5 text-[13px] text-ink-soft md:flex-row md:justify-between md:px-8">
            <span>© {num('2026')} Sewika. {t('Final-semester Big Data project.')} {t('Demo data is synthetic. Not for clinical use.')}</span>
            <span>{t('Photos from Wikimedia Commons, credited under each photo. The people shown are not users of this app.')}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

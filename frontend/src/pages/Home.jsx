// Public home page ("Sajilo" design): a short promise, one main action, real photos of
// health work in Nepal, and "I am a…" tiles that open the right sign-in.
// The detailed explanations live on the three problem pages and in the project slides.
import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  WifiOff, BatteryLow, Users, Smartphone, HardDrive, RefreshCw, Footprints, Stethoscope, HeartPulse,
  ArrowRight, CheckCircle2, WifiOff as NoSignal, CloudUpload, Wifi,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, cx } from '../components/ui.jsx';
import { Slideshow } from '../components/Photo.jsx';
import { HERO_SLIDES } from '../content/photos.js';
import { t, num, LanguageSwitcher } from '../i18n/index.jsx';
import { ThemeToggle } from '../components/ThemeToggle.jsx';

const PROBLEMS = [
  { slug: 'signal', icon: WifiOff, title: 'The signal comes and goes' },
  { slug: 'power', icon: BatteryLow, title: 'Power cuts that last days' },
  { slug: 'shared-records', icon: Users, title: 'Two workers, one family' },
];

const ROLES = [
  { tab: 'worker', icon: Footprints, tone: 'bg-pine text-white', title: 'I am a health volunteer', text: 'Register mothers and record visits, even with no signal.' },
  { tab: 'doctor', icon: Stethoscope, tone: 'bg-sky text-white', title: 'I am a doctor', text: 'See high-risk pregnancies first and decide between different readings.' },
  { tab: 'patient', icon: HeartPulse, tone: 'bg-lali text-white', title: 'I am a patient', text: 'See your next check-up and danger signs.' },
];

const STEPS = [
  { icon: Smartphone, title: 'Record anywhere', text: 'Write down visits in the village, even in airplane mode.' },
  { icon: HardDrive, title: 'Kept on the phone', text: 'Everything stays safe on the phone, even if the battery runs out.' },
  { icon: RefreshCw, title: 'Sent when there is signal', text: 'Records reach the health post by themselves. A doctor checks any different readings.' },
];

/** Small live badge on the photos that acts out what Sewika does: offline -> syncing -> synced. */
function SyncStatusChip() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setStep((n) => (n + 1) % 3), 2600);
    return () => clearInterval(timer);
  }, []);
  const states = [
    { icon: NoSignal, text: t('Offline. 3 visits saved on this phone'), tone: 'bg-marigold text-night' },
    { icon: CloudUpload, text: t('Signal found. Syncing 3 changes…'), tone: 'bg-surface text-pine-deep' },
    { icon: CheckCircle2, text: t('All changes synced'), tone: 'bg-pine text-white' },
  ];
  const s = states[step];
  return (
    <div aria-hidden className="pointer-events-none absolute top-3 left-3 z-10 sm:top-4 sm:left-4">
      <span key={step} className={cx('chip-pop inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-[13px] font-semibold shadow-[0_10px_24px_-12px_rgba(0,0,0,.6)] sm:text-[14px]', s.tone)}>
        <s.icon size={16} className={step === 1 ? 'animate-pulse' : ''} /> {s.text}
      </span>
    </div>
  );
}

/**
 * The tagline types itself, pauses, rubs out and types again. (Keshab's "Updated homepage visuals")
 * The full text stays in place, invisible, so the badge never changes size, and screen readers read it once.
 */
function TypingTagline({ text }) {
  const [typed, setTyped] = useState(text);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setTyped(text); return undefined; }
    const seg = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    const chars = seg ? Array.from(seg.segment(text), ({ segment }) => segment) : Array.from(text);
    let length = 0; let deleting = false; let pause = 0;
    setTyped('');
    const timer = setInterval(() => {
      if (pause > 0) { pause -= 1; return; }
      if (deleting) {
        length = Math.max(0, length - 1);
        setTyped(chars.slice(0, length).join(''));
        if (length === 0) { deleting = false; pause = 10; }
        return;
      }
      if (length === chars.length) { deleting = true; pause = 60; return; }
      length += 1;
      setTyped(chars.slice(0, length).join(''));
    }, 45);
    return () => clearInterval(timer);
  }, [text]);
  return (
    <span className="relative inline-block">
      <span className="sr-only">{text}</span>
      <span aria-hidden className="invisible">{text}</span>
      <span aria-hidden className="absolute inset-0 whitespace-nowrap">
        {typed}<span className="ml-px inline-block h-[1em] translate-y-0.5 border-r-2 border-pine motion-safe:animate-pulse" />
      </span>
    </span>
  );
}

function Brand({ onClick, small }) {
  return (
    <Link to="/home" onClick={onClick} aria-label={t('Sewika home page')} className="flex items-center gap-2.5 text-ink no-underline">
      <img src="/images/sewikalogo-cropped.png" alt="" className={small ? 'h-8 w-10 object-contain' : 'h-10 w-12 object-contain'} />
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
  // Coming from another page (the app's logo, "Back to home"): always start at the very top.
  useLayoutEffect(() => { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }, []);
  useLayoutEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;

    const root = document.documentElement;
    const observer = new IntersectionObserver((entries, currentObserver) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        currentObserver.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -48px 0px' });

    root.classList.add('scroll-reveal-ready');
    document.querySelectorAll('.scroll-in, .page-in').forEach((element) => observer.observe(element));

    return () => {
      observer.disconnect();
      root.classList.remove('scroll-reveal-ready');
    };
  }, [session]);
  // The logo always brings you back to the very top of the home page.
  const toTop = (e) => {
    e.preventDefault();
    navigate('/home', { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const roleLink = (tab) => (session ? '/' : `/login?tab=${tab}`);

  return (
    <div className="min-h-full bg-surface">
      {/* ---------- top bar: logo, language, sign in ---------- */}
      <header className="sticky top-0 z-40 border-b border-line-soft bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 md:px-8 xl:px-12">
          <Brand onClick={toTop} />
          <div className="ml-auto flex items-center gap-2">
            <LanguageSwitcher />
            <ThemeToggle />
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
      <section className="page-out mx-auto grid max-w-[1440px] items-center gap-10 px-4 pt-8 pb-20 md:px-8 md:pt-14 md:pb-28 lg:grid-cols-[1fr_1.02fr] lg:gap-14 xl:gap-20 xl:px-12">
        <div>
          <p className="rise-seq text-[14px] font-semibold text-pine-deep" style={{ '--d': 0 }}>
            <TypingTagline text={t("For Nepal's female community health volunteers")} />
          </p>
          <h1 style={{ '--d': 1 }} className="rise-seq mt-4 max-w-[20ch] font-display text-[36px] leading-[1.12] font-bold tracking-tight text-ink md:text-[52px]">
            {t('Health records that work without a signal')}
          </h1>
          <span aria-hidden className="draw-line mt-4 block h-1.5 w-16 rounded-full bg-marigold" />
          <p style={{ '--d': 2 }} className="rise-seq mt-5 max-w-[48ch] text-[18px] leading-relaxed text-ink-2">
            {t('Record mothers, pregnancies and visits anywhere. Sewika keeps everything on the phone and sends it when the network comes back.')}
          </p>
          <div style={{ '--d': 3 }} className="rise-seq mt-7 flex flex-wrap gap-3">
            {session ? (
              <Button as={Link} to="/" className="cta-sunset cta-glow h-13 rounded-xl px-7 text-[17px] hover:brightness-110">{t('Open the app')} <ArrowRight size={19} /></Button>
            ) : (
              <>
                <Button as={Link} to="/login?mode=signup" variant="electric" className="shine h-13 rounded-xl px-7 text-[17px] hover:brightness-110">{t('Start now')} <ArrowRight size={19} /></Button>
                <Button as={Link} to="/login" variant="accent" className="h-13 rounded-xl px-7 text-[17px]">{t('Try the demo')}</Button>
              </>
            )}
          </div>
          <ul style={{ '--d': 4 }} className="rise-seq mt-7 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-ink-2">
            {['Works fully offline', 'Syncs on weak 2G', 'Installs like an app'].map((txt) => (
              <li key={txt} className="flex items-center gap-2"><CheckCircle2 size={17} className="text-pine" /> {t(txt)}</li>
            ))}
          </ul>
        </div>
        <div style={{ '--d': 2 }} className="rise-seq relative">
          <SyncStatusChip />
          <Slideshow photos={HERO_SLIDES} interval={5000} imgClassName="rounded-2xl" />
        </div>
      </section>

      {/* ---------- who are you? ---------- */}
      <section className="sheet page-in z-[1] -mt-12 bg-paper pt-12 pb-24 md:pt-16 md:pb-32">
        <div className="mx-auto max-w-[1440px] px-4 md:px-8 xl:px-12">
          <h2 className="scroll-in font-display text-[26px] font-semibold tracking-tight text-ink md:text-[32px]">{t('Who are you?')}</h2>
          <p className="scroll-in mt-2 text-[17px] text-ink-soft">{t('Choose one to sign in to the right place.')}</p>
          <div className="mt-7 grid gap-4 md:grid-cols-3">
            {ROLES.map((r) => (
              <Link key={r.tab} to={roleLink(r.tab)}
                className="scroll-in group flex items-start gap-4 rounded-2xl border border-line bg-surface p-5 text-ink no-underline transition active:scale-[.98] hover:-translate-y-1 hover:border-pine/40 hover:shadow-[0_14px_30px_-20px_rgba(47,107,255,.55)] md:flex-col md:p-6">
                <span className={`hop-on-hover grid size-14 flex-none place-items-center rounded-2xl ${r.tone}`}><r.icon size={26} /></span>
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
      <section className="sheet page-in z-[2] -mt-12 bg-surface pt-12 pb-16 md:pt-16 md:pb-20">
        <div className="mx-auto max-w-[1440px] px-4 md:px-8 xl:px-12">
          <h2 className="scroll-in font-display text-[26px] font-semibold tracking-tight text-ink md:text-[32px]">{t('How Sewika works')}</h2>
          <div className="relative mt-8">
            {/* dotted path from step 1 to step 3, with a record travelling along it */}
            <div aria-hidden className="absolute top-6 left-6 hidden h-0 w-[calc((100%+24px)*2/3)] border-t-2 border-dashed border-pine/30 md:block">
              <span className="travel-dot absolute -mt-[8px] -ml-[7px] block size-3.5 rounded-full bg-marigold shadow-[0_0_0_5px_rgba(234,165,60,.25)]" />
            </div>
            <ol className="relative grid list-none gap-6 p-0 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="scroll-in relative flex gap-4 md:flex-col">
                  {/* phone: short dotted link down to the next step, with the record hopping along it */}
                  {i < STEPS.length - 1 && (
                    <span aria-hidden className="absolute top-14 left-6 h-[calc(100%-40px)] border-l-2 border-dashed border-pine/30 md:hidden">
                      <span className="travel-seg absolute -ml-[8px] block size-3.5 rounded-full bg-marigold shadow-[0_0_0_5px_rgba(234,165,60,.25)]" style={{ animationDelay: `${i * 1.8}s` }} />
                    </span>
                  )}
                  <span className="relative grid size-12 flex-none place-items-center rounded-2xl bg-pine-wash text-pine ring-4 ring-white">
                    <s.icon size={22} />
                    <span className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-marigold text-[12px] font-bold text-night">{num(String(i + 1))}</span>
                  </span>
                  <span>
                    <span className="block font-display text-[17px] font-semibold text-ink">{t(s.title)}</span>
                    <span className="mt-1 block text-[15px] text-ink-soft">{t(s.text)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ---------- last call to action ---------- */}
      {!session && (
        <section className="relative z-[2] mx-auto max-w-[1440px] bg-surface px-4 pb-24 md:px-8 md:pb-32 xl:px-12">
          <div className="scroll-in flex flex-col items-start gap-5 rounded-3xl bg-brand px-6 py-9 text-white md:flex-row md:items-center md:justify-between md:px-10">
            <div className="flex items-start gap-4">
              <span aria-hidden className="relative mt-1 grid size-12 flex-none place-items-center rounded-full bg-white/10 text-marigold">
                <span className="absolute inset-0 animate-ping-soft rounded-full bg-marigold/25" />
                <Wifi size={22} />
              </span>
              <div>
              <h2 className="font-display text-[24px] font-semibold tracking-tight md:text-[28px]">{t('Try Sewika now')}</h2>
              <p className="mt-1 max-w-[52ch] text-white/80">{t('Use a demo account, switch the phone to airplane mode, and keep working.')}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button as={Link} to="/login" variant="accent" className="h-12 rounded-xl px-6 text-base">{t('Try the demo')}</Button>
              <Button as={Link} to="/login?mode=signup" variant="light" className="h-12 rounded-xl px-6 text-base">{t('Create an account')}</Button>
            </div>
          </div>
        </section>
      )}

      {/* ---------- footer ---------- */}
      <footer className="sheet page-in z-[3] -mt-12 bg-paper text-[15px]">
        <div className="mx-auto grid max-w-[1440px] gap-9 px-4 py-11 sm:grid-cols-2 md:px-8 lg:grid-cols-[1.5fr_1fr_1fr] xl:px-12">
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
          <div className="mx-auto flex max-w-[1440px] flex-col gap-2 px-4 py-5 text-[13px] text-ink-soft md:flex-row md:justify-between md:px-8 xl:px-12">
            <span>© {num('2026')} Sewika. {t('Final-semester Big Data project.')} {t('Demo data is synthetic. Not for clinical use.')}</span>
            <span>{t('Photo credits and licenses are shown where required. The people shown are not users of this app.')}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

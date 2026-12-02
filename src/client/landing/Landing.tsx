import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { m } from 'motion/react';
import { BookMarked, FileSearch, Languages, MessagesSquare, ShieldCheck } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { useTheme } from '../lib/theme';
import { Logo } from '../components/app/domain';
import { Toggles } from '../components/app/AppShell';
import type { HeroPalette } from './Hero3D';

const Hero3D = lazy(() => import('./Hero3D'));

function canUse3D(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (window.innerWidth < 900) return false;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  if ((nav.deviceMemory ?? 8) < 4 || (nav.hardwareConcurrency ?? 8) < 4) return false;
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Static illustration of the same composition (reduced motion, no WebGL, small screens). */
function HeroFallback() {
  const lines = (x: number, y: number, n: number, hl: number[]) =>
    Array.from({ length: n }, (_, i) => {
      const w = 120 + ((i * 37) % 70);
      return (
        <g key={i}>
          {hl.includes(i) ? <rect x={x + 190 - w * 0.8} y={y + i * 16 - 5} width={w * 0.8 + 6} height={12} rx={2} fill="var(--accent)" opacity={0.55} /> : null}
          <rect x={x + 196 - w} y={y + i * 16} width={w} height={i === 0 ? 6 : 3.5} rx={1.5} fill="var(--text)" opacity={0.35} />
        </g>
      );
    });
  return (
    <svg viewBox="0 0 520 420" className="h-full w-full" aria-hidden>
      <ellipse cx="270" cy="392" rx="220" ry="18" fill="var(--text)" opacity="0.08" />
      <g transform="rotate(5 200 200)"><rect x="70" y="40" width="220" height="300" rx="6" fill="var(--surface)" stroke="var(--border)" />{lines(80, 70, 12, [7])}</g>
      <g transform="rotate(1.5 220 200)"><rect x="110" y="50" width="220" height="300" rx="6" fill="var(--surface)" stroke="var(--border)" />{lines(120, 80, 12, [4])}</g>
      <g transform="rotate(-2 250 200)"><rect x="150" y="60" width="220" height="300" rx="6" fill="var(--surface)" stroke="var(--border-strong)" />{lines(160, 90, 13, [2, 6, 9])}</g>
      <g transform="translate(390 220)">
        <rect x="0" y="80" width="26" height="70" rx="4" fill="var(--primary-soft)" stroke="var(--primary)" strokeOpacity="0.25" />
        <rect x="36" y="45" width="26" height="105" rx="4" fill="var(--primary-soft)" stroke="var(--primary)" strokeOpacity="0.25" />
        <rect x="72" y="0" width="26" height="150" rx="4" fill="var(--accent)" />
        <rect x="-8" y="150" width="114" height="6" rx="3" fill="var(--primary)" />
      </g>
    </svg>
  );
}

const FEATURES = [
  { icon: FileSearch, title: 'landing.f1.title', body: 'landing.f1.body' },
  { icon: BookMarked, title: 'landing.f2.title', body: 'landing.f2.body' },
  { icon: MessagesSquare, title: 'landing.f3.title', body: 'landing.f3.body' },
  { icon: Languages, title: 'landing.f4.title', body: 'landing.f4.body' },
] as const;

export default function Landing() {
  const { t } = useI18n();
  const { resolved } = useTheme();
  const [use3D, setUse3D] = useState(false);
  const [lost, setLost] = useState(false);
  useEffect(() => setUse3D(canUse3D()), []);

  const palette = useMemo<HeroPalette>(() => {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string) => css.getPropertyValue(name).trim() || '#888888';
    return {
      paper: resolved === 'dark' ? '#1d2737' : '#fffdf8',
      ink: v('--text'),
      highlight: '#f2c94c',
      primary: v('--primary'),
      primarySoft: resolved === 'dark' ? '#2a3d5e' : '#dfe7f5',
      accent: '#f2c94c',
      shadow: resolved === 'dark' ? '#000000' : '#15202e',
    };
  }, [resolved]);

  return (
    <div className="min-h-dvh overflow-x-hidden bg-bg">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <div className="flex items-center gap-2">
          <Toggles />
          <Link to="/auth" className="rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-sunken">{t('landing.signIn')}</Link>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-6 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pt-12">
          <div>
            <m.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="mb-4 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-muted">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden />
              {t('landing.eyebrow')}
            </m.p>
            <m.h1 initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.05, ease: [0.22, 1, 0.36, 1] }} className="text-[34px] font-semibold leading-[1.2] sm:text-5xl sm:leading-[1.15]">
              {t('landing.title')}
            </m.h1>
            <m.p initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.12, ease: [0.22, 1, 0.36, 1] }} className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted">
              {t('landing.subtitle')}
            </m.p>
            <m.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.18 }} className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/auth?mode=signup" className="inline-flex h-12 items-center rounded-md bg-primary px-6 text-[15px] font-semibold text-on-primary shadow-2 transition-colors hover:bg-primary-hover">
                {t('landing.cta')}
              </Link>
              <Link to="/auth" className="inline-flex h-12 items-center rounded-md border border-line-strong bg-surface px-6 text-[15px] font-medium text-ink hover:bg-sunken">
                {t('landing.signIn')}
              </Link>
            </m.div>
            <p className="mt-6 inline-flex items-center gap-2 text-sm text-muted">
              <ShieldCheck className="size-4 text-success" aria-hidden />
              <span className="mark-evidence font-medium text-ink">{t('landing.principle')}</span>
            </p>
          </div>
          <div className="relative aspect-[5/4] w-full">
            {use3D && !lost ? (
              <Suspense fallback={<HeroFallback />}>
                <Hero3D palette={palette} reduced={false} onContextLost={() => setLost(true)} />
              </Suspense>
            ) : (
              <HeroFallback />
            )}
          </div>
        </section>

        <section className="border-t border-line bg-surface/60">
          <div className="mx-auto grid max-w-6xl gap-6 px-5 py-14 sm:grid-cols-2 sm:px-8 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, body }, i) => (
              <m.article key={title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.25 + i * 0.06 }}>
                <span className="mb-3 flex size-10 items-center justify-center rounded-md bg-primary-soft text-primary"><Icon className="size-5" aria-hidden /></span>
                <h2 className="text-base font-semibold">{t(title)}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{t(body)}</p>
              </m.article>
            ))}
          </div>
        </section>
      </main>
      <footer className="mx-auto max-w-6xl px-5 py-8 text-xs text-subtle sm:px-8">{t('landing.footer')}</footer>
    </div>
  );
}

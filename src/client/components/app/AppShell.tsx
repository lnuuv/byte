import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { AnimatePresence, m } from 'motion/react';
import {
  BookOpenText, ClipboardCheck, FileText, History, LayoutDashboard, Languages, LogOut, Menu, MessageCircleQuestion,
  Monitor, Moon, ScanSearch, Settings, Sun, X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '../../lib/i18n';
import { useTheme } from '../../lib/theme';
import { supabase } from '../../lib/supabase';
import { api } from '../../lib/api';
import type { Meta } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { IconButton, cx } from '../ui';
import { Logo } from './domain';

interface NavItem { to: string; label: MessageKey; icon: ReactNode; end?: boolean }
const NAV: Array<{ group?: MessageKey; items: NavItem[] }> = [
  { items: [{ to: '/', label: 'nav.dashboard', icon: <LayoutDashboard className="size-[18px]" />, end: true }] },
  {
    group: 'nav.group.teach',
    items: [
      { to: '/knowledge', label: 'nav.knowledge', icon: <BookOpenText className="size-[18px]" /> },
      { to: '/assignments', label: 'nav.assignments', icon: <FileText className="size-[18px]" /> },
      { to: '/assistant', label: 'nav.assistant', icon: <MessageCircleQuestion className="size-[18px]" /> },
    ],
  },
  {
    group: 'nav.group.assess',
    items: [
      { to: '/assessments', label: 'nav.assessment', icon: <ClipboardCheck className="size-[18px]" /> },
      { to: '/detector', label: 'nav.detector', icon: <ScanSearch className="size-[18px]" /> },
    ],
  },
  {
    group: 'nav.group.records',
    items: [
      { to: '/history', label: 'nav.history', icon: <History className="size-[18px]" /> },
      { to: '/settings', label: 'nav.settings', icon: <Settings className="size-[18px]" /> },
    ],
  },
];

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/meta'), staleTime: 5 * 60_000 });
}

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t('nav.menu')} className="flex flex-col gap-5">
      {NAV.map((section, i) => (
        <div key={i}>
          {section.group ? <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-subtle">{t(section.group)}</p> : null}
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) => cx(
                    'group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                    isActive ? 'bg-primary-soft font-semibold text-primary' : 'text-muted hover:bg-sunken hover:text-ink',
                  )}
                >
                  {({ isActive }) => (
                    <>
                      {isActive ? <span className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-accent" aria-hidden /> : null}
                      <span aria-hidden>{item.icon}</span>
                      <span>{t(item.label)}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function UserBlock() {
  const { t } = useI18n();
  const meta = useMeta();
  const name = meta.data?.user.profile?.display_name || meta.data?.user.email || '';
  return (
    <div className="flex items-center gap-2.5 rounded-md border border-line bg-surface px-2.5 py-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-semibold text-on-primary" aria-hidden>
        {name.slice(0, 1).toUpperCase() || '·'}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">{name}</p>
        <p className="truncate text-[11px] text-subtle ltr-run">{meta.data?.user.email}</p>
      </div>
      <IconButton label={t('nav.signOut')} onClick={() => void supabase().auth.signOut()}><LogOut className="size-4" /></IconButton>
    </div>
  );
}

export function Toggles() {
  const { t, locale, setLocale } = useI18n();
  const { pref, setPref } = useTheme();
  const nextTheme = pref === 'light' ? 'dark' : pref === 'dark' ? 'system' : 'light';
  const ThemeIcon = pref === 'light' ? Sun : pref === 'dark' ? Moon : Monitor;
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
        className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted hover:bg-sunken hover:text-ink"
        aria-label={`${t('common.language')}: ${locale === 'ar' ? 'English' : 'العربية'}`}
      >
        <Languages className="size-4" aria-hidden />
        <span lang={locale === 'ar' ? 'en' : 'ar'}>{locale === 'ar' ? 'EN' : 'ع'}</span>
      </button>
      <IconButton label={`${t('common.theme')}: ${t(`common.${nextTheme}` as MessageKey)}`} onClick={() => setPref(nextTheme)}>
        <ThemeIcon className="size-4" />
      </IconButton>
    </div>
  );
}

export function AppShell() {
  const { t, dir } = useI18n();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  const routeKey = location.pathname.split('/').slice(0, 3).join('/');

  return (
    <div className="min-h-dvh bg-bg">
      <a href="#main" className="sr-only z-[70] rounded-md bg-primary px-3 py-2 text-on-primary focus:not-sr-only focus:fixed focus:start-3 focus:top-3">{t('nav.skip')}</a>

      {/* Desktop sidebar (inline-start: right in Arabic, left in English) */}
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-[248px] flex-col border-e border-line bg-bg px-3 pb-3 pt-4 lg:flex">
        <div className="mb-6 px-2"><Logo /></div>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin"><SideNav /></div>
        <div className="mt-3"><UserBlock /></div>
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {open ? (
          <m.div className="fixed inset-0 z-40 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            <div className="absolute inset-0 bg-[var(--overlay)]" onClick={() => setOpen(false)} aria-hidden />
            <m.aside
              role="dialog"
              aria-modal="true"
              aria-label={t('nav.menu')}
              className="absolute inset-y-0 start-0 flex w-[82%] max-w-[300px] flex-col bg-bg px-3 pb-3 pt-4 shadow-3"
              initial={{ x: dir === 'rtl' ? '100%' : '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: dir === 'rtl' ? '100%' : '-100%', transition: { duration: 0.18, ease: [0.55, 0, 1, 0.45] } }}
              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="mb-6 flex items-center justify-between px-2">
                <Logo />
                <IconButton label={t('nav.close')} onClick={() => setOpen(false)} autoFocus><X className="size-5" /></IconButton>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto scroll-thin"><SideNav onNavigate={() => setOpen(false)} /></div>
              <div className="mt-3"><UserBlock /></div>
            </m.aside>
          </m.div>
        ) : null}
      </AnimatePresence>

      <div className="lg:ps-[248px]">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur-md sm:px-6 no-print">
          <div className="flex items-center gap-2 lg:hidden">
            <IconButton label={t('nav.menu')} onClick={() => setOpen(true)} aria-expanded={open}><Menu className="size-5" /></IconButton>
            <Logo withText />
          </div>
          <div className="hidden lg:block" />
          <Toggles />
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1400px] px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8">
          <m.div key={routeKey} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
            <Outlet />
          </m.div>
        </main>
      </div>
    </div>
  );
}

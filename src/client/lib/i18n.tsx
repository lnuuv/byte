import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, type MessageKey } from '../i18n/en';
import { ar } from '../i18n/ar';
import { ApiError } from './api';

export type Locale = 'ar' | 'en';
const dictionaries: Record<Locale, Record<MessageKey, string>> = { ar, en };

interface I18n {
  locale: Locale;
  dir: 'rtl' | 'ltr';
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** Translates a stable server/error code if a translation exists. */
  tCode: (prefix: string, code: string | null | undefined, fallback?: string) => string;
  errorMessage: (err: unknown) => string;
  fmtDate: (iso: string | null | undefined, withTime?: boolean) => string;
  fmtNumber: (n: number, opts?: Intl.NumberFormatOptions) => string;
}

const Ctx = createContext<I18n | null>(null);
const STORAGE_KEY = 'btec-ai.locale';

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'ar' || saved === 'en') return saved;
  } catch { /* storage unavailable */ }
  return 'ar';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try { localStorage.setItem(STORAGE_KEY, l); } catch { /* ignore */ }
  }, []);

  const value = useMemo<I18n>(() => {
    const dict = dictionaries[locale];
    const t: I18n['t'] = (key, vars) => {
      let s: string = dict[key] ?? en[key] ?? key;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
      return s;
    };
    const tCode: I18n['tCode'] = (prefix, code, fallback) => {
      if (!code) return fallback ?? '';
      const key = `${prefix}.${code}` as MessageKey;
      return (dict as Record<string, string>)[key] ?? fallback ?? code;
    };
    const numberLocale = locale === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
    return {
      locale,
      dir,
      setLocale,
      t,
      tCode,
      errorMessage(err) {
        if (err instanceof ApiError) {
          const known = (dict as Record<string, string>)[`err.${err.code}`];
          if (known) return known;
          return locale === 'en' ? err.message : `${dict['err.generic']} (${err.message})`;
        }
        if (err instanceof TypeError) return dict['err.network'];
        return dict['err.generic'];
      },
      fmtDate(iso, withTime = true) {
        if (!iso) return '—';
        return new Intl.DateTimeFormat(numberLocale, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(new Date(iso));
      },
      fmtNumber(n, opts) {
        return new Intl.NumberFormat(numberLocale, opts).format(n);
      },
    };
  }, [locale, dir, setLocale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside provider');
  return v;
}

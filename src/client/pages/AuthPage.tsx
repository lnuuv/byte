import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { publicConfig, supabase } from '../lib/supabase';
import { Alert, Button, Field, Input } from '../components/ui';
import { Logo } from '../components/app/domain';
import { Toggles } from '../components/app/AppShell';

type Mode = 'signin' | 'signup' | 'forgot' | 'reset';

export default function AuthPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const { recovery, clearRecovery } = useAuth();
  const navigate = useNavigate();
  const mode: Mode = recovery ? 'reset' : ((params.get('mode') as Mode) ?? 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const setMode = (m: Mode) => {
    setError(null);
    setInfo(null);
    setParams(m === 'signin' ? {} : { mode: m });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    const sb = supabase();
    try {
      if (mode === 'signin') {
        const { error: err } = await sb.auth.signInWithPassword({ email, password });
        if (err) throw err;
        navigate('/', { replace: true });
      } else if (mode === 'signup') {
        const { data, error: err } = await sb.auth.signUp({
          email, password, options: { data: { display_name: name || undefined }, emailRedirectTo: `${location.origin}/auth` },
        });
        if (err) throw err;
        if (data.session) navigate('/', { replace: true });
        else setInfo(t('auth.checkEmail'));
      } else if (mode === 'forgot') {
        const { error: err } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth?mode=reset` });
        if (err) throw err;
        setInfo(t('auth.resetSent'));
      } else {
        const { error: err } = await sb.auth.updateUser({ password });
        if (err) throw err;
        clearRecovery();
        setInfo(t('auth.passwordUpdated'));
        navigate('/', { replace: true });
      }
    } catch (err) {
      setError((err as Error).message || t('err.generic'));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'signup' ? t('auth.signUp') : mode === 'forgot' ? t('auth.forgot') : mode === 'reset' ? t('auth.setPassword') : t('auth.welcomeBack');

  return (
    <div className="grid min-h-dvh bg-bg lg:grid-cols-[1fr_minmax(420px,520px)]">
      <aside className="paper-grain relative hidden flex-col justify-between border-e border-line bg-sunken p-10 lg:flex">
        <Link to="/welcome" aria-label="BTEC AI"><Logo /></Link>
        <blockquote className="max-w-md">
          <p className="quote-text text-2xl text-ink"><span className="mark-evidence">{t('landing.principle')}</span></p>
          <p className="mt-4 text-sm text-muted">{t('auth.teacherOnly')}</p>
        </blockquote>
        <p className="text-xs text-subtle">{t('landing.footer')}</p>
      </aside>
      <main className="flex flex-col px-6 py-6 sm:px-10">
        <div className="flex items-center justify-between lg:justify-end">
          <Link to="/welcome" className="lg:hidden" aria-label="BTEC AI"><Logo /></Link>
          <Toggles />
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {publicConfig?.accessRestricted ? <p className="mt-2 text-sm text-muted">{t('auth.restricted')}</p> : null}
          <form onSubmit={submit} className="mt-6 flex flex-col gap-4" noValidate={false}>
            {mode === 'signup' ? (
              <Field label={t('auth.displayName')} htmlFor="name" optionalLabel={t('common.optional')}>
                <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />
              </Field>
            ) : null}
            {mode !== 'reset' ? (
              <Field label={t('auth.email')} htmlFor="email" required>
                <Input id="email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
              </Field>
            ) : null}
            {mode !== 'forgot' ? (
              <Field label={mode === 'reset' ? t('auth.newPassword') : t('auth.password')} htmlFor="password" required hint={mode !== 'signin' ? t('auth.passwordHint') : undefined}>
                <Input id="password" type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} minLength={mode === 'signin' ? undefined : 8} required />
              </Field>
            ) : null}
            {error ? <Alert tone="danger">{error}</Alert> : null}
            {info ? <Alert tone="success">{info}</Alert> : null}
            <Button type="submit" size="lg" loading={busy} className="mt-1 w-full">
              {mode === 'signup' ? t('auth.signUp') : mode === 'forgot' ? t('auth.sendReset') : mode === 'reset' ? t('auth.setPassword') : t('auth.signIn')}
            </Button>
          </form>
          <div className="mt-6 flex flex-col gap-2 text-sm">
            {mode === 'signin' ? (
              <>
                <button type="button" onClick={() => setMode('forgot')} className="w-fit text-primary hover:underline">{t('auth.forgot')}</button>
                <p className="text-muted">{t('auth.noAccount')} <button type="button" onClick={() => setMode('signup')} className="font-medium text-primary hover:underline">{t('auth.signUp')}</button></p>
              </>
            ) : mode !== 'reset' ? (
              <p className="text-muted">{t('auth.haveAccount')} <button type="button" onClick={() => setMode('signin')} className="font-medium text-primary hover:underline">{t('auth.signIn')}</button></p>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}

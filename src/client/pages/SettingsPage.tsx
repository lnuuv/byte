import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleSlash, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useTheme, type ThemePref } from '../lib/theme';
import { Alert, Badge, Button, Card, Field, Input, Select, SectionTitle, Skeleton, useToast } from '../components/ui';
import { PageHeader } from '../components/app/domain';
import { useMeta } from '../components/app/AppShell';

function ProviderRow({ label, provider, model, ok, note }: { label: string; provider: string; model: string | null; ok: boolean; note?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-0">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted ltr-run">{provider}{model ? ` · ${model}` : ''}</p>
        {note ? <p className="text-xs text-warning">{note}</p> : null}
      </div>
      {ok ? <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>{t('set.ai.configured')}</Badge> : <Badge tone="warning" icon={<CircleSlash className="size-3.5" aria-hidden />}>{t('set.ai.notConfigured')}</Badge>}
    </div>
  );
}

export default function SettingsPage() {
  const { t, locale, setLocale, errorMessage } = useI18n();
  const { pref, setPref } = useTheme();
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const profile = meta.data?.user.profile;
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [aiLanguage, setAiLanguage] = useState<'auto' | 'ar' | 'en'>('auto');
  useEffect(() => {
    if (profile) { setName(profile.display_name ?? ''); setInstitution(profile.institution ?? ''); setAiLanguage(profile.ai_language); }
  }, [profile]);
  const save = useMutation({
    mutationFn: () => api('/profile', { method: 'PATCH', body: { displayName: name || null, institution: institution || null, aiLanguage, uiLanguage: locale } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['meta'] }); toast.push('success', t('set.saved')); },
  });
  if (meta.isLoading) return <Skeleton className="h-96" />;
  const ai = meta.data?.ai;
  const det = meta.data?.detection;
  return (
    <div>
      <PageHeader title={t('set.title')} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionTitle>{t('set.profile')}</SectionTitle>
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <Field label={t('set.name')} htmlFor="set-name"><Input id="set-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" /></Field>
            <Field label={t('set.institution')} htmlFor="set-inst"><Input id="set-inst" value={institution} onChange={(e) => setInstitution(e.target.value)} maxLength={200} /></Field>
            <Field label={t('auth.email')} htmlFor="set-email"><Input id="set-email" value={meta.data?.user.email ?? ''} readOnly dir="ltr" /></Field>
            <SectionTitle>{t('set.preferences')}</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t('set.uiLanguage')} htmlFor="set-ui"><Select id="set-ui" value={locale} onChange={(e) => setLocale(e.target.value as 'ar' | 'en')}><option value="ar">العربية</option><option value="en">English</option></Select></Field>
              <Field label={t('set.aiLanguage')} htmlFor="set-ai"><Select id="set-ai" value={aiLanguage} onChange={(e) => setAiLanguage(e.target.value as 'auto' | 'ar' | 'en')}><option value="auto">{t('set.aiLanguage.auto')}</option><option value="ar">العربية</option><option value="en">English</option></Select></Field>
              <Field label={t('common.theme')} htmlFor="set-theme"><Select id="set-theme" value={pref} onChange={(e) => setPref(e.target.value as ThemePref)}><option value="system">{t('common.system')}</option><option value="light">{t('common.light')}</option><option value="dark">{t('common.dark')}</option></Select></Field>
            </div>
            {save.isError ? <Alert tone="danger">{errorMessage(save.error)}</Alert> : null}
            <div className="flex justify-end"><Button type="submit" loading={save.isPending}>{t('common.save')}</Button></div>
          </form>
        </Card>
        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <SectionTitle>{t('set.ai')}</SectionTitle>
            {ai ? (
              <>
                <ProviderRow label={t('set.ai.chat')} provider={ai.chat.provider} model={ai.chat.model} ok={ai.chat.configured} note={!ai.chat.implemented ? t('set.ai.notImplemented') : undefined} />
                <ProviderRow label={t('set.ai.embeddings')} provider={ai.embeddings.provider} model={ai.embeddings.model} ok={ai.embeddings.configured} />
              </>
            ) : null}
            {det ? <ProviderRow label={t('set.ai.detection')} provider={det.label} model={null} ok={det.configured} /> : null}
            <p className="mt-3 text-xs text-muted">{t('set.ai.note')}</p>
          </Card>
          <Card className="p-5">
            <SectionTitle>{t('set.account')}</SectionTitle>
            <p className="flex items-start gap-2 text-sm text-muted"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{t('set.privacy')}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

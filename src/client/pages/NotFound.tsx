import { Link } from 'react-router';
import { useI18n } from '../lib/i18n';
import { EmptyState } from '../components/ui';

export default function NotFound() {
  const { t } = useI18n();
  return <EmptyState title={t('nf.title')} body={t('nf.body')} action={<Link to="/" className="text-sm font-medium text-primary hover:underline">{t('nf.home')}</Link>} />;
}

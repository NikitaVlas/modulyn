import { notFound } from 'next/navigation';
import { PasswordForm } from '../../features/auth/PasswordForm';
import { TenantHome } from '../../features/auth/TenantHome';
import { currentSite } from '../../lib/site';

/** Смена пароля: в CRM компании — вкладка настроек (Phase 13, U5), на общем входе и на платформе — отдельная страница. */
export default async function PasswordPage() {
  const site = await currentSite();
  if (site.kind === 'unknown') notFound();
  if (site.kind === 'tenant') return <TenantHome hosting={site.hosting} section="settings-password" />;
  return <PasswordForm />;
}

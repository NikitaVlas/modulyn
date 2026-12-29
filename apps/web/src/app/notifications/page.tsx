import { notFound } from 'next/navigation';
import { TenantHome } from '../../features/auth/TenantHome';
import { currentSite } from '../../lib/site';

/** Свои уведомления (Phase 12), вкладка настроек (Phase 13) — только на адресе компании. */
export default async function NotificationsPage() {
  const site = await currentSite();
  if (site.kind !== 'tenant') notFound();
  return <TenantHome hosting={site.hosting} section="settings-mail" />;
}

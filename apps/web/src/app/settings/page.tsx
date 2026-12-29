import { notFound } from 'next/navigation';
import { TenantHome } from '../../features/auth/TenantHome';
import { currentSite } from '../../lib/site';

/** Настройки пользователя (Phase 13, U5) — только на адресе компании. */
export default async function SettingsPage() {
  const site = await currentSite();
  if (site.kind !== 'tenant') notFound();
  return <TenantHome hosting={site.hosting} section="settings-profile" />;
}

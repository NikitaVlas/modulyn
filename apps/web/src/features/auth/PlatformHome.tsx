'use client';

import { type Hosting } from '@modulyn/contracts';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { PlatformMeResponse } from '@modulyn/contracts';
import { Icon } from '../../components/icons';
import { Brand, Centered, Loading, Notice, buttonClass } from '../../components/ui';
import { LanguageSwitcher, useAccountLocale, useI18n } from '../../i18n/client';
import { MfaSetup } from '../platform/MfaSetup';
import { TenantsAdmin } from '../platform/TenantsAdmin';
import { ApiError, api, post } from './api';
import { PasswordForm } from './PasswordForm';

/**
 * admin.<домен>: обязательные шаги (смена временного пароля → настройка второго фактора), затем раздел компаний.
 * Сервер сам не пустит дальше, пока шаги не пройдены; интерфейс только показывает нужный экран.
 */
export function PlatformHome({ hosting }: { hosting: Hosting }) {
  const { t } = useI18n();
  const [me, setMe] = useState<PlatformMeResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  useAccountLocale(me?.locale);

  const load = useCallback(() => {
    api<PlatformMeResponse>('/api/auth/me').then(setMe, e => {
      if (e instanceof ApiError && e.status === 401) router.replace('/login');
      else setFailed(true);
    });
  }, [router]);
  useEffect(() => { load(); }, [load]);

  async function logout() {
    try { await post('/api/auth/logout', {}, { retry: false }); } finally { router.replace('/login'); }
  }

  if (failed) return <Centered><Notice>{t('common.serviceDown')}</Notice></Centered>;
  if (!me) return <Loading />;
  if (me.passwordChangeRequired) return <PasswordForm forced onDone={load} />;
  if (me.mfaSetupRequired) return <MfaSetup onDone={load} />;
  return (
    <div className="min-h-screen">
      <header className="bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <div><Brand /><p className="text-sm text-panel-muted">{t('login.titlePlatform')}</p></div>
          <nav aria-label={t('nav.main')} className="flex flex-wrap items-center gap-2 text-[15px]">
            <span className="text-panel-muted">{me.admin.name}</span>
            <LanguageSwitcher signedIn />
            <Link href="/password" className={buttonClass('quiet')}>{t('nav.password')}</Link>
            <button type="button" aria-label={t('common.signOut')} title={t('common.signOut')} onClick={() => void logout()} className="grid size-11 place-items-center rounded-lg text-panel-muted hover:bg-panel-active hover:text-ink"><Icon name="signOut" /></button>
          </nav>
        </div>
      </header>
      <TenantsAdmin hosting={hosting} />
    </div>
  );
}

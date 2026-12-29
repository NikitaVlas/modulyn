'use client';

import { type Hosting } from '@modulyn/contracts';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AppMeResponse } from '@modulyn/contracts';
import { Brand, Button, Card, Centered, Loading, Notice, PageTitle, buttonClass } from '../../components/ui';
import { LanguageSwitcher, useAccountLocale, useI18n } from '../../i18n/client';
import { ApiError, api, originOf, post } from './api';
import { PasswordForm } from './PasswordForm';

/**
 * app.<домен>: выбор компании (3.10). Список приходит с сервера и содержит только активные участия.
 * Переход — через /api/auth/handoff/start на поддомене компании (одноразовый код, A6).
 */
export function AppHome({ hosting, error, choose }: { hosting: Hosting; error?: string | undefined; choose: boolean }) {
  const { t } = useI18n();
  const [me, setMe] = useState<AppMeResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  useAccountLocale(me?.locale);

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    api<AppMeResponse>('/api/auth/me').then(data => {
      // Одна компания и пользователь не открыл выбор сам — сразу в неё.
      if (!data.passwordChangeRequired && data.companies.length === 1 && !error && !choose) {
        window.location.href = originOf(data.companies[0]!.slug, hosting) + '/api/auth/handoff/start';
        return;
      }
      setMe(data);
    }, e => {
      if (e instanceof ApiError && e.status === 401) router.replace('/login');
      else setFailed(true);
    });
  }, [hosting, error, choose, router, reloadKey]);

  async function logout() {
    try { await post('/api/auth/logout', {}, { retry: false }); } finally { router.replace('/login'); }
  }

  if (failed) return <Centered><Notice>{t('common.serviceDown')}</Notice></Centered>;
  if (!me) return <Loading />;
  // Вход временным паролем (B8): сначала постоянный пароль, потом список компаний.
  if (me.passwordChangeRequired) return <PasswordForm forced onDone={() => { setMe(null); setReloadKey(k => k + 1); }} />;
  return (
    <Centered>
      <div className="flex items-center justify-between gap-3"><Brand /><LanguageSwitcher signedIn /></div>
      <div className="mb-1 mt-4"><PageTitle>{t('app.chooseCompany')}</PageTitle></div>
      <p className="mb-6 text-sm text-muted">{me.user.name} · {me.user.email}</p>
      {error === 'no-access' && <div className="mb-4"><Notice>{t('app.noAccess')}</Notice></div>}
      <Card>
        {me.companies.length === 0
          ? <p className="text-sm text-muted">{t('app.noCompanies')}</p>
          : (
            <ul className="divide-y divide-line-soft">
              {me.companies.map(c => (
                <li key={c.slug}>
                  <a href={originOf(c.slug, hosting) + '/api/auth/handoff/start'} className="flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-panel">
                    <span className="font-medium">{c.displayName}</span>
                    <span className="text-sm text-muted">{t(`role.${c.role}` as const)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <a href="/password" className={buttonClass('secondary')}>{t('app.changePassword')}</a>
        <Button variant="secondary" onClick={logout}>{t('common.signOut')}</Button>
      </div>
    </Centered>
  );
}

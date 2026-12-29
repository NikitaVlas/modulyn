'use client';

import Link from 'next/link';
import type { TenantMeResponse } from '@modulyn/contracts';
import { LOCALES, LOCALE_NAMES, type Locale } from '@modulyn/i18n';
import { PageTitle, inputClass, labelClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { PasswordFields } from '../auth/PasswordForm';
import { NotificationSettings } from '../notifications/NotificationSettings';

export type SettingsTab = 'profile' | 'password' | 'mail';

/**
 * Настройки пользователя (Phase 13, U5). У каждой вкладки свой адрес: прежние /password и /notifications
 * (на них ведут письма и закладки) открывают нужную вкладку. mail — письма бывают только у модуля «Заявки».
 */
export function Settings({ tab, me, mail }: { tab: SettingsTab; me: TenantMeResponse; mail: boolean }) {
  const { t, locale, setLocale } = useI18n();
  const tabs = [
    { key: 'profile', href: '/settings', label: t('settings.profile') },
    { key: 'password', href: '/password', label: t('nav.password') },
    ...(mail || tab === 'mail' ? [{ key: 'mail', href: '/notifications', label: t('nav.notifications') }] : []),
  ];
  return (
    <>
      <PageTitle>{t('nav.settings')}</PageTitle>
      <nav aria-label={t('nav.settings')} className="mb-7 mt-4 flex flex-wrap gap-x-1 border-b border-line">
        {tabs.map(x => (
          <Link key={x.key} href={x.href} aria-current={tab === x.key ? 'page' : undefined}
            className={`-mb-px flex min-h-11 items-center border-b-[3px] px-3 text-[15px] ${tab === x.key ? 'border-brand font-semibold text-ink' : 'border-transparent font-medium text-muted hover:text-ink'}`}>{x.label}</Link>
        ))}
      </nav>
      {tab === 'profile' && (
        <div className="max-w-md space-y-5">
          <dl className="space-y-5">
            <Row label={t('common.name')} value={me.user.name} />
            <Row label={t('settings.loginEmail')} value={me.user.email} />
            <Row label={t('members.col.role')} value={t(`role.${me.role}` as const)} />
          </dl>
          <label className={labelClass}>
            <span className="mb-1.5 block">{t('common.language')}</span>
            <select value={locale} onChange={e => setLocale(e.target.value as Locale, { persist: true })} className={inputClass}>
              {LOCALES.map(l => <option key={l} value={l} lang={l}>{LOCALE_NAMES[l]}</option>)}
            </select>
          </label>
        </div>
      )}
      {tab === 'password' && <div className="max-w-md"><PasswordFields /></div>}
      {tab === 'mail' && <NotificationSettings />}
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-sm text-muted">{label}</dt><dd className="break-words text-[17px]">{value}</dd></div>;
}

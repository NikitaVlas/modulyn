'use client';

import { type Hosting } from '@modulyn/contracts';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AuthProvidersResponse, LoginResponse, TenantInfoResponse } from '@modulyn/contracts';
import { Brand, Button, Card, Centered, Field, Notice, PageTitle, buttonClass } from '../../components/ui';
import { LanguageSwitcher, useI18n } from '../../i18n/client';
import { ApiError, api, originOf, post } from './api';

interface Props {
  context: 'app' | 'platform';
  hosting: Hosting;
  /** Компания, из которой пришёл пользователь (?tenant=nova): после входа переход сразу в неё. */
  tenant?: string | undefined;
  error?: string | undefined;
  /** ?next=invite — после входа вернуться к принятию приглашения (5.2). */
  returnTo?: 'invite' | undefined;
}

/** Страница входа app.<домен> (пользователи) и admin.<домен> (платформа). Пароль вводится только здесь (A5). */
export function LoginForm({ context, hosting, tenant, error, returnTo }: Props) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(error === 'google' ? t('login.googleFailed') : null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [google, setGoogle] = useState(false);
  const [mfa, setMfa] = useState(false);
  const [code, setCode] = useState('');
  const router = useRouter();

  useEffect(() => {
    if (context !== 'app') return;
    api<AuthProvidersResponse>('/api/auth/providers', {}, { retry: false }).then(p => setGoogle(p.google), () => undefined);
    if (tenant) api<TenantInfoResponse>(`/api/auth/tenant-name?slug=${encodeURIComponent(tenant)}`, {}, { retry: false })
      .then(info => setCompanyName(info.displayName), () => undefined);
  }, [context, tenant]);

  const next = () => (returnTo === 'invite' ? '/invite' : tenant ? originOf(tenant, hosting) + '/api/auth/handoff/start' : '/');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const result = await post<LoginResponse>('/api/auth/login', { email, password }, { retry: false });
      // Администратор платформы с настроенным вторым фактором: сессии ещё нет, нужен код (B10).
      if (result.mfaRequired) { setMfa(true); setBusy(false); return; }
      window.location.assign(next());
    } catch (e) {
      setMessage(e instanceof ApiError && (e.status === 401 || e.status === 429 || e.status === 400)
        ? (e.status === 401 ? t('login.invalidCredentials') : e.message)
        : t('common.serviceDownRetry'));
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await post('/api/auth/mfa', { code: code.trim() }, { retry: false });
      router.replace('/');
    } catch (e) {
      // Истекло время второго шага — снова пароль; неверный код — повторить код.
      if (e instanceof ApiError && e.status === 401 && e.code !== 'MFA_INVALID_CODE') { setMfa(false); setPassword(''); }
      setMessage(e instanceof ApiError && e.status === 429 ? e.message : t('login.invalidCode'));
      setBusy(false);
    }
  }

  const title = context === 'platform' ? t('login.titlePlatform') : companyName ? t('login.titleCompany', { company: companyName }) : t('login.title');
  const header = <div className="flex items-center justify-between gap-3"><Brand /><LanguageSwitcher /></div>;
  if (mfa) {
    return (
      <Centered>
        {header}
        <div className="mb-2 mt-4"><PageTitle>{t('login.mfaTitle')}</PageTitle></div>
        <p className="mb-6 text-sm text-muted">{t('login.mfaText')}</p>
        <Card>
          <form onSubmit={submitCode} className="space-y-4">
            {message && <Notice>{message}</Notice>}
            <Field label={t('login.code')} autoComplete="one-time-code" required maxLength={16} value={code} onChange={e => setCode(e.target.value)} />
            <Button full type="submit" disabled={busy}>{busy ? t('common.checking') : t('common.confirm')}</Button>
          </form>
        </Card>
      </Centered>
    );
  }
  return (
    <Centered>
      {header}
      <div className="mb-6 mt-4"><PageTitle>{title}</PageTitle></div>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {message && <Notice>{message}</Notice>}
          <Field label={t('common.email')} type="email" name="email" autoComplete="username" required maxLength={320} value={email} onChange={e => setEmail(e.target.value)} />
          <Field label={t('common.password')} type="password" name="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={e => setPassword(e.target.value)} />
          <Button full type="submit" disabled={busy}>{busy ? t('common.signingIn') : t('common.signIn')}</Button>
        </form>
        {google && (
          <>
            <div className="my-4 flex items-center gap-3 text-sm text-muted"><span className="h-px flex-1 bg-line" />{t('common.or')}<span className="h-px flex-1 bg-line" /></div>
            <a href={'/api/auth/google' + (tenant ? `?tenant=${encodeURIComponent(tenant)}` : '')}
              className={buttonClass('secondary', 'w-full')}>
              {t('login.google')}
            </a>
          </>
        )}
      </Card>
      {context === 'app' && (
        <>
          <Link href="/reset-password" className={buttonClass('quiet', 'mt-3 w-full')}>{t('login.forgot')}</Link>
          <p className="mt-3 text-center text-sm text-muted">{t('login.noSignup')}</p>
        </>
      )}
    </Centered>
  );
}

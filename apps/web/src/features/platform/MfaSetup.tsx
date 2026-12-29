'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MfaEnableResponse, MfaSetupResponse } from '@modulyn/contracts';
import { Brand, Button, Card, Centered, Field, Notice, PageTitle } from '../../components/ui';
import { LanguageSwitcher, useI18n } from '../../i18n/client';
import { ApiError, post } from '../auth/api';
import { QrCode } from './QrCode';

/**
 * Обязательная настройка второго фактора администратора платформы (B2):
 * QR-код → код из приложения → 10 кодов восстановления (показываются один раз).
 */
export function MfaSetup({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);

  // Каждый вызов setup выпускает новый секрет: в режиме разработки React запускает effect дважды,
  // поэтому запрос выполняется один раз на монтирование, иначе QR-код разошёлся бы с секретом в БД.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    post<MfaSetupResponse>('/api/auth/mfa/setup').then(setSetup, () => setError(t('mfa.startFailed')));
  }, [t]);

  async function confirm(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setRecovery((await post<MfaEnableResponse>('/api/auth/mfa/enable', { code: code.trim() })).recoveryCodes);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('mfa.confirmFailed'));
    } finally { setBusy(false); }
  }

  const header = <div className="flex items-center justify-between gap-3"><Brand /><LanguageSwitcher signedIn /></div>;
  if (recovery) {
    return (
      <Centered>
        {header}
        <div className="mb-2 mt-4"><PageTitle>{t('mfa.recoveryTitle')}</PageTitle></div>
        <p className="mb-4 text-sm leading-6 text-muted">{t('mfa.recoveryText')}</p>
        <Card>
          <ul className="grid grid-cols-2 gap-2 font-mono text-sm">{recovery.map(c => <li key={c}>{c}</li>)}</ul>
          <div className="mt-4 space-y-3">
            <Button full variant="secondary" onClick={() => void navigator.clipboard?.writeText(recovery.join('\n'))}>{t('common.copy')}</Button>
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]"><input type="checkbox" className="size-[22px] accent-brand" checked={saved} onChange={e => setSaved(e.target.checked)} /> {t('mfa.savedCodes')}</label>
            <Button full disabled={!saved} onClick={onDone}>{t('common.continue')}</Button>
          </div>
        </Card>
      </Centered>
    );
  }

  return (
    <Centered>
      {header}
      <div className="mb-2 mt-4"><PageTitle>{t('mfa.title')}</PageTitle></div>
      <p className="mb-4 text-sm leading-6 text-muted">{t('mfa.text')}</p>
      <Card>
        {error && <div className="mb-4"><Notice>{error}</Notice></div>}
        {setup ? (
          <form onSubmit={confirm} className="space-y-4">
            <div className="flex justify-center"><QrCode value={setup.otpauthUri} label={t('mfa.qrLabel')} /></div>
            <details className="text-sm text-muted">
              <summary className="cursor-pointer">{t('mfa.cantScan')}</summary>
              <p className="mt-2">{t('mfa.manualKey')} <code className="break-all font-mono">{setup.secret}</code></p>
            </details>
            <Field label={t('mfa.appCode')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={e => setCode(e.target.value)} />
            <Button full type="submit" disabled={busy}>{busy ? t('common.checking') : t('common.confirm')}</Button>
          </form>
        ) : !error && <p className="text-sm text-muted">{t('mfa.preparing')}</p>}
      </Card>
    </Centered>
  );
}

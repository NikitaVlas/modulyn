'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Brand, Button, Card, Centered, Field, Notice, PageTitle, buttonClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, post } from './api';

/** Поля смены своего пароля (A10) — для настроек CRM и отдельной страницы. Остальные сессии отзываются, этот браузер остаётся в системе. */
export function PasswordFields({ forced = false, onDone }: { forced?: boolean; onDone?: (() => void) | undefined }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const router = useRouter();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (next !== repeat) { setMessage({ tone: 'error', text: t('password.mismatchNew') }); return; }
    setBusy(true);
    setMessage(null);
    try {
      await post('/api/auth/password', { currentPassword: current, newPassword: next });
      setCurrent(''); setNext(''); setRepeat('');
      if (onDone) { onDone(); return; }
      setMessage({ tone: 'info', text: t('password.changed') });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { router.replace('/'); return; }
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('password.failed') });
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Field label={forced ? t('password.temporary') : t('password.current')} type="password" autoComplete="current-password" required value={current} onChange={e => setCurrent(e.target.value)} />
      <Field label={t('password.new')} type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={next} onChange={e => setNext(e.target.value)} />
      <Field label={t('password.repeatNew')} type="password" autoComplete="new-password" required value={repeat} onChange={e => setRepeat(e.target.value)} />
      {!forced && <p className="text-sm text-muted">{t('password.note')}</p>}
      <Button type="submit" disabled={busy}>{busy ? t('common.saving') : t('password.save')}</Button>
    </form>
  );
}

/** Отдельная страница. forced — вход временным паролем (B8): без смены пароля дальше не пустит сервер; после смены вызывается onDone. */
export function PasswordForm({ forced = false, onDone }: { forced?: boolean; onDone?: () => void }) {
  const { t } = useI18n();
  return (
    <Centered>
      <Brand />
      <div className="mb-5 mt-4"><PageTitle>{forced ? t('password.titleForced') : t('password.title')}</PageTitle></div>
      {forced && <p className="mb-5 text-muted">{t('password.forcedText')}</p>}
      <Card><PasswordFields forced={forced} onDone={onDone} /></Card>
      {!forced && <div className="mt-3 text-center"><Link href="/" className={buttonClass('quiet')}>{t('common.back')}</Link></div>}
    </Centered>
  );
}

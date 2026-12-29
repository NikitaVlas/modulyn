'use client';

import { useEffect, useState } from 'react';
import type { NotificationSettings as Settings } from '@modulyn/contracts';
import { Notice } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api } from '../auth/api';

/** Свои переключатели писем (Phase 12). Сохраняются сразу; при ошибке возвращается прежнее значение. */
export function NotificationSettings() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  useEffect(() => { api<Settings>('/api/notifications/settings').then(setSettings, () => setMessage({ tone: 'error', text: t('notify.failed') })); }, [t]);

  async function toggle(key: keyof Settings) {
    if (!settings) return;
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/notifications/settings', { method: 'PUT', body: JSON.stringify(next) });
      setMessage({ tone: 'info', text: t('notify.saved') });
    } catch (e) {
      setSettings(settings);
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('common.actionFailed') });
    } finally { setBusy(false); }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t('notify.title')}</h1>
      <p className="mb-6 mt-2 text-sm text-slate-600">{t('notify.intro')}</p>
      {message && <div className="mb-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
      {!settings ? !message && <p className="text-sm text-slate-500">{t('common.loading')}</p> : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {(['newLead', 'assigned', 'daily'] as const).map(key => (
            <li key={key}>
              <label className="flex cursor-pointer items-start gap-3 p-4 text-sm">
                <input type="checkbox" checked={settings[key]} disabled={busy} onChange={() => void toggle(key)} className="mt-0.5 h-4 w-4 shrink-0 accent-brand" />
                <span><span className="block font-medium">{t(`notify.${key}` as const)}</span><span className="mt-1 block text-slate-600">{t(`notify.${key}Hint` as const)}</span></span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

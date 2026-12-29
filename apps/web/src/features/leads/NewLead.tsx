'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '../../components/icons';
import { Button, Field, Notice, PageTitle, buttonClass, inputClass, labelClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, post } from '../auth/api';

/** Ручная заявка (L4): звонок или визит — имя и хотя бы один контакт. */
export function NewLead() {
  const { t } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState({ name: '', email: '', phone: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [key]: e.target.value });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.email.trim() && !form.phone.trim()) { setError(t('leads.contactRequired')); return; }
    setBusy(true);
    setError(null);
    try {
      const { id } = await post<{ id: string }>('/api/leads', form);
      router.push(`/leads/${id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('leads.saveFailed'));
      setBusy(false);
    }
  }

  return (
    <div className="max-w-xl">
      <Link href="/leads" className={buttonClass('quiet', '-ml-2.5')}><Icon name="back" />{t('leads.backToAll')}</Link>
      <div className="mb-6 mt-1"><PageTitle>{t('leads.new')}</PageTitle><p className="mt-1.5 text-muted">{t('leads.newIntro')}</p></div>
      <form onSubmit={submit} className="space-y-5">
        <Field label={t('common.name')} autoComplete="off" required maxLength={200} value={form.name} onChange={set('name')} />
        <Field label={t('common.phone')} type="tel" autoComplete="off" maxLength={50} value={form.phone} onChange={set('phone')} />
        <Field label={t('common.email')} type="email" autoComplete="off" maxLength={320} value={form.email} onChange={set('email')} />
        <label className={labelClass}>
          <span className="mb-1.5 block">{t('leads.messageOptional')}</span>
          <textarea rows={3} maxLength={5000} value={form.message} onChange={set('message')} className={`${inputClass} font-normal`} />
        </label>
        {error && <Notice>{error}</Notice>}
        <Button type="submit" disabled={busy}>{busy ? t('common.saving') : t('leads.create')}</Button>
      </form>
    </div>
  );
}

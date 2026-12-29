'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  FormEndpointCreatedResponse, FormEndpointInfo, FormEndpointMode, FormFieldMapping, FormSecretResponse, FormSubmissionEntry,
} from '@modulyn/contracts';
import { Icon } from '../../components/icons';
import { Button, Field, Notice, PageTitle, SectionTitle, buttonClass, inputClass, labelClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api, post } from '../auth/api';

/** Коды причин отказа, у которых есть перевод; остальные показываются как есть. */
const REASONS = ['unauthorized', 'origin_not_allowed', 'invalid_json', 'spam', 'invalid_name', 'invalid_email', 'invalid_phone', 'invalid_message'] as const;
type Reason = (typeof REASONS)[number];
const isReason = (code: string): code is Reason => (REASONS as readonly string[]).includes(code);

/** «program = Programm» по строке → extra; пустые строки пропускаются. */
function parseExtra(text: string): FormFieldMapping['extra'] {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [field = '', ...label] = l.split('=');
    return { field: field.trim(), label: label.join('=').trim() || field.trim() };
  });
}
const extraText = (m: FormFieldMapping | null) => (m?.extra ?? []).map(e => `${e.field} = ${e.label}`).join('\n');

/**
 * Приём заявок с сайтов (8.9–8.11): точки приёма, секрет (показывается один раз), журнал без содержимого форм.
 * Права проверяет сервер (администратор компании, модуль «Заявки» включён).
 */
export function FormsAdmin() {
  const { t, dateTime } = useI18n();
  const [endpoints, setEndpoints] = useState<FormEndpointInfo[] | null>(null);
  const [journal, setJournal] = useState<FormSubmissionEntry[]>([]);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [editing, setEditing] = useState<FormEndpointInfo | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const errorText = useCallback((e: unknown) => (e instanceof ApiError ? e.message : t('common.actionFailed')), [t]);

  const reload = useCallback(() => {
    api<FormEndpointInfo[]>('/api/form-endpoints').then(setEndpoints, e => setMessage({ tone: 'error', text: errorText(e) }));
    api<FormSubmissionEntry[]>('/api/form-endpoints/submissions' + (filter ? `?endpointId=${encodeURIComponent(filter)}` : ''))
      .then(setJournal, () => setJournal([]));
  }, [filter, errorText]);
  useEffect(() => { reload(); }, [reload]);

  async function run(action: () => Promise<unknown>, done: string | null) {
    setBusy(true);
    setMessage(null);
    try { await action(); if (done) setMessage({ tone: 'info', text: done }); reload(); }
    catch (e) { setMessage({ tone: 'error', text: errorText(e) }); }
    finally { setBusy(false); }
  }

  function toggle(e: FormEndpointInfo) {
    if (e.isActive && !window.confirm(t('forms.disableConfirm', { name: e.name }))) return;
    void run(() => api(`/api/form-endpoints/${e.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !e.isActive }) }), t(e.isActive ? 'forms.disabledDone' : 'forms.enabledDone'));
  }

  function rotate(e: FormEndpointInfo) {
    if (!window.confirm(t('forms.rotateConfirm', { name: e.name }))) return;
    void run(async () => {
      const r = await post<FormSecretResponse>(`/api/form-endpoints/${e.id}/rotate-secret`);
      setSecret({ name: e.name, value: r.secret });
    }, null);
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('forms.title')}</PageTitle>
        {editing === null && <Button onClick={() => { setEditing('new'); setSecret(null); }}><Icon name="plus" />{t('forms.new')}</Button>}
      </div>
      <p className="mb-6 max-w-3xl text-muted">{t('forms.intro')}</p>
      {message && <div className="mb-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
      {secret && <SecretBox name={secret.name} value={secret.value} onClose={() => setSecret(null)} />}
      {editing !== null && (
        <EndpointForm endpoint={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onSaved={(text, newSecret) => {
          setEditing(null);
          setMessage({ tone: 'info', text });
          if (newSecret) setSecret(newSecret);
          reload();
        }} />
      )}

      {!endpoints ? <p className="text-sm text-muted">{t('common.loading')}</p> : endpoints.length === 0 ? (
        <p className="border-y border-line px-2 py-5 text-muted">{t('forms.none')}</p>
      ) : (
        <ul className="space-y-3">
          {endpoints.map(e => (
            <li key={e.id} className={`rounded-xl bg-panel p-5 text-[15px] ${e.isActive ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[17px] font-semibold">{e.name} {!e.isActive && <span className="ml-1 text-sm text-muted">{t('forms.disabledTag')}</span>}</p>
                  <p className="text-sm text-muted">
                    {t(`forms.mode.${e.mode}` as const)}{e.sourceDetail && <> · {t('forms.type', { type: e.sourceDetail })}</>} · {t('forms.lastLead', { date: e.lastUsedAt ? dateTime(e.lastUsedAt) : '—' })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button disabled={busy} onClick={() => { setEditing(e); setSecret(null); }} className={buttonClass('secondary')}>{t('common.edit')}</button>
                  {e.mode === 'SERVER' && <button disabled={busy} onClick={() => rotate(e)} className={buttonClass('secondary')}>{t('forms.rotate')}</button>}
                  <button disabled={busy} onClick={() => toggle(e)} className={buttonClass('secondary')}>{t(e.isActive ? 'common.disable' : 'common.enable')}</button>
                </div>
              </div>
              <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-[12rem_1fr]">
                <dt className="text-muted">{t('forms.url')}</dt>
                <dd className="flex min-w-0 items-center gap-2"><code className="truncate rounded bg-white px-1.5 py-0.5">{e.intakeUrl}</code><Copy text={e.intakeUrl} /></dd>
                {e.mode === 'SERVER' && <><dt className="text-muted">{t('forms.secret')}</dt><dd><code>{e.secretPrefix}…</code> <span className="text-muted">{t('forms.secretOnce')}</span></dd></>}
                {e.mode === 'BROWSER' && <><dt className="text-muted">{t('forms.origins')}</dt><dd>{e.allowedOrigins.join(', ')}</dd></>}
                {(e.fieldMapping?.extra?.length ?? 0) > 0 && <><dt className="text-muted">{t('forms.extraShort')}</dt><dd>{e.fieldMapping?.extra?.map(x => `${x.label} (${x.field})`).join(', ')}</dd></>}
              </dl>
            </li>
          ))}
        </ul>
      )}

      <section className="mt-10">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <SectionTitle>{t('forms.log')}</SectionTitle>
          <select aria-label={t('forms.endpoint')} value={filter} onChange={e => setFilter(e.target.value)} className={`${inputClass} !w-auto max-w-full`}>
            <option value="">{t('forms.allEndpoints')}</option>
            {endpoints?.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
        <p className="mb-3 text-sm text-muted">{t('forms.logNote')}</p>
        {journal.length === 0 ? <p className="text-sm text-muted">{t('forms.logEmpty')}</p> : (
          <div className="overflow-x-auto border-t-2 border-ink">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-line text-sm text-muted">
                <tr><th className="px-4 py-2">{t('forms.col.time')}</th><th className="px-4 py-2">{t('forms.endpoint')}</th><th className="px-4 py-2">{t('forms.col.result')}</th><th className="px-4 py-2" /></tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {journal.map(s => (
                  <tr key={s.id}>
                    <td className="whitespace-nowrap px-4 py-2">{dateTime(s.createdAt)}</td>
                    <td className="px-4 py-2">{s.endpointName}</td>
                    <td className={`px-4 py-2 ${s.status === 'REJECTED' ? 'text-danger' : s.status === 'DUPLICATE' ? 'text-muted' : ''}`}>
                      {t(`forms.status.${s.status}` as const)}
                      {s.errorCode && <span className="text-sm"> · {isReason(s.errorCode) ? t(`forms.reason.${s.errorCode}` as const) : s.errorCode}</span>}
                    </td>
                    <td className="px-4 py-2 text-right">{s.leadId && <Link href={`/leads/${s.leadId}`} className="text-brand-text hover:underline">{t('forms.openLead')}</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Copy({ text }: { text: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="shrink-0 min-h-9 rounded-lg border border-line-strong bg-white px-2.5 text-sm hover:bg-panel"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>
      {done ? t('common.copied') : t('common.copy')}
    </button>
  );
}

function SecretBox({ name, value, onClose }: { name: string; value: string; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div role="status" className="mb-6 rounded-xl bg-[#fdf0d8] p-5 text-[15px]">
      <p className="font-medium">{t('forms.secretTitle', { name })}</p>
      <p className="mt-1 text-[#7a4300]">{t('forms.secretText')}</p>
      <div className="mt-3 flex min-w-0 items-center gap-2"><code className="truncate rounded bg-white px-2 py-1">{value}</code><Copy text={value} /></div>
      <button onClick={onClose} className="mt-3 min-h-11 font-medium text-[#7a4300] underline">{t('forms.secretSaved')}</button>
    </div>
  );
}

function EndpointForm({ endpoint, onCancel, onSaved }: {
  endpoint: FormEndpointInfo | null; onCancel: () => void;
  onSaved: (text: string, secret: { name: string; value: string } | null) => void;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: endpoint?.name ?? '', mode: endpoint?.mode ?? 'SERVER' as FormEndpointMode, sourceDetail: endpoint?.sourceDetail ?? '',
    origins: endpoint?.allowedOrigins.join('\n') ?? '', extra: extraText(endpoint?.fieldMapping ?? null),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const extra = parseExtra(form.extra) ?? [];
    const fieldMapping: FormFieldMapping | null = extra.length > 0 || endpoint?.fieldMapping?.fields
      ? { ...(endpoint?.fieldMapping?.fields ? { fields: endpoint.fieldMapping.fields } : {}), ...(extra.length > 0 ? { extra } : {}) }
      : null;
    const origins = form.origins.split('\n').map(s => s.trim()).filter(Boolean);
    const body = { name: form.name, sourceDetail: form.sourceDetail.trim() || null, fieldMapping, ...(form.mode === 'BROWSER' ? { allowedOrigins: origins } : {}) };
    try {
      if (endpoint) {
        await api(`/api/form-endpoints/${endpoint.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        onSaved(t('forms.saved'), null);
      } else {
        const r = await post<FormEndpointCreatedResponse>('/api/form-endpoints', { ...body, mode: form.mode });
        onSaved(t('forms.created'), r.secret ? { name: r.endpoint.name, value: r.secret } : null);
      }
    } catch (e) { setError(e instanceof ApiError ? e.message : t('common.actionFailed')); }
    finally { setBusy(false); }
  }

  const area = `${inputClass} font-mono text-sm`;
  return (
    <form onSubmit={submit} className="mb-8 space-y-4 rounded-xl bg-panel p-5">
      <h2 className="font-semibold">{endpoint ? t('forms.editTitle', { name: endpoint.name }) : t('forms.new')}</h2>
      {error && <Notice>{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('forms.name')} required maxLength={100} placeholder={t('forms.namePlaceholder')} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <Field label={t('forms.typeLabel')} maxLength={50} placeholder="trial" value={form.sourceDetail} onChange={e => setForm({ ...form, sourceDetail: e.target.value })} />
      </div>
      {!endpoint && (
        <fieldset className="text-[15px]">
          <legend className="mb-1 font-medium text-ink">{t('forms.howSends')}</legend>
          {(['SERVER', 'BROWSER'] as const).map(m => (
            <label key={m} className="mt-1 flex min-h-11 cursor-pointer items-start gap-2.5 py-2">
              <input type="radio" name="mode" checked={form.mode === m} onChange={() => setForm({ ...form, mode: m })} className="mt-0.5 size-[18px] shrink-0 accent-brand" />
              <span>{t(`forms.mode.${m}` as const)} — <span className="text-muted">{t(`forms.modeHint.${m}` as const)}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {form.mode === 'BROWSER' && (
        <label className={labelClass}>
          <span className="mb-1.5 block">{t('forms.originsLabel')}</span>
          <textarea rows={2} className={area} placeholder="https://example.com" value={form.origins} onChange={e => setForm({ ...form, origins: e.target.value })} />
        </label>
      )}
      <label className={labelClass}>
        <span className="mb-1.5 block">{t('forms.extraLabel')}</span>
        <span className="mb-1.5 block font-normal text-muted">{t('forms.extraHint')}</span>
        <textarea rows={2} className={area} value={form.extra} onChange={e => setForm({ ...form, extra: e.target.value })} />
      </label>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>{busy ? t('common.saving') : endpoint ? t('common.save') : t('forms.create')}</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}

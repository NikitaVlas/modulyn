'use client';

import { useState, type FormEvent } from 'react';
import type { AddLeadNoteRequest, LeadContactedRequest, LeadDetail, SetNextContactRequest } from '@modulyn/contracts';
import { Button, Notice, inputClass, labelClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api, post } from '../auth/api';
import { NextContact } from './NextContact';

function addDays(day: string, days: number): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Запись о работе с заявкой (Phase 12, N1–N3; одна форма — Phase 13, U6): отметка «Связались», заметка, следующая дата и одна кнопка.
 * Строка рядом с кнопкой заранее говорит, что именно появится в истории. Сами записи показывает LeadHistory.
 * Введённое сбрасывается только после успешного сохранения: при сбое текст остаётся в форме.
 */
export function LeadNotes({ lead, reload }: { lead: LeadDetail; reload: () => Promise<unknown> }) {
  const { t, dayName } = useI18n();
  const [text, setText] = useState('');
  const [did, setDid] = useState(false);
  /** null — дату в форме не трогали. */
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const closed = lead.status === 'CONVERTED' || lead.status === 'CLOSED';
  const contacted = did && !closed;
  // Та же дата, что уже назначена, — не изменение; но после разговора её можно назначить снова.
  const date = !closed && picked && (contacted || picked !== lead.nextContactOn) ? picked : undefined;
  const body = text.trim();
  const named = (d: string) => dayName(d, lead.today);

  async function act(action: () => Promise<unknown>, done: string, onSuccess?: () => void) {
    setBusy(true);
    setMessage(null);
    try { await action(); onSuccess?.(); setMessage({ tone: 'info', text: done }); }
    catch (e) { setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('common.actionFailed') }); }
    finally { await reload(); setBusy(false); }
  }

  const setDate = (value: string | null) => api(`/api/leads/${lead.id}/next-contact`, { method: 'PUT', body: JSON.stringify({ date: value } satisfies SetNextContactRequest) });

  function send(): Promise<unknown> {
    const next = date ? { nextContactOn: date } : {};
    if (contacted) return post(`/api/leads/${lead.id}/contacted`, { ...(body ? { body } : {}), ...next } satisfies LeadContactedRequest);
    if (body) return post(`/api/leads/${lead.id}/notes`, { body, ...next } satisfies AddLeadNoteRequest);
    return setDate(date ?? null);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!contacted && !body && !date) return;
    void act(send, t('notes.saved'), () => { setText(''); setDid(false); setPicked(null); });
  }

  const outcome = contacted
    ? date ? t('contact.willDoneNext', { date: named(date) }) : lead.nextContactOn ? t('contact.willDoneCloses', { date: named(lead.nextContactOn) }) : t('contact.willDone')
    : date ? t('contact.willMove', { date: named(date) }) : null;

  return (
    <form onSubmit={save} className="space-y-4 rounded-xl bg-panel p-4 sm:p-5">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {closed ? <p className="text-muted">{t('contact.closed')}</p> : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="block text-sm text-muted">{t('contact.next')}</span>
            <NextContact lead={lead} today={lead.today} className="text-xl font-semibold" />
            {lead.nextContactOn && (
              <button type="button" disabled={busy} onClick={() => void act(() => setDate(null), t('contact.cleared'))}
                className="ml-2 min-h-8 rounded-md px-1.5 text-sm font-medium text-brand-text underline underline-offset-2 hover:no-underline">{t('contact.clear')}</button>
            )}
          </div>
          <label className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-4 text-[15px] font-semibold ${did ? 'border-ok bg-ok-soft text-ok' : 'border-control bg-white'}`}>
            <input type="checkbox" checked={did} onChange={e => setDid(e.target.checked)} className="size-[18px] accent-ink" />{t('contact.done')}
          </label>
        </div>
      )}
      <label className={labelClass}>
        <span className="mb-1.5 block">{t(contacted ? 'contact.agreed' : 'notes.new')}</span>
        <textarea rows={2} maxLength={2000} value={text} placeholder={t('notes.placeholder')} onChange={e => setText(e.target.value)} className={`${inputClass} field-sizing-content max-h-80 min-h-[76px] font-normal`} />
        <span className="mt-1.5 block text-[13px] font-normal text-muted">{t('notes.hint')}</span>
      </label>
      {!closed && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t(lead.nextContactOn && !contacted ? 'contact.moveTo' : 'contact.again')}</legend>
          <div className="flex flex-wrap items-center gap-2">
            {([['contact.tomorrow', 1], ['contact.in3days', 3], ['contact.inWeek', 7]] as const).map(([key, days]) => {
              const value = addDays(lead.today, days);
              const on = picked === value;
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => setPicked(on ? null : value)}
                  className={`min-h-11 rounded-lg border px-4 text-[15px] font-medium ${on ? 'border-ink bg-ink text-white' : 'border-control bg-white hover:bg-panel'}`}>{t(key)}</button>
              );
            })}
            <input type="date" aria-label={t('contact.otherDate')} title={t('contact.otherDate')} min={lead.today} max={addDays(lead.today, 366)} value={picked ?? ''}
              onChange={e => setPicked(e.target.value || null)} className={`${inputClass} !w-auto min-w-40`} />
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" disabled={busy || (!contacted && !body && !date)}>{busy ? t('common.saving') : t('common.save')}</Button>
        {outcome && <p aria-live="polite" className="flex-[1_1_220px] text-sm text-panel-muted">{outcome}</p>}
      </div>
    </form>
  );
}

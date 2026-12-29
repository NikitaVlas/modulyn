'use client';

import { useState, type FormEvent } from 'react';
import type { AddLeadNoteRequest, LeadContactedRequest, LeadDetail, SetNextContactRequest } from '@modulyn/contracts';
import { Button, Notice } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api, post } from '../auth/api';

function addDays(day: string, days: number): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Запись о работе с заявкой (Phase 12, N1–N3, 12.9): «Связались» закрывает назначенную дату и вместе с заметкой и новой датой
 * попадает в историю; «Сохранить» — только заметка и дата. Сами записи показывает LeadHistory.
 * Введённое сбрасывается только после успешного сохранения: при сбое текст остаётся в форме.
 */
export function LeadNotes({ lead, reload }: { lead: LeadDetail; reload: () => Promise<unknown> }) {
  const { t, day } = useI18n();
  const [text, setText] = useState('');
  /** null — дату в форме не трогали. */
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const closed = lead.status === 'CONVERTED' || lead.status === 'CLOSED';
  const newDate = !closed && picked && picked !== lead.nextContactOn ? picked : undefined;
  const overdue = lead.nextContactOn !== null && lead.nextContactOn < lead.today;

  async function act(action: () => Promise<unknown>, done: string, onSuccess?: () => void) {
    setBusy(true);
    setMessage(null);
    try { await action(); onSuccess?.(); setMessage({ tone: 'info', text: done }); }
    catch (e) { setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('common.actionFailed') }); }
    finally { setBusy(false); await reload(); }
  }

  const setDate = (date: string | null) => api(`/api/leads/${lead.id}/next-contact`, { method: 'PUT', body: JSON.stringify({ date } satisfies SetNextContactRequest) });

  function save(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    void act(
      () => body
        ? post(`/api/leads/${lead.id}/notes`, { body, ...(newDate ? { nextContactOn: newDate } : {}) } satisfies AddLeadNoteRequest)
        : setDate(newDate ?? null),
      t('notes.saved'), () => { setText(''); setPicked(null); });
  }

  function contacted() {
    const body = text.trim();
    void act(() => post(`/api/leads/${lead.id}/contacted`, { ...(body ? { body } : {}), ...(!closed && picked ? { nextContactOn: picked } : {}) } satisfies LeadContactedRequest),
      t('notes.saved'), () => { setText(''); setPicked(null); });
  }

  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{t('notes.title')}</h2>
      <form onSubmit={save} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-sm">
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="font-medium">{t('contact.next')}:</span>
          {closed ? <span className="text-slate-500">{t('contact.closed')}</span>
            : !lead.nextContactOn ? <span className="text-slate-500">{t('contact.none')}</span>
            : <>
                <span className={`text-base font-semibold ${overdue ? 'text-red-700' : ''}`}>{day(lead.nextContactOn)}{overdue && ` · ${t('contact.overdue')}`}</span>
                <button type="button" disabled={busy} onClick={() => void act(() => setDate(null), t('contact.cleared'))}
                  className="text-slate-500 underline underline-offset-2 hover:text-slate-800">{t('contact.clear')}</button>
              </>}
        </div>
        <div>
          <label className="block">
            <span className="mb-1 block font-medium">{t('notes.new')}</span>
            <textarea rows={3} maxLength={2000} value={text} placeholder={t('notes.placeholder')} onChange={e => setText(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2" />
          </label>
          <p className="mt-1 text-xs leading-5 text-slate-500">{t('notes.hint')}</p>
        </div>
        {!closed && (
          <div>
            <p className="font-medium">{t('contact.newDate')}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input type="date" aria-label={t('contact.newDate')} min={lead.today} max={addDays(lead.today, 366)} value={picked ?? ''} onChange={e => setPicked(e.target.value || null)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5" />
              {([['contact.tomorrow', 1], ['contact.in3days', 3], ['contact.inWeek', 7]] as const).map(([key, days]) => {
                const value = addDays(lead.today, days);
                return (
                  <button key={key} type="button" aria-pressed={picked === value} onClick={() => setPicked(value)}
                    className={`rounded-full border px-3 py-1 ${picked === value ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{t(key)}</button>
                );
              })}
            </div>
          </div>
        )}
        <div>
          <div className="flex flex-wrap gap-3">
            <div className="w-44"><Button type="button" disabled={busy} onClick={contacted}>{t('contact.done')}</Button></div>
            <div className="w-44"><Button type="submit" variant="secondary" className="disabled:text-slate-400" disabled={busy || (!text.trim() && !newDate)}>{busy ? t('common.saving') : t('common.save')}</Button></div>
          </div>
          <p className="mt-2 text-xs leading-5 text-slate-500">{t('contact.doneHint')}</p>
        </div>
      </form>
    </section>
  );
}

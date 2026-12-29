'use client';

import { useState } from 'react';
import type { LeadContactEvent, LeadDetail, LeadNote } from '@modulyn/contracts';
import { Icon, type IconName } from '../../components/icons';
import { Notice, SectionTitle, segmentClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api } from '../auth/api';

type Kind = 'created' | 'status' | 'done' | 'plan' | 'note';
/** Порядок внутри одного действия: первая строка — заголовок записи и её значок. */
const ORDER: Kind[] = ['created', 'status', 'done', 'plan', 'note'];
const LOOK: Record<Kind, { icon: IconName; style: string }> = {
  created: { icon: 'intake', style: 'bg-line-soft text-[#43514e]' },
  status: { icon: 'status', style: 'bg-line-soft text-[#43514e]' },
  done: { icon: 'check', style: 'bg-ok-soft text-ok' },
  plan: { icon: 'calendar', style: 'bg-[#e3ecfd] text-[#1b46a8]' },
  note: { icon: 'note', style: 'bg-[#fdf0d8] text-[#7a4300]' },
};
interface Entry { key: string; at: string; who: string; lines: { kind: Kind; text: string }[]; notes: LeadNote[] }

/**
 * Единая история заявки (Phase 12, 12.9; вид — Phase 13, U6): заметки, контакты и статусы, новые сверху.
 * Записи одного действия сервер создаёт с одним временем — они показываются вместе (например «Связались», заметка и новая дата).
 */
export function LeadHistory({ lead, reload }: { lead: LeadDetail; reload: () => Promise<unknown> }) {
  const { t, dayName, dateTime } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contactsOnly, setContactsOnly] = useState(false);
  const day = (d: string) => dayName(d, lead.today);

  const entries = new Map<string, Entry>();
  function entry(at: string, author: { userId: string; name: string } | null): Entry {
    const key = `${at} ${author?.userId ?? ''}`;
    let e = entries.get(key);
    if (!e) entries.set(key, e = { key, at, who: author?.name ?? t(lead.source === 'WEB_FORM' ? 'source.WEB_FORM' : 'leads.bySystem'), lines: [], notes: [] });
    return e;
  }
  function contactText(c: LeadContactEvent): string {
    const date = c.plannedOn ? day(c.plannedOn) : '';
    if (c.kind === 'DONE') return date ? t('event.donePlanned', { date }) : t('event.done');
    if (c.kind === 'CANCELED') return t('event.canceled', { date });
    return c.previousOn ? t('event.moved', { from: day(c.previousOn), date }) : t('event.scheduled', { date });
  }
  for (const h of lead.history) {
    entry(h.createdAt, h.changedBy).lines.push(h.previousStatus
      ? { kind: 'status', text: `${t(`leadStatus.${h.previousStatus}` as const)} → ${t(`leadStatus.${h.newStatus}` as const)}` }
      : { kind: 'created', text: t(lead.source === 'WEB_FORM' ? 'leads.createdWebsite' : 'leads.createdManual') });
  }
  for (const c of lead.contacts) entry(c.createdAt, c.actor).lines.push({ kind: c.kind === 'DONE' ? 'done' : 'plan', text: contactText(c) });
  for (const n of lead.notes) entry(n.createdAt, n.author).notes.push(n);
  const items = [...entries.values()]
    .filter(e => !contactsOnly || e.notes.length > 0 || e.lines.some(l => l.kind === 'done' || l.kind === 'plan'))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(e => {
      const lines = [...e.lines].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
      // Заметка вместе с новой датой — прежде всего заметка: дата уходит во вторую строку.
      if (e.notes.length > 0 && (lines.length === 0 || lines[0]!.kind === 'plan')) lines.unshift({ kind: 'note', text: t('event.note') });
      return { ...e, title: lines[0]!, rest: lines.slice(1) };
    });

  async function remove(note: LeadNote) {
    if (!window.confirm(t('notes.deleteConfirm'))) return;
    setBusy(true);
    setError(null);
    try { await api(`/api/leads/${lead.id}/notes/${note.id}`, { method: 'DELETE', body: '{}' }); }
    catch (e) { setError(e instanceof ApiError ? e.message : t('common.actionFailed')); }
    finally { await reload(); setBusy(false); }
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>{t('leads.history')}</SectionTitle>
        <div role="group" aria-label={t('leads.historyShow')} className="flex gap-1">
          <button type="button" aria-pressed={!contactsOnly} onClick={() => setContactsOnly(false)} className={segmentClass(!contactsOnly)}>{t('leads.historyAll')}</button>
          <button type="button" aria-pressed={contactsOnly} onClick={() => setContactsOnly(true)} className={segmentClass(contactsOnly)}>{t('leads.historyContacts')}</button>
        </div>
      </div>
      {error && <div className="mb-3"><Notice>{error}</Notice></div>}
      {items.length === 0 && <p className="text-muted">{t('leads.historyNone')}</p>}
      <ol>
        {items.map((e, i) => (
          <li key={e.key} className="flex gap-3.5">
            <div aria-hidden="true" className="flex shrink-0 flex-col items-center">
              <span className={`grid size-9 place-items-center rounded-full ${LOOK[e.title.kind].style}`}><Icon name={LOOK[e.title.kind].icon} size={18} /></span>
              {i < items.length - 1 && <span className="w-0.5 flex-1 bg-line" />}
            </div>
            <div className="min-w-0 flex-1 pb-6 pt-1.5">
              <div className="flex flex-wrap justify-between gap-x-3">
                <b className="font-semibold">{e.title.text}</b><span className="text-sm text-muted">{e.who}, {dateTime(e.at)}</span>
              </div>
              {e.notes.map(n => (
                <div key={n.id} className="mt-1 flex items-start justify-between gap-3">
                  <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{n.body}</p>
                  {n.canDelete && <button type="button" disabled={busy} aria-label={`${t('notes.delete')}: ${t('event.note')}`} onClick={() => void remove(n)} className="min-h-8 shrink-0 rounded-md px-1.5 text-sm text-muted underline underline-offset-2 hover:text-danger">{t('notes.delete')}</button>}
                </div>
              ))}
              {e.rest.map((l, j) => <p key={j} className="mt-1 text-sm text-muted">{l.text}</p>)}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

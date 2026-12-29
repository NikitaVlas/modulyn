'use client';

import { useState, type ReactNode } from 'react';
import type { LeadContactEvent, LeadDetail, LeadNote } from '@modulyn/contracts';
import { Notice } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api } from '../auth/api';

/** Порядок внутри одного действия: сначала что произошло, потом новая дата, потом текст. */
const RANK = { status: 0, DONE: 1, CANCELED: 2, SCHEDULED: 3 } as const;
interface Entry { key: string; at: string; who: string; lines: { rank: number; node: ReactNode }[]; notes: LeadNote[] }

/**
 * Единая история заявки (Phase 12, 12.9): заметки, контакты и статусы, новые сверху.
 * Записи одного действия сервер создаёт с одним временем — они показываются вместе (например «Связались», новая дата и заметка).
 */
export function LeadHistory({ lead, reload }: { lead: LeadDetail; reload: () => Promise<unknown> }) {
  const { t, day, dateTime } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entries = new Map<string, Entry>();
  function entry(at: string, author: { userId: string; name: string } | null): Entry {
    const key = `${at} ${author?.userId ?? ''}`;
    let e = entries.get(key);
    if (!e) entries.set(key, e = { key, at, who: author?.name ?? t(lead.source === 'WEB_FORM' ? 'leads.byWebsite' : 'leads.bySystem'), lines: [], notes: [] });
    return e;
  }
  function contactText(c: LeadContactEvent): string {
    const date = c.plannedOn ? day(c.plannedOn) : '';
    if (c.kind === 'DONE') return date ? t('event.donePlanned', { date }) : t('event.done');
    if (c.kind === 'CANCELED') return t('event.canceled', { date });
    return c.previousOn ? t('event.moved', { from: day(c.previousOn), date }) : t('event.scheduled', { date });
  }
  for (const h of lead.history) {
    entry(h.createdAt, h.changedBy).lines.push({ rank: RANK.status, node: h.previousStatus
      ? <>{t(`leadStatus.${h.previousStatus}` as const)} → <b>{t(`leadStatus.${h.newStatus}` as const)}</b></>
      : t('leads.created') });
  }
  for (const c of lead.contacts) entry(c.createdAt, c.actor).lines.push({ rank: RANK[c.kind], node: c.kind === 'DONE' ? <b>{contactText(c)}</b> : contactText(c) });
  for (const n of lead.notes) entry(n.createdAt, n.author).notes.push(n);
  const items = [...entries.values()].sort((a, b) => b.at.localeCompare(a.at));

  async function remove(note: LeadNote) {
    if (!window.confirm(t('notes.deleteConfirm'))) return;
    setBusy(true);
    setError(null);
    try { await api(`/api/leads/${lead.id}/notes/${note.id}`, { method: 'DELETE', body: '{}' }); }
    catch (e) { setError(e instanceof ApiError ? e.message : t('common.actionFailed')); }
    finally { setBusy(false); await reload(); }
  }

  return (
    <section>
      <h2 className="text-lg font-semibold">{t('leads.history')}</h2>
      <p className="mb-3 mt-1 text-sm text-slate-500">{t('leads.historyHint')}</p>
      {error && <div className="mb-3"><Notice>{error}</Notice></div>}
      <ol className="space-y-2 text-sm">
        {items.map(e => (
          <li key={e.key} className="rounded-md border border-slate-200 bg-white px-4 py-3">
            <p className="text-xs text-slate-500">{dateTime(e.at)} · {e.who}</p>
            {e.lines.sort((a, b) => a.rank - b.rank).map((l, i) => <p key={i} className="mt-1">{l.node}</p>)}
            {e.notes.map(n => (
              <div key={n.id} className="mt-2 border-l-2 border-brand/40 pl-3">
                <div className="flex items-start justify-between gap-3 text-xs text-slate-500">
                  <span>{t('event.note')}</span>
                  {n.canDelete && <button type="button" disabled={busy} onClick={() => void remove(n)} className="hover:text-red-700">{t('notes.delete')}</button>}
                </div>
                <p className="mt-0.5 whitespace-pre-wrap break-words">{n.body}</p>
              </div>
            ))}
          </li>
        ))}
      </ol>
    </section>
  );
}

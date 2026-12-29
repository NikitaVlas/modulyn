'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { LeadHomeItem, LeadsSummaryResponse, LeadsTodayResponse } from '@modulyn/contracts';
import { Icon } from '../../components/icons';
import { Button, Notice, PageTitle, SectionTitle, buttonClass, segmentClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api, post } from '../auth/api';
import { LeadsSummary } from './LeadsSummary';
import { NextContact, telHref } from './NextContact';

/**
 * Главная (Phase 13, U8): кому позвонить сегодня, на что ещё никто не ответил, числа по статусам.
 * «Сегодня» — по времени компании. Начальный выбор «мои / все» делает сервер по роли; «мои» включают заявки без ответственного (N4).
 */
export function LeadsHome({ enabled, summary, onChanged }: { enabled: boolean; summary: LeadsSummaryResponse | null; onChanged: () => void }) {
  const { t, dayLong, dateTime } = useI18n();
  const [scope, setScope] = useState<'mine' | 'all' | null>(null);
  const [data, setData] = useState<LeadsTodayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback((isCurrent: () => boolean = () => true) =>
    api<LeadsTodayResponse>('/api/leads/today' + (scope ? `?scope=${scope}` : '')).then(d => { if (isCurrent()) { setData(d); setError(null); } }, e => {
      if (isCurrent()) setError(e instanceof ApiError && e.status === 403 ? t('leads.disabled') : t('leads.loadFailed'));
    }), [scope, t]);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [enabled, load]);

  /** «Взять себе» (U7). Если заявку уже взяли, список обновится и покажет сообщение сервера. */
  async function take(lead: LeadHomeItem) {
    setBusy(true);
    setMessage(null);
    try { await post(`/api/leads/${lead.id}/take`); setMessage({ tone: 'info', text: t('leads.taken', { name: lead.name }) }); }
    catch (e) { setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('common.actionFailed') }); }
    await load();
    onChanged();
    setBusy(false);
  }

  if (!enabled) return <><PageTitle>{t('nav.home')}</PageTitle><p className="mt-4 text-muted">{t('tenant.noModules')}</p></>;
  if (!data) return error ? <Notice>{error}</Notice> : <p className="text-muted">{t('common.loading')}</p>;
  const { unanswered } = data;
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><PageTitle>{dayLong(data.today)}</PageTitle><p className="mt-1.5 text-muted">{t('home.line', { due: data.total, open: unanswered.total })}</p></div>
        <Link href="/leads/new" className={buttonClass('primary')}><Icon name="plus" />{t('leads.new')}</Link>
      </div>
      {error && <Notice>{error}</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>{t('today.title')}</SectionTitle>
          <div role="group" aria-label={t('today.scope')} className="flex gap-1">
            {(['mine', 'all'] as const).map(s => (
              <button key={s} type="button" aria-pressed={data.scope === s} onClick={() => setScope(s)} className={segmentClass(data.scope === s)}>{t(`today.${s}` as const)}</button>
            ))}
          </div>
        </div>
        <Rows empty={t('today.empty')}>
          {data.items.map(l => (
            <Row key={l.id} lead={l} note={l.assignee?.name ?? t('leads.unassigned')}>
              <NextContact lead={l} today={data.today} className="text-[15px] font-medium" />
              {l.phone ? <a href={telHref(l.phone)} className={buttonClass('secondary')}><Icon name="phone" />{l.phone}</a>
                : l.email && <a href={`mailto:${l.email}`} className={buttonClass('secondary')}><Icon name="mail" />{t('leads.write')}</a>}
            </Row>
          ))}
        </Rows>
        {data.total > data.items.length && <p className="mt-2 text-sm text-muted">{t('today.shown', { shown: data.items.length, total: data.total })}</p>}
      </section>

      <section>
        <div className="mb-2"><SectionTitle>{t('home.unanswered')}</SectionTitle></div>
        <Rows empty={t('home.unansweredEmpty')}>
          {unanswered.items.map(l => (
            <Row key={l.id} lead={l}>
              <span className="text-sm text-muted">{dateTime(l.createdAt)}</span>
              <Button variant="secondary" disabled={busy} aria-label={`${t('leads.take')}: ${l.name}`} onClick={() => void take(l)}>{t('leads.take')}</Button>
            </Row>
          ))}
        </Rows>
        {unanswered.total > unanswered.items.length && (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-muted">
            {t('today.shown', { shown: unanswered.items.length, total: unanswered.total })}
            <Link href="/leads?status=NEW&assignee=none&sort=created_asc" className={buttonClass('quiet')}>{t('home.showAll')}</Link>
          </p>
        )}
      </section>

      {summary && <section><div className="mb-3"><SectionTitle>{t('home.byStatus')}</SectionTitle></div><LeadsSummary summary={summary} /></section>}
    </div>
  );
}

function Rows({ empty, children }: { empty: string; children: ReactNode[] }) {
  return (
    <div className="border-t-2 border-ink">
      {children.length === 0 ? <p className="border-b border-line px-2 py-5 text-muted">{empty}</p> : <ul>{children}</ul>}
    </div>
  );
}

function Row({ lead, note, children }: { lead: LeadHomeItem; note?: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-2 py-3 hover:bg-panel/60">
      <Link href={`/leads/${lead.id}`} className="block min-h-11 min-w-0 flex-[1_1_300px]">
        <span className="block break-words text-[17px] font-semibold">{lead.name}</span>
        <span className="line-clamp-2 break-words text-sm text-muted">{[note, lead.snippet ?? (note ? null : lead.phone ?? lead.email)].filter(Boolean).join(' · ')}</span>
      </Link>
      {children}
    </li>
  );
}

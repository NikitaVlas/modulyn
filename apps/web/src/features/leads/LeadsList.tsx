'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { LeadAssignee, LeadListResponse, LeadsSummaryResponse } from '@modulyn/contracts';
import type { MessageKey, Params } from '@modulyn/i18n';
import { Icon } from '../../components/icons';
import { Button, Notice, PageTitle, buttonClass, inputClass, segmentClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api } from '../auth/api';
import { LEAD_STATUSES, StatusBadge } from './LeadsSummary';
import { NextContact } from './NextContact';

type T = (key: MessageKey, params?: Params) => string;
export function sourceLabel(t: T, source: 'WEB_FORM' | 'MANUAL', detail: string | null): string {
  const base = t(`source.${source}` as const);
  return detail ? `${base} · ${detail}` : base;
}

/** Состояние списка живёт в адресе страницы (L2): ссылку с фильтрами можно отправить коллеге. */
export type LeadsQuery = Record<string, string | undefined>;

function buildQuery(q: LeadsQuery): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
  return params.toString();
}

/** Список заявок (7.5, Phase 13): статус, поиск, ответственный, страницы; на телефоне — строки вместо таблицы. */
export function LeadsList({ query, summary }: { query: LeadsQuery; summary: LeadsSummaryResponse | null }) {
  const { t, date, dateTime } = useI18n();
  const router = useRouter();
  const [data, setData] = useState<LeadListResponse | null>(null);
  const [assignees, setAssignees] = useState<LeadAssignee[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(query.q ?? '');
  const qs = buildQuery(query);

  // Поиск в адресе сменился не из поля (меню, кнопка «Назад») — поле показывает новое значение.
  const [seen, setSeen] = useState(query.q);
  if (seen !== query.q) { setSeen(query.q); setSearch(query.q ?? ''); }

  useEffect(() => {
    let cancelled = false;
    api<LeadListResponse>('/api/leads' + (qs ? `?${qs}` : '')).then(d => { if (!cancelled) { setData(d); setError(null); } }, e => {
      if (!cancelled) setError(e instanceof ApiError && e.status === 403 ? t('leads.disabled') : e instanceof ApiError ? e.message : t('leads.loadFailed'));
    });
    return () => { cancelled = true; };
  }, [qs, t]);

  useEffect(() => { api<LeadAssignee[]>('/api/leads/assignees').then(setAssignees, () => undefined); }, []);

  /** Новое состояние фильтров → новый адрес; при смене фильтра — первая страница. */
  function go(changes: LeadsQuery, keepPage = false) {
    const s = buildQuery({ ...query, ...changes, ...(keepPage ? {} : { page: undefined }) });
    router.push('/leads' + (s ? `?${s}` : ''));
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    go({ q: search.trim() || undefined });
  }

  // В адресе может быть несколько статусов через запятую (старая ссылка): тогда нажаты все они.
  const selected = new Set((query.status ?? '').split(',').filter(Boolean));
  const page = Number(query.page ?? '1');
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = Boolean(query.status || query.assignee || query.q);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle>{t('leads.title')}</PageTitle>
        <Link href="/leads/new" className={buttonClass('primary')}><Icon name="plus" />{t('leads.new')}</Link>
      </div>

      <div className="space-y-3.5">
        {/* На телефоне статусы прокручиваются в одну строку, чтобы список начинался выше. */}
        <div role="group" aria-label={t('leads.statusFilter')} className="-mx-4 flex gap-1 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
          <button type="button" aria-pressed={selected.size === 0} onClick={() => go({ status: undefined })} className={segmentClass(selected.size === 0)}>{t('leads.allStatuses')} <span className="font-normal">{summary?.total}</span></button>
          {LEAD_STATUSES.map(s => (
            <button key={s} type="button" aria-pressed={selected.has(s)} onClick={() => go({ status: s })} className={segmentClass(selected.has(s))}>
              {t(`leadStatuses.${s}` as const)} <span className="font-normal">{summary?.byStatus[s]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          <form role="search" onSubmit={submitSearch} className="relative flex-[3_1_260px]">
            <input type="search" enterKeyHint="search" aria-label={t('leads.search')} placeholder={t('leads.searchPlaceholder')} value={search} maxLength={100}
              onChange={e => { setSearch(e.target.value); if (!e.target.value && query.q) go({ q: undefined }); }} className={`${inputClass} pr-12`} />
            <button type="submit" aria-label={t('leads.find')} title={t('leads.find')} className="absolute right-0 top-0 grid size-11 place-items-center rounded-lg text-panel-muted hover:text-ink"><Icon name="search" /></button>
          </form>
          <select aria-label={t('leads.assignee')} value={query.assignee ?? ''} onChange={e => go({ assignee: e.target.value || undefined })} className={`${inputClass} !w-auto flex-[1_1_180px]`}>
            <option value="">{t('leads.allAssignees')}</option>
            <option value="me">{t('leads.mine')}</option>
            <option value="none">{t('leads.unassigned')}</option>
            {assignees.map(a => <option key={a.userId} value={a.userId}>{a.name}</option>)}
          </select>
          <select aria-label={t('leads.sort')} value={query.sort ?? 'created_desc'} onChange={e => go({ sort: e.target.value === 'created_desc' ? undefined : e.target.value })} className={`${inputClass} !w-auto flex-[1_1_160px]`}>
            <option value="created_desc">{t('leads.newestFirst')}</option>
            <option value="created_asc">{t('leads.oldestFirst')}</option>
          </select>
        </div>
      </div>

      {error && <Notice>{error}</Notice>}
      {!error && !data && <p className="text-muted">{t('common.loading')}</p>}
      {data && data.items.length === 0 && <p className="border-t-2 border-ink px-2 py-5 text-muted">{filtered ? t('leads.noneFiltered') : t('leads.empty')}</p>}

      {data && data.items.length > 0 && (
        <div>
          <table className="hidden w-full table-fixed text-left text-[15px] lg:table">
            <thead className="border-b border-line text-sm text-muted">
              <tr>
                <th scope="col" className={`${TH} w-[26%]`}>{t('common.name')}</th><th scope="col" className={`${TH} w-[16%]`}>{t('leads.col.status')}</th>
                <th scope="col" className={`${TH} w-[24%]`}>{t('contact.next')}</th><th scope="col" className={`${TH} w-[18%]`}>{t('leads.assignee')}</th>
                <th scope="col" className={`${TH} w-[16%]`}>{t('leads.col.date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {data.items.map(l => (
                <tr key={l.id} className="cursor-pointer hover:bg-panel/60" onClick={() => router.push(`/leads/${l.id}`)}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    <Link href={`/leads/${l.id}`} onClick={e => e.stopPropagation()} className="block min-h-11 break-words">
                      <span className="block text-base font-semibold">{l.name}</span><span className="block text-sm text-muted">{l.phone ?? l.email ?? '—'}</span>
                    </Link>
                  </th>
                  <td className={TD}><StatusBadge status={l.status} /></td>
                  <td className={TD}><NextContact lead={l} today={data.today} /></td>
                  <td className={`${TD} break-words ${l.assignee ? '' : 'text-muted'}`}>{l.assignee?.name ?? t('leads.notAssigned')}</td>
                  <td className={`${TD} text-muted`}>{dateTime(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="border-t-2 border-ink lg:hidden">
            {data.items.map(l => (
              <li key={l.id} className="border-b border-line">
                <Link href={`/leads/${l.id}`} className="block space-y-1 px-1 py-3 hover:bg-panel/60">
                  <span className="flex items-start justify-between gap-3"><b className="min-w-0 break-words text-[17px] font-semibold">{l.name}</b><StatusBadge status={l.status} /></span>
                  <span className="block text-[15px]"><NextContact lead={l} today={data.today} /></span>
                  <span className="block text-sm text-muted">{l.assignee?.name ?? t('leads.notAssigned')} · {t('leads.col.date')}: {date(l.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
            <span>{t('leads.totalShort', { count: data.total })}</span>
            {pages > 1 && (
              <div className="flex items-center gap-3">
                <Button variant="secondary" disabled={page <= 1} onClick={() => go({ page: String(page - 1) }, true)}>{t('common.back')}</Button>
                <span>{t('leads.page', { page, pages })}</span>
                <Button variant="secondary" disabled={page >= pages} onClick={() => go({ page: String(page + 1) }, true)}>{t('common.forward')}</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const TH = 'px-3.5 py-2.5 font-medium';
const TD = 'px-3.5 py-3 align-middle';

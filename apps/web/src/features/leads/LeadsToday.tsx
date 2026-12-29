'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { LeadsTodayResponse } from '@modulyn/contracts';
import { Notice } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api } from '../auth/api';
import { StatusBadge } from './LeadsList';

/** «На сегодня» на главной (Phase 12, N4): сегодняшние и просроченные. Начальный выбор «мои / все» делает сервер по роли. */
export function LeadsToday() {
  const { t, day } = useI18n();
  const [scope, setScope] = useState<'mine' | 'all' | null>(null);
  const [data, setData] = useState<LeadsTodayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<LeadsTodayResponse>('/api/leads/today' + (scope ? `?scope=${scope}` : '')).then(d => { if (!cancelled) { setData(d); setError(null); } }, e => {
      if (!cancelled) setError(e instanceof ApiError && e.status === 403 ? t('leads.disabled') : t('leads.loadFailed'));
    });
    return () => { cancelled = true; };
  }, [scope, t]);

  if (error) return <Notice>{error}</Notice>;
  if (!data) return <p className="text-sm text-slate-500">{t('common.loading')}</p>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('today.scope')}>
        {(['mine', 'all'] as const).map(s => (
          <button key={s} type="button" aria-pressed={data.scope === s} onClick={() => setScope(s)}
            className={`rounded-full border px-3 py-1 text-sm ${data.scope === s ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{t(`today.${s}` as const)}</button>
        ))}
      </div>
      {data.items.length === 0
        ? <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">{t('today.empty')}</p>
        : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-sm">
            {data.items.map(l => (
              <li key={l.id}>
                <Link href={`/leads/${l.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-slate-50">
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{l.name}</span>
                    <span className="block break-words text-slate-600">{l.phone ?? l.email}{l.assignee ? ` · ${l.assignee.name}` : ''}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    {l.nextContactOn && l.nextContactOn < data.today && <span className="text-xs font-semibold text-red-700">{t('contact.overdue')}: {day(l.nextContactOn)}</span>}
                    <StatusBadge status={l.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      {data.total > data.items.length && <p className="mt-2 text-xs text-slate-500">{t('today.shown', { shown: data.items.length, total: data.total })}</p>}
    </div>
  );
}

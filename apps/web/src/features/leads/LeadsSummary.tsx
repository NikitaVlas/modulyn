'use client';

import Link from 'next/link';
import type { LeadStatus, LeadsSummaryResponse } from '@modulyn/contracts';
import { useI18n } from '../../i18n/client';

export const LEAD_STATUSES: LeadStatus[] = ['NEW', 'IN_PROGRESS', 'CONTACTED', 'CONVERTED', 'CLOSED'];

export const STATUS_STYLE: Record<LeadStatus, string> = {
  NEW: 'bg-[#e3ecfd] text-[#1b46a8]', IN_PROGRESS: 'bg-[#fdf0d8] text-[#7a4300]', CONTACTED: 'bg-[#ece7fb] text-[#5333b5]',
  CONVERTED: 'bg-ok-soft text-ok', CLOSED: 'bg-line-soft text-[#43514e]',
};

/** Статус одной заявки (в сводке и фильтрах — множественное число, здесь — единственное). */
export function StatusBadge({ status }: { status: LeadStatus }) {
  const { t } = useI18n();
  return <span className={`inline-block shrink-0 whitespace-nowrap rounded-md px-2.5 py-0.5 text-sm font-medium ${STATUS_STYLE[status]}`}>{t(`leadStatus.${status}` as const)}</span>;
}

/** Числа по статусам на главной (M8, U8): каждое открывает список с этим статусом. */
export function LeadsSummary({ summary }: { summary: LeadsSummaryResponse }) {
  const { t } = useI18n();
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {LEAD_STATUSES.map(s => (
        <li key={s}>
          <Link href={`/leads?status=${s}`} className={`block min-h-[76px] rounded-lg px-3.5 py-2.5 hover:brightness-95 ${STATUS_STYLE[s]}`}>
            <span className="block text-[26px] font-semibold leading-tight">{summary.byStatus[s]}</span>
            <span className="text-sm font-medium">{t(`leadStatuses.${s}` as const)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

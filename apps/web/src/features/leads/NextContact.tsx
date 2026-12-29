'use client';

import type { LeadListItem } from '@modulyn/contracts';
import { useI18n } from '../../i18n/client';

/** Дата следующего контакта словами (Phase 13): «Сегодня», «Просрочено, …», «чт, 31 декабря»; у завершённых заявок не нужна. */
export function NextContact({ lead, today, className = '' }: { lead: Pick<LeadListItem, 'status' | 'nextContactOn'>; today: string; className?: string }) {
  const { t, dayName } = useI18n();
  const next = lead.nextContactOn;
  if (lead.status === 'CONVERTED' || lead.status === 'CLOSED') return <span className={`text-muted ${className}`}>{t('contact.notNeeded')}</span>;
  if (!next) return <span className={`text-muted ${className}`}>{t('contact.none')}</span>;
  if (next < today) return <span className={`text-danger ${className}`}>{t('contact.overdueOn', { date: dayName(next, today) })}</span>;
  return <span className={className}>{next === today ? t('contact.today') : dayName(next, today)}</span>;
}

/** Ссылка для звонка: в адресе только цифры и плюс, на экране — как записано. */
export const telHref = (phone: string) => 'tel:' + phone.replace(/[^\d+]/g, '');

'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { LeadAssignee, LeadDetail, LeadStatus, TenantRole } from '@modulyn/contracts';
import { Icon } from '../../components/icons';
import { Button, Notice, PageTitle, buttonClass, inputClass, labelClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api, post } from '../auth/api';
import { LeadHistory } from './LeadHistory';
import { LeadNotes } from './LeadNotes';
import { sourceLabel } from './LeadsList';
import { LEAD_STATUSES, StatusBadge } from './LeadsSummary';
import { telHref } from './NextContact';

/**
 * Карточка заявки (7.6, Phase 13, U6): связаться, записать, история; сбоку — статус, ответственный и данные заявки.
 * Статус меняют обе роли, сразу при выборе; ответственного назначает администратор, свободную заявку каждый берёт себе (U7).
 * При конфликте (заявку уже изменили, L3) карточка перезагружается и показывает актуальное состояние.
 */
export function LeadCard({ id, role, onChanged }: { id: string; role: TenantRole; onChanged: () => void }) {
  const { t, dateTime } = useI18n();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [assignees, setAssignees] = useState<LeadAssignee[]>([]);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [missing, setMissing] = useState(false);
  const router = useRouter();

  const load = useCallback(() => api<LeadDetail>(`/api/leads/${id}`).then(setLead, e => {
    if (e instanceof ApiError && e.status === 404) setMissing(true);
    else setMessage({ tone: 'error', text: t(e instanceof ApiError && e.status === 403 ? 'leads.disabled' : 'leads.loadOneFailed') });
  }), [id, t]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (role === 'TENANT_ADMIN') api<LeadAssignee[]>('/api/leads/assignees').then(setAssignees, () => undefined); }, [role]);

  async function act(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    try { await action(); setMessage({ tone: 'info', text: done }); }
    catch (e) { setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('common.actionFailed') }); }
    finally { await load(); setBusy(false); onChanged(); }
  }

  /** Удаление (Phase 9, F6): только администратор; необратимо — вернуть можно лишь из резервной копии. */
  async function remove() {
    setBusy(true);
    setMessage(null);
    try {
      await api(`/api/leads/${id}`, { method: 'DELETE', body: '{}' });
      router.push('/leads?deleted=1');
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : t('leads.deleteFailed') });
      setBusy(false);
    }
  }

  const back = <Link href="/leads" className={buttonClass('quiet', '-ml-2.5')}><Icon name="back" />{t('leads.backToAll')}</Link>;
  if (missing) return <>{back}<div className="mt-3"><Notice>{t('leads.notFound')}</Notice></div></>;
  if (!lead) return message ? <Notice tone={message.tone}>{message.text}</Notice> : <p className="text-muted">{t('common.loading')}</p>;

  // Ответственный мог потерять доступ: в списке активных его нет, но карточка должна его показывать.
  const options = lead.assignee && !assignees.some(a => a.userId === lead.assignee?.userId) ? [lead.assignee, ...assignees] : assignees;
  return (
    <>
      {back}
      <div className="mb-6 mt-1 flex flex-wrap items-center justify-between gap-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5"><PageTitle>{lead.name}</PageTitle><StatusBadge status={lead.status} /></div>
        <div className="flex flex-wrap gap-2">
          {lead.phone && <a href={telHref(lead.phone)} className={buttonClass('secondary')}><Icon name="phone" />{lead.phone}</a>}
          {lead.email && <a href={`mailto:${lead.email}`} className={buttonClass('secondary')}><Icon name="mail" />{t('leads.write')}</a>}
        </div>
      </div>
      {message && <div className="mb-5"><Notice tone={message.tone}>{message.text}</Notice></div>}

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-8">
          {/* На телефоне сообщение человека важнее всего остального — оно до формы; на большом экране — сбоку. */}
          {lead.message && <div className="lg:hidden"><Item label={t('leads.message')}><span className="whitespace-pre-wrap">{lead.message}</span></Item></div>}
          <LeadNotes lead={lead} reload={load} />
          <LeadHistory lead={lead} reload={load} />
        </div>
        <aside aria-label={t('leads.details')} className="min-w-0 space-y-5">
          <label className={labelClass}>
            <span className="mb-1.5 block">{t('leads.status')}</span>
            <select value={lead.status} disabled={busy} className={`${inputClass} font-normal`} onChange={e => {
              const to = e.target.value as LeadStatus;
              void act(() => post(`/api/leads/${id}/status`, { from: lead.status, to }), t('leads.statusChanged', { status: t(`leadStatus.${to}` as const) }));
            }}>
              {LEAD_STATUSES.map(s => <option key={s} value={s}>{t(`leadStatus.${s}` as const)}</option>)}
            </select>
          </label>
          <div className="space-y-2">
            {role === 'TENANT_ADMIN' ? (
              <label className={labelClass}>
                <span className="mb-1.5 block">{t('leads.assignee')}</span>
                <select value={lead.assignee?.userId ?? ''} disabled={busy} className={`${inputClass} font-normal`} onChange={e => {
                  const userId = e.target.value || null;
                  void act(() => api(`/api/leads/${id}/assignee`, { method: 'PUT', body: JSON.stringify({ userId }) }), t(userId ? 'leads.assignedDone' : 'leads.unassignedDone'));
                }}>
                  <option value="">{t('leads.notAssigned')}</option>
                  {options.map(a => <option key={a.userId} value={a.userId}>{a.name}</option>)}
                </select>
              </label>
            ) : <div><p className="text-sm font-medium">{t('leads.assignee')}</p><p className="mt-0.5">{lead.assignee?.name ?? t('leads.notAssigned')}</p></div>}
            {!lead.assignee && <Button variant="secondary" full disabled={busy} onClick={() => void act(() => post(`/api/leads/${id}/take`), t('leads.taken', { name: lead.name }))}>{t('leads.take')}</Button>}
          </div>
          <dl className="space-y-3.5 border-t border-line pt-5 text-[15px]">
            {lead.message && <div className="hidden lg:block"><dt className="text-sm text-muted">{t('leads.message')}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{lead.message}</dd></div>}
            <Row label={t('common.email')} value={lead.email} />
            <Row label={t('common.phone')} value={lead.phone} />
            <Row label={t('leads.col.source')} value={sourceLabel(t, lead.source, lead.sourceDetail)} />
            <Row label={t('leads.col.date')} value={dateTime(lead.createdAt)} />
          </dl>
          {role === 'TENANT_ADMIN' && (asking ? (
            <div role="group" aria-label={t('leads.deleteTitle')} className="space-y-3 rounded-xl bg-danger-soft p-4 text-[15px]">
              <p>{t('leads.deleteText')}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" disabled={busy} onClick={() => void remove()}>{t('leads.deleteTitle')}</Button>
                <Button variant="secondary" autoFocus disabled={busy} onClick={() => setAsking(false)}>{t('leads.keep')}</Button>
              </div>
            </div>
          ) : <button type="button" onClick={() => setAsking(true)} className="-ml-2.5 min-h-11 rounded-lg px-2.5 text-[15px] font-medium text-danger hover:bg-danger-soft">{t('leads.deleteTitle')}</button>)}
        </aside>
      </div>
    </>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return <><p className="text-sm text-muted">{label}</p><p className="[overflow-wrap:anywhere]">{children}</p></>;
}

function Row({ label, value }: { label: string; value: string | null }) {
  return <div><dt className="text-sm text-muted">{label}</dt><dd className="[overflow-wrap:anywhere]">{value ?? '—'}</dd></div>;
}

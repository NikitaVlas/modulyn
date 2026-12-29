'use client';

import type { Hosting, LeadsSummaryResponse, ModuleKey, TenantCapabilitiesResponse, TenantMeResponse } from '@modulyn/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Brand, Button, Centered, Loading, Notice } from '../../components/ui';
import { useAccountLocale, useI18n } from '../../i18n/client';
import { FormsAdmin } from '../forms/FormsAdmin';
import { LeadCard } from '../leads/LeadCard';
import { LeadsHome } from '../leads/LeadsToday';
import { LeadsList, type LeadsQuery } from '../leads/LeadsList';
import { NewLead } from '../leads/NewLead';
import { MembersAdmin } from '../members/MembersAdmin';
import { Settings, type SettingsTab } from '../settings/Settings';
import { Shell, type NavKey } from '../shell/Shell';
import { ApiError, api, originOf, post } from './api';

export type Section = 'home' | 'users' | 'leads' | 'lead' | 'lead-new' | 'forms' | `settings-${SettingsTab}`;

interface Session { me: TenantMeResponse; modules: ModuleKey[]; summary: LeadsSummaryResponse | null }
/**
 * Последние данные каркаса: каждый раздел — отдельная страница, и без этого при каждом переходе мигала бы «Загрузка…».
 * Живёт только в открытой вкладке этого хоста (на сервере не заполняется); при каждом переходе данные перечитываются.
 */
let last: Session | null = null;

/**
 * CRM компании (3.7, Phase 13): вход, данные пользователя и выбор раздела; меню и выход рисует Shell.
 * Нет сессии этой компании — переход через центральный вход (/api/auth/handoff/start).
 */
export function TenantHome({ hosting, error, section = 'home', leadsQuery = {}, leadId, leadDeleted = false }: {
  hosting: Hosting; error?: string | undefined; section?: Section;
  /** Фильтры списка заявок из адреса страницы (7.5). */
  leadsQuery?: LeadsQuery;
  leadId?: string;
  /** Переход после удаления заявки — показать подтверждение над списком. */
  leadDeleted?: boolean;
}) {
  const { t } = useI18n();
  const [session, setSession] = useState<Session | null>(last);
  const [state, setState] = useState<'ok' | 'handoff-error' | 'missing' | 'failed'>(error === 'handoff' ? 'handoff-error' : 'ok');
  useAccountLocale(session?.me.locale);

  const load = useCallback(async () => {
    try {
      const me = await api<TenantMeResponse>('/api/auth/me');
      // Меню по включённым модулям компании (6.4). Это только удобство: доступ проверяет сервер.
      const caps = await api<TenantCapabilitiesResponse>('/api/tenant/capabilities').catch(() => ({ modules: last?.modules ?? [] }));
      const summary = caps.modules.includes('leads') ? await api<LeadsSummaryResponse>('/api/leads/summary').catch(() => last?.summary ?? null) : null;
      last = { me, modules: caps.modules, summary };
      setSession(last);
    } catch (e) {
      // Маршрут API (nginx → Nest), а не страница Next.js: нужна полная навигация браузера.
      // to — открыть после входа ту же страницу (ссылка из письма, Phase 12); допустимые адреса проверяет сервер.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      if (e instanceof ApiError && e.status === 401) window.location.href = '/api/auth/handoff/start?to=' + encodeURIComponent(window.location.pathname);
      else if (e instanceof ApiError && e.status === 404) setState('missing');
      else if (!last) setState('failed'); // краткий сбой не должен закрывать уже открытую страницу
    }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- загрузка данных: состояние меняется после ответа сервера
  useEffect(() => { if (error !== 'handoff') void load(); }, [error, load]);

  /** Число новых заявок в меню и счётчики статусов — после изменений в разделах. */
  const refreshSummary = useCallback(() => {
    api<LeadsSummaryResponse>('/api/leads/summary').then(summary => {
      if (last) { last = { ...last, summary }; setSession(last); }
    }, () => undefined);
  }, []);

  async function signOut() {
    try { await post('/api/auth/logout', {}, { retry: false }); } finally { window.location.href = originOf('app', hosting) + '/login'; }
  }

  if (state === 'handoff-error') {
    return (
      <Centered>
        <Brand />
        <div className="mt-4 space-y-4">
          <Notice>{t('tenant.handoffFailed')}</Notice>
          {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination -- маршрут API, не страница */}
          <Button full onClick={() => { window.location.href = '/api/auth/handoff/start'; }}>{t('tenant.tryAgain')}</Button>
        </div>
      </Centered>
    );
  }
  if (state === 'missing') return <Centered><Brand /><h1 className="mt-3 text-xl font-semibold">{t('common.notFound')}</h1></Centered>;
  if (state === 'failed') return <Centered><Notice>{t('common.serviceDown')}</Notice></Centered>;
  if (!session) return <Loading />;

  const { me, modules, summary } = session;
  const isAdmin = me.role === 'TENANT_ADMIN';
  const adminOnly = <Notice>{t('common.adminOnly')}</Notice>;
  const nav: NavKey = section.startsWith('settings') ? 'settings' : section === 'lead' ? 'leads' : section as NavKey;
  return (
    <Shell me={me} modules={modules} current={nav} newLeads={summary?.byStatus.NEW ?? 0} onSignOut={() => void signOut()}>
      {/* Сервер сам ответит MODULE_DISABLED, если модуль отключён, — разделы покажут сообщение. */}
      {section === 'home' && <LeadsHome enabled={modules.includes('leads')} summary={summary} onChanged={refreshSummary} />}
      {section === 'leads' && (
        <>
          {leadDeleted && <div className="mb-5"><Notice tone="info">{t('leads.deleted')}</Notice></div>}
          <LeadsList query={leadsQuery} summary={summary} />
        </>
      )}
      {section === 'lead' && leadId && <LeadCard key={leadId} id={leadId} role={me.role} onChanged={refreshSummary} />}
      {section === 'lead-new' && <NewLead />}
      {section === 'users' && (isAdmin ? <MembersAdmin /> : adminOnly)}
      {section === 'forms' && (isAdmin ? <FormsAdmin /> : adminOnly)}
      {section.startsWith('settings-') && <Settings tab={section.slice('settings-'.length) as SettingsTab} me={me} mail={modules.includes('leads')} />}
    </Shell>
  );
}

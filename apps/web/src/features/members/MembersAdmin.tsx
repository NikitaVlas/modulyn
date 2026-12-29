'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { InvitationSentResponse, MemberEntry, MembersResponse, TenantRole } from '@modulyn/contracts';
import { Icon } from '../../components/icons';
import { Button, Field, Notice, PageTitle, SectionTitle, inputClass, labelClass } from '../../components/ui';
import { useI18n } from '../../i18n/client';
import { ApiError, api, post } from '../auth/api';

/**
 * Пользователи компании (5.4): участники, ожидающие приглашения, приглашение, роль и доступ.
 * Права проверяет сервер (только администратор компании); здесь — удобный интерфейс к ним.
 */
export function MembersAdmin() {
  const { t, date } = useI18n();
  const [data, setData] = useState<MembersResponse | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const errorText = useCallback((e: unknown) => (e instanceof ApiError ? e.message : t('common.actionFailed')), [t]);

  const reload = useCallback(() => {
    api<MembersResponse>('/api/members').then(setData, e => setMessage({ tone: 'error', text: errorText(e) }));
  }, [errorText]);
  useEffect(() => { reload(); }, [reload]);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    try { await action(); setMessage({ tone: 'info', text: done }); reload(); }
    catch (e) { setMessage({ tone: 'error', text: errorText(e) }); }
    finally { setBusy(false); }
  }

  const patch = (m: MemberEntry, body: Record<string, unknown>, done: string) =>
    run(() => api(`/api/members/${m.userId}`, { method: 'PATCH', body: JSON.stringify(body) }), done);

  function toggle(m: MemberEntry) {
    if (m.isActive && !window.confirm(t('members.disableConfirm', { name: m.name }))) return;
    void patch(m, { isActive: !m.isActive }, t(m.isActive ? 'members.accessDisabled' : 'members.accessEnabled'));
  }

  const roleLabel = (role: TenantRole) => t(`role.${role}` as const);

  const roleSelect = (m: MemberEntry) => m.isSelf ? <span>{roleLabel(m.role)}</span> : (
    <select aria-label={t('members.roleOf', { name: m.name })} disabled={busy} value={m.role} className={inputClass}
      onChange={e => void patch(m, { role: e.target.value }, t('members.roleChanged'))}>
      <option value="MANAGER">{roleLabel('MANAGER')}</option>
      <option value="TENANT_ADMIN">{roleLabel('TENANT_ADMIN')}</option>
    </select>
  );

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle>{t('members.title')}</PageTitle>
        <Button aria-expanded={inviting} onClick={() => setInviting(!inviting)}><Icon name={inviting ? 'close' : 'plus'} />{t(inviting ? 'common.cancel' : 'members.invite')}</Button>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {inviting && <InviteForm onSent={(sent, email) => {
        setInviting(false);
        setMessage(sent ? { tone: 'info', text: t('members.invited', { email }) } : { tone: 'error', text: t('members.inviteMailFailed') });
        reload();
      }} />}

      {!data ? <p className="text-muted">{t('common.loading')}</p> : (
        <ul className="border-t-2 border-ink">
          {data.members.map(m => (
            <li key={m.userId} className={ROW}>
              <Person name={m.isSelf ? `${m.name} ${t('members.you')}` : m.name} email={m.email} />
              {roleSelect(m)}
              <span className={m.isActive ? '' : 'text-danger'}>{t(m.isActive ? 'members.active' : 'members.inactive')}</span>
              <div className="md:justify-self-end">{!m.isSelf && <Button variant="secondary" disabled={busy} aria-label={`${t(m.isActive ? 'common.disable' : 'common.enable')}: ${m.name}`} onClick={() => toggle(m)}>{t(m.isActive ? 'common.disable' : 'common.enable')}</Button>}</div>
            </li>
          ))}
        </ul>
      )}

      {data && data.invitations.length > 0 && (
        <section>
          <div className="mb-2"><SectionTitle>{t('members.pending')}</SectionTitle></div>
          <ul className="border-t-2 border-ink">
            {data.invitations.map(i => (
              <li key={i.id} className={ROW}>
                <Person name={i.name} email={i.email} />
                <span>{roleLabel(i.role)}</span>
                <span><span className={`inline-block rounded-md px-2.5 py-0.5 text-sm font-medium ${i.expired ? 'bg-danger-soft text-danger' : 'bg-[#fdf0d8] text-[#7a4300]'}`}>{i.expired ? t('members.linkExpired') : t('members.invitedUntil', { date: date(i.expiresAt) })}</span></span>
                <div className="flex flex-wrap gap-2 md:justify-self-end">
                  <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
                    const r = await post<InvitationSentResponse>(`/api/members/invitations/${i.id}/resend`);
                    if (!r.invitationSent) throw new ApiError(502, t('members.resendFailed'));
                  }, t('members.resent', { email: i.email }))}>{t('members.resend')}</Button>
                  <Button variant="quiet" className="text-danger" disabled={busy} onClick={() => void run(() => post(`/api/members/invitations/${i.id}/revoke`), t('members.revoked'))}>{t('members.revoke')}</Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const ROW = 'grid items-center gap-x-5 gap-y-2 border-b border-line px-2 py-3 text-[15px] md:grid-cols-[minmax(0,4fr)_minmax(0,3fr)_minmax(0,3fr)_minmax(0,5fr)]';

function Person({ name, email }: { name: string; email: string }) {
  return <div className="min-w-0"><p className="break-words text-base font-semibold">{name}</p><p className="text-sm text-muted [overflow-wrap:anywhere]">{email}</p></div>;
}

function InviteForm({ onSent }: { onSent: (sent: boolean, email: string) => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ email: '', name: '', role: 'MANAGER' as TenantRole });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await post<InvitationSentResponse>('/api/members/invitations', form);
      onSent(r.invitationSent, form.email);
      setForm({ email: '', name: '', role: 'MANAGER' });
    } catch (e) { setError(e instanceof ApiError ? e.message : t('common.actionFailed')); }
    finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl bg-panel p-5 md:grid-cols-[1fr_1fr_auto_auto] md:items-end">
      {error && <div className="md:col-span-4"><Notice>{error}</Notice></div>}
      <Field label={t('common.email')} type="email" required maxLength={320} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
      <Field label={t('common.name')} required maxLength={200} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
      <label className={labelClass}>
        <span className="mb-1.5 block">{t('members.col.role')}</span>
        <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value as TenantRole })} className={`${inputClass} font-normal`}>
          <option value="MANAGER">{t('role.MANAGER')}</option>
          <option value="TENANT_ADMIN">{t('role.TENANT_ADMIN')}</option>
        </select>
      </label>
      <Button type="submit" disabled={busy}>{busy ? t('common.sending') : t('members.inviteSend')}</Button>
    </form>
  );
}

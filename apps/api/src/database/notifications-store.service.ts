import { Injectable } from '@nestjs/common';
import type { Locale } from '@modulyn/i18n';
import type { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from './database.service.js';
import { TenantDb, type TenantTx } from './tenant-db.service.js';
import { leadsInScope } from './leads-scope.js';

export type MailKind = 'NEW_LEAD' | 'ASSIGNED' | 'DAILY';
export interface NotificationSettings { newLead: boolean; assigned: boolean; daily: boolean }
export interface MailTenant { id: string; slug: string; displayName: string }
/** Одно письмо: записи очереди одного вида для одного человека (новые заявки и назначения объединяются). */
export interface MailBatch { ids: string[]; userId: string; kind: MailKind; leadIds: string[]; digestDate: Date | null; attempts: number }
export interface MailLead { id: string; name: string; nextContactOn: Date | null }
export interface MailContent { to: string; locale: Locale; leads: MailLead[]; total: number; unanswered: MailLead[]; unansweredTotal: number }

const MINUTE = 60_000;
/** Запись занята на время отправки; если процесс упал, через это время её возьмут снова. */
const LEASE_MS = 5 * MINUTE;
/** Письма о новых заявках одному человеку — не чаще (спам через форму не должен забить почтовый ящик). */
const NEW_LEAD_PAUSE_MS = 5 * MINUTE;
/** Паузы после неудачи 1–5; шестая неудача — окончательная. */
const RETRY_MS = [5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 4 * 60 * MINUTE, 12 * 60 * MINUTE];
const DAY_MS = 24 * 60 * MINUTE;
const BATCH = 100;
/** Сколько заявок перечислять в одном блоке письма; остальные — числом. */
export const MAIL_LEADS = 20;

/** Письмо о новой заявке с сайта (N5) — в той же транзакции, что и заявка. Получают те, кто включил у себя. */
export async function enqueueNewLead(tx: TenantTx, tenantId: string, leadId: string): Promise<void> {
  const members = await tx.membership.findMany({ where: { isActive: true, notifyNewLead: true }, select: { userId: true } });
  if (members.length > 0) await tx.mailNotification.createMany({ data: members.map(m => ({ tenantId, userId: m.userId, kind: 'NEW_LEAD' as const, leadId })) });
}

/** Письмо новому ответственному (N6) — в той же транзакции, что и назначение. */
export async function enqueueAssigned(tx: TenantTx, tenantId: string, leadId: string, userId: string): Promise<void> {
  if ((await tx.membership.count({ where: { userId, isActive: true, notifyAssigned: true } })) === 0) return;
  await tx.mailNotification.create({ data: { tenantId, userId, kind: 'ASSIGNED', leadId } });
}

/**
 * Очередь писем и личные переключатели (Phase 12). Все данные компании — в её транзакции (RLS): фоновая задача
 * обходит активные компании по одной. Время передаётся параметром — так проверяются сутки, повторы и утро.
 */
@Injectable()
export class NotificationsStore {
  constructor(private readonly database: DatabaseService, private readonly tenantDb: TenantDb) {}

  async settings(userId: string): Promise<NotificationSettings> {
    const m = await this.tenantDb.run(tx => tx.membership.findFirstOrThrow({
      where: { userId }, select: { notifyNewLead: true, notifyAssigned: true, notifyDaily: true },
    }));
    return { newLead: m.notifyNewLead, assigned: m.notifyAssigned, daily: m.notifyDaily };
  }

  async updateSettings(userId: string, s: NotificationSettings): Promise<void> {
    await this.tenantDb.run(tx => tx.membership.updateMany({
      where: { userId }, data: { notifyNewLead: s.newLead, notifyAssigned: s.assigned, notifyDaily: s.daily },
    }));
  }

  /** Активные компании с включённым модулем «Заявки»: остальным писем не отправляем. */
  async tenants(): Promise<MailTenant[]> {
    await this.database.assertRuntimeRole();
    const all = await this.database.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true, slug: true, displayName: true } });
    const out: MailTenant[] = [];
    for (const t of all) {
      const enabled = await this.tenantDb.runInTenant(t.id, tx => tx.tenantModule.count({ where: { enabled: true, module: { key: 'leads' } } }));
      if (enabled > 0) out.push(t);
    }
    return out;
  }

  /** Утренние письма дня. Повторный вызов ничего не добавляет (уникальный индекс). */
  async enqueueDaily(tenantId: string, day: Date, now: Date): Promise<void> {
    await this.tenantDb.runInTenant(tenantId, async tx => {
      const members = await tx.membership.findMany({
        where: { isActive: true, notifyDaily: true, mailNotifications: { none: { digestDate: day } } }, select: { userId: true },
      });
      if (members.length === 0) return;
      await tx.mailNotification.createMany({
        data: members.map(m => ({ tenantId, userId: m.userId, kind: 'DAILY' as const, digestDate: day, nextAttemptAt: now })), skipDuplicates: true,
      });
    });
  }

  /**
   * Берёт готовые к отправке записи: сдвигает их следующую попытку на LEASE_MS и увеличивает счётчик.
   * FOR UPDATE SKIP LOCKED: второй экземпляр API не получит те же записи. Соединение на время отправки не держится.
   */
  async claim(tenantId: string, now: Date): Promise<MailBatch[]> {
    const pause = new Date(now.getTime() - NEW_LEAD_PAUSE_MS);
    const rows = await this.tenantDb.runInTenant(tenantId, tx => tx.$queryRaw<{ id: string; user_id: string; kind: MailKind; lead_id: string | null; digest_date: Date | null; attempts: number }[]>`
      UPDATE mail_notifications SET attempts = attempts + 1, next_attempt_at = ${new Date(now.getTime() + LEASE_MS)}
      WHERE id IN (
        SELECT n.id FROM mail_notifications n
        WHERE n.status = 'PENDING' AND n.next_attempt_at <= ${now}
          AND (n.kind <> 'NEW_LEAD' OR NOT EXISTS (
            SELECT 1 FROM mail_notifications s
            WHERE s.user_id = n.user_id AND s.kind = 'NEW_LEAD' AND s.status = 'SENT' AND s.finished_at > ${pause}))
        ORDER BY n.created_at, n.id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING id, user_id, kind::text AS kind, lead_id, digest_date, attempts`);
    const batches = new Map<string, MailBatch>();
    for (const r of rows) {
      const key = `${r.kind}:${r.user_id}:${r.digest_date?.toISOString() ?? ''}`;
      const batch = batches.get(key) ?? { ids: [], userId: r.user_id, kind: r.kind, leadIds: [], digestDate: r.digest_date, attempts: 0 };
      batch.ids.push(r.id);
      if (r.lead_id) batch.leadIds.push(r.lead_id);
      batch.attempts = Math.max(batch.attempts, r.attempts);
      batches.set(key, batch);
    }
    return [...batches.values()];
  }

  /**
   * Кому и о чём писать — по состоянию на момент отправки. null — письмо больше не нужно: участник или аккаунт отключён,
   * письма выключены, заявка удалена или назначена другому, утром нечего показать.
   */
  async content(tenantId: string, batch: MailBatch, today: Date, now: Date): Promise<MailContent | null> {
    return this.tenantDb.runInTenant(tenantId, async tx => {
      const m = await tx.membership.findFirst({
        where: { userId: batch.userId, isActive: true, user: { isActive: true } },
        select: { role: true, notifyNewLead: true, notifyAssigned: true, notifyDaily: true, user: { select: { email: true, locale: true } } },
      });
      if (!m || !{ NEW_LEAD: m.notifyNewLead, ASSIGNED: m.notifyAssigned, DAILY: m.notifyDaily }[batch.kind]) return null;
      const find = async (where: Prisma.LeadWhereInput, orderBy: Prisma.LeadOrderByWithRelationInput[]) => [
        await tx.lead.findMany({ where, orderBy, take: MAIL_LEADS, select: { id: true, name: true, nextContactOn: true } }),
        await tx.lead.count({ where }),
      ] as const;
      const base = { to: m.user.email, locale: m.user.locale };

      if (batch.kind !== 'DAILY') {
        const [leads, total] = await find(
          { id: { in: batch.leadIds }, ...(batch.kind === 'ASSIGNED' ? { assignedToId: batch.userId } : {}) }, [{ createdAt: 'asc' }, { id: 'asc' }]);
        return total === 0 ? null : { ...base, leads, total, unanswered: [], unansweredTotal: 0 };
      }
      if (batch.digestDate?.getTime() !== today.getTime()) return null; // вчерашнее утреннее письмо уже неверно
      const admin = m.role === 'TENANT_ADMIN';
      const [leads, total] = await find(
        { nextContactOn: { lte: today }, ...(admin ? {} : leadsInScope(batch.userId)) }, [{ nextContactOn: 'asc' }, { createdAt: 'asc' }]);
      // N7: «Новая», без заметок и даты, старше суток. Сотруднику — только назначенные ему.
      const [unanswered, unansweredTotal] = await find({
        status: 'NEW', nextContactOn: null, notes: { none: {} }, contactEvents: { none: { kind: 'DONE' } }, createdAt: { lt: new Date(now.getTime() - DAY_MS) },
        ...(admin ? {} : { assignedToId: batch.userId }),
      }, [{ createdAt: 'asc' }, { id: 'asc' }]);
      return total + unansweredTotal === 0 ? null : { ...base, leads, total, unanswered, unansweredTotal };
    });
  }

  async finish(tenantId: string, batch: MailBatch, status: 'SENT' | 'SKIPPED', now: Date): Promise<void> {
    await this.tenantDb.runInTenant(tenantId, tx => tx.mailNotification.updateMany({ where: { id: { in: batch.ids } }, data: { status, finishedAt: now } }));
  }

  /** Почтовый сервер не принял письмо: следующая попытка позже, после шестой — FAILED. */
  async retry(tenantId: string, batch: MailBatch, now: Date): Promise<'retry' | 'failed'> {
    const pause = RETRY_MS[batch.attempts - 1];
    await this.tenantDb.runInTenant(tenantId, tx => tx.mailNotification.updateMany({
      where: { id: { in: batch.ids } },
      data: pause === undefined ? { status: 'FAILED', finishedAt: now } : { nextAttemptAt: new Date(now.getTime() + pause) },
    }));
    return pause === undefined ? 'failed' : 'retry';
  }
}

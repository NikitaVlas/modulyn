import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { requireTenant, type TenantRole } from '../tenancy/request-context.js';
import { leadsInScope } from './leads-scope.js';
import { enqueueAssigned } from './notifications-store.service.js';
import { TenantDb, type TenantTx } from './tenant-db.service.js';

export const LEAD_STATUSES = ['NEW', 'IN_PROGRESS', 'CONTACTED', 'CONVERTED', 'CLOSED'] as const;
export type LeadStatusKey = (typeof LEAD_STATUSES)[number];
/** Работа с заявкой закончена: дата следующего контакта снимается и не ставится (Phase 12, N3). */
const DONE: LeadStatusKey[] = ['CONVERTED', 'CLOSED'];

export interface LeadFilters {
  statuses: LeadStatusKey[];
  /** 'me' — назначенные на текущего пользователя; 'none' — без ответственного; иначе userId. */
  assignee: { kind: 'any' } | { kind: 'none' } | { kind: 'user'; userId: string };
  q: string | null;
  sort: 'created_desc' | 'created_asc';
  page: number;
  pageSize: number;
}

export interface PersonRow { userId: string; name: string }
export interface LeadRow {
  id: string; name: string; email: string | null; phone: string | null; source: 'WEB_FORM' | 'MANUAL';
  sourceDetail: string | null; status: LeadStatusKey; assignee: PersonRow | null; createdAt: Date; nextContactOn: Date | null;
}
/** Строка на главной (Phase 13, U8): последняя заметка, а если заметок нет — сообщение из заявки. */
export interface LeadHomeRow extends LeadRow { snippet: string | null }
export interface LeadNoteRow { id: string; body: string; author: PersonRow; createdAt: Date }
export type LeadContactKind = 'SCHEDULED' | 'DONE' | 'CANCELED';
export interface LeadContactRow { id: string; kind: LeadContactKind; plannedOn: Date | null; previousOn: Date | null; actor: PersonRow; createdAt: Date }
export interface LeadDetailRow extends LeadRow {
  message: string | null; updatedAt: Date;
  history: { id: string; previousStatus: LeadStatusKey | null; newStatus: LeadStatusKey; changedBy: PersonRow | null; createdAt: Date }[];
  notes: LeadNoteRow[];
  contacts: LeadContactRow[];
}

export class LeadConflictError extends Error {
  constructor(readonly current: LeadStatusKey) { super('Lead status changed'); this.name = 'LeadConflictError'; }
}

const LIST_SELECT = {
  id: true, name: true, email: true, phone: true, source: true, sourceDetail: true, status: true, createdAt: true, nextContactOn: true,
  assignedToId: true, assignee: { select: { user: { select: { name: true } } } },
} as const;

const HOME_SELECT = {
  ...LIST_SELECT, message: true,
  notes: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { body: true } },
} satisfies Prisma.LeadSelect;

type ListRow = Prisma.LeadGetPayload<{ select: typeof LIST_SELECT }>;
type HomeRow = Prisma.LeadGetPayload<{ select: typeof HOME_SELECT }>;

function toRow(l: ListRow): LeadRow {
  return {
    id: l.id, name: l.name, email: l.email, phone: l.phone, source: l.source, sourceDetail: l.sourceDetail, status: l.status,
    assignee: l.assignedToId && l.assignee ? { userId: l.assignedToId, name: l.assignee.user.name } : null, createdAt: l.createdAt, nextContactOn: l.nextContactOn,
  };
}

const toHomeRow = (l: HomeRow): LeadHomeRow => ({ ...toRow(l), snippet: l.notes[0]?.body ?? l.message });

/**
 * Данные модуля «Заявки» (Phase 6–7). Всё — в транзакции компании текущего запроса (TenantDb.run, RLS):
 * в запросах нет фильтра по tenant_id — чужие строки PostgreSQL не вернёт, а id чужой заявки ведёт себя как несуществующий.
 */
@Injectable()
export class LeadsStore {
  constructor(private readonly tenantDb: TenantDb) {}

  async summary(): Promise<{ total: number; byStatus: Record<LeadStatusKey, number> }> {
    const groups = await this.tenantDb.run(tx => tx.lead.groupBy({ by: ['status'], _count: { _all: true } }));
    const byStatus = Object.fromEntries(LEAD_STATUSES.map(s => [s, 0])) as Record<LeadStatusKey, number>;
    for (const g of groups) byStatus[g.status] = g._count._all;
    return { total: Object.values(byStatus).reduce((a, b) => a + b, 0), byStatus };
  }

  /** Список с фильтрами, сортировкой и страницами (7.2, L2). */
  async list(filters: LeadFilters): Promise<{ items: LeadRow[]; total: number }> {
    const where: Prisma.LeadWhereInput = {};
    if (filters.statuses.length > 0) where.status = { in: [...filters.statuses] };
    if (filters.assignee.kind === 'none') where.assignedToId = null;
    if (filters.assignee.kind === 'user') where.assignedToId = filters.assignee.userId;
    if (filters.q) {
      where.OR = [
        { name: { contains: filters.q, mode: 'insensitive' } },
        { email: { contains: filters.q, mode: 'insensitive' } },
        { phone: { contains: filters.q, mode: 'insensitive' } },
      ];
    }
    const direction = filters.sort === 'created_asc' ? 'asc' : 'desc';
    return this.tenantDb.run(async tx => {
      const [rows, total] = await Promise.all([
        tx.lead.findMany({
          where, select: LIST_SELECT, orderBy: [{ createdAt: direction }, { id: direction }],
          skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
        }),
        tx.lead.count({ where }),
      ]);
      return { items: rows.map(toRow), total };
    });
  }

  /** «На сегодня» (Phase 12, N4): дата контакта сегодня или раньше; просроченные — первыми. */
  async due(today: Date, onlyFor: string | null, take: number): Promise<{ items: LeadHomeRow[]; total: number }> {
    const where: Prisma.LeadWhereInput = { nextContactOn: { lte: today }, ...(onlyFor ? leadsInScope(onlyFor) : {}) };
    return this.tenantDb.run(async tx => ({
      items: (await tx.lead.findMany({ where, select: HOME_SELECT, orderBy: [{ nextContactOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take })).map(toHomeRow),
      total: await tx.lead.count({ where }),
    }));
  }

  /**
   * «Ещё никто не ответил» (Phase 13, U8): как в утреннем письме (N7), но сразу, а не через сутки, и только свободные —
   * их можно взять себе. Дольше всех ждущие — первыми.
   */
  async unanswered(take: number): Promise<{ items: LeadHomeRow[]; total: number }> {
    const where: Prisma.LeadWhereInput = {
      status: 'NEW', assignedToId: null, nextContactOn: null, notes: { none: {} }, contactEvents: { none: { kind: 'DONE' } },
    };
    return this.tenantDb.run(async tx => ({
      items: (await tx.lead.findMany({ where, select: HOME_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take })).map(toHomeRow),
      total: await tx.lead.count({ where }),
    }));
  }

  /** Карточка: статусы, заметки и контакты; одну ленту из них собирает интерфейс (7.2, 12.9). null — нет такой заявки в этой компании. */
  async get(id: string): Promise<LeadDetailRow | null> {
    return this.tenantDb.run(async tx => {
      const lead = await tx.lead.findUnique({
        where: { id },
        select: {
          ...LIST_SELECT, message: true, updatedAt: true,
          notes: {
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true, body: true, createdAt: true, authorId: true, author: { select: { user: { select: { name: true } } } } },
          },
          contactEvents: {
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true, kind: true, plannedOn: true, previousOn: true, createdAt: true, actorId: true, actor: { select: { user: { select: { name: true } } } } },
          },
          statusHistory: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true, previousStatus: true, newStatus: true, createdAt: true, changedById: true, changedBy: { select: { user: { select: { name: true } } } } },
          },
        },
      });
      if (!lead) return null;
      return {
        ...toRow(lead), message: lead.message, updatedAt: lead.updatedAt,
        notes: lead.notes.map(n => ({ id: n.id, body: n.body, createdAt: n.createdAt, author: { userId: n.authorId, name: n.author.user.name } })),
        contacts: lead.contactEvents.map(c => ({
          id: c.id, kind: c.kind, plannedOn: c.plannedOn, previousOn: c.previousOn, createdAt: c.createdAt, actor: { userId: c.actorId, name: c.actor.user.name },
        })),
        history: lead.statusHistory.map(h => ({
          id: h.id, previousStatus: h.previousStatus, newStatus: h.newStatus, createdAt: h.createdAt,
          changedBy: h.changedById && h.changedBy ? { userId: h.changedById, name: h.changedBy.user.name } : null,
        })),
      };
    });
  }

  /** Ручная заявка (L4): заявка и первая запись истории — одной транзакцией. */
  async create(data: { name: string; email: string | null; phone: string | null; message: string | null }, actorUserId: string): Promise<string> {
    const { tenantId } = requireTenant();
    return this.tenantDb.run(async tx => {
      const lead = await tx.lead.create({ data: { tenantId, ...data, source: 'MANUAL', status: 'NEW' }, select: { id: true } });
      await tx.leadStatusHistory.create({ data: { tenantId, leadId: lead.id, previousStatus: null, newStatus: 'NEW', changedById: actorUserId } });
      return lead.id;
    });
  }

  /**
   * Смена статуса (7.3, L1, L3): условный UPDATE «только если статус всё ещё from» и запись истории — одной транзакцией.
   * Статус без записи истории невозможен; из двух одновременных смен проходит одна, вторая получает конфликт.
   */
  async changeStatus(id: string, from: LeadStatusKey, to: LeadStatusKey, actorUserId: string): Promise<'ok' | 'not-found'> {
    return this.tenantDb.run(async tx => {
      const before = await this.lock(tx, id);
      const updated = await tx.lead.updateManyAndReturn({ where: { id, status: from }, data: { status: to, ...(DONE.includes(to) ? { nextContactOn: null } : {}) }, select: { tenantId: true } });
      const row = updated[0];
      if (!row) {
        const current = await tx.lead.findUnique({ where: { id }, select: { status: true } });
        if (!current) return 'not-found';
        throw new LeadConflictError(current.status);
      }
      const createdAt = new Date();
      await tx.leadStatusHistory.create({ data: { tenantId: row.tenantId, leadId: id, previousStatus: from, newStatus: to, changedById: actorUserId, createdAt } });
      if (DONE.includes(to) && before?.nextContactOn) {
        await tx.leadContactEvent.create({ data: { tenantId: row.tenantId, leadId: id, actorId: actorUserId, kind: 'CANCELED', plannedOn: before.nextContactOn, createdAt } });
      }
      return 'ok';
    });
  }

  /**
   * Назначение ответственного (7.4, L5). Составной FK пускает только участника этой компании; здесь же — только активного.
   * Снятие — запись null (не disconnect: иначе Prisma обнулит и tenant_id).
   */
  async assign(id: string, userId: string | null, actorUserId: string): Promise<'ok' | 'not-found' | 'bad-assignee'> {
    return this.tenantDb.run(async tx => {
      if (userId && (await tx.membership.count({ where: { userId, isActive: true } })) === 0) return 'bad-assignee';
      const before = await tx.lead.findUnique({ where: { id }, select: { assignedToId: true } });
      const updated = await tx.lead.updateManyAndReturn({ where: { id }, data: { assignedToId: userId }, select: { tenantId: true } });
      const row = updated[0];
      if (!row) return 'not-found';
      await tx.tenantAuditLog.create({
        data: { tenantId: row.tenantId, actorUserId, action: userId ? 'lead.assigned' : 'lead.unassigned', entityType: 'lead', entityId: id, ...(userId ? { metadata: { assigneeUserId: userId } } : {}) },
      });
      // Phase 12 (N6): письмо новому ответственному; себе самому и при повторном назначении того же человека — нет.
      if (userId && userId !== actorUserId && userId !== before?.assignedToId) await enqueueAssigned(tx, row.tenantId, id, userId);
      return 'ok';
    });
  }

  /**
   * «Взять себе» (Phase 13, U7): условный UPDATE «только если ответственного нет». Из двух одновременных попыток проходит одна:
   * вторая ждёт строку, перечитывает условие и получает имя того, кто успел. Повтор тем же человеком — не ошибка.
   */
  async take(id: string, userId: string): Promise<'ok' | 'not-found' | { takenBy: string }> {
    return this.tenantDb.run(async tx => {
      const updated = await tx.lead.updateManyAndReturn({ where: { id, assignedToId: null }, data: { assignedToId: userId }, select: { tenantId: true } });
      const row = updated[0];
      if (!row) {
        const current = await tx.lead.findUnique({ where: { id }, select: { assignedToId: true, assignee: { select: { user: { select: { name: true } } } } } });
        if (!current) return 'not-found';
        return current.assignedToId === userId ? 'ok' : { takenBy: current.assignee?.user.name ?? '' };
      }
      await tx.tenantAuditLog.create({
        data: { tenantId: row.tenantId, actorUserId: userId, action: 'lead.assigned', entityType: 'lead', entityId: id, metadata: { assigneeUserId: userId } },
      });
      return 'ok';
    });
  }

  /**
   * Запись о работе с заявкой: заметка, «связались» и дата следующего контакта — всё или ничего (Phase 12, N1, N3, 12.9).
   * nextContactOn: undefined — не менять, null — снять. contacted закрывает прежнюю дату, поэтому без новой даты она снимается.
   * Общее время у записей одного действия: по нему и автору интерфейс показывает их одной строкой истории.
   */
  async record(id: string, entry: { body?: string; contacted?: boolean; nextContactOn?: Date | null | undefined }, actorUserId: string): Promise<'ok' | 'not-found' | 'done'> {
    const { tenantId } = requireTenant();
    return this.tenantDb.run(async tx => {
      const lead = await this.lock(tx, id);
      if (!lead) return 'not-found';
      if (entry.nextContactOn && DONE.includes(lead.status)) return 'done';
      const base = { tenantId, leadId: id, createdAt: new Date() };
      const old = lead.nextContactOn;
      const next = entry.nextContactOn === undefined ? (entry.contacted ? null : old) : entry.nextContactOn;
      const changed = next?.getTime() !== old?.getTime();
      if (entry.body !== undefined) await tx.leadNote.create({ data: { ...base, authorId: actorUserId, body: entry.body } });
      if (entry.contacted) await tx.leadContactEvent.create({ data: { ...base, actorId: actorUserId, kind: 'DONE', plannedOn: old } });
      if (next && (changed || entry.contacted)) {
        await tx.leadContactEvent.create({ data: { ...base, actorId: actorUserId, kind: 'SCHEDULED', plannedOn: next, previousOn: entry.contacted ? null : old } });
      } else if (!next && old && !entry.contacted) {
        await tx.leadContactEvent.create({ data: { ...base, actorId: actorUserId, kind: 'CANCELED', plannedOn: old } });
      }
      if (changed) await tx.lead.update({ where: { id }, data: { nextContactOn: next } });
      return 'ok';
    });
  }

  /** Блокировка строки до конца транзакции: из двух одновременных изменений даты каждое видит результат предыдущего. */
  private async lock(tx: TenantTx, id: string): Promise<{ status: LeadStatusKey; nextContactOn: Date | null } | null> {
    await tx.$queryRaw`SELECT 1 FROM leads WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.lead.findUnique({ where: { id }, select: { status: true, nextContactOn: true } });
  }

  /** Удаление заметки (N2): автор — свою, администратор — любую. В аудите — без текста. */
  async removeNote(leadId: string, noteId: string, actor: { userId: string; role: TenantRole }): Promise<'ok' | 'not-found' | 'forbidden'> {
    return this.tenantDb.run(async tx => {
      const note = await tx.leadNote.findFirst({ where: { id: noteId, leadId }, select: { tenantId: true, authorId: true } });
      if (!note) return 'not-found';
      if (note.authorId !== actor.userId && actor.role !== 'TENANT_ADMIN') return 'forbidden';
      const { count } = await tx.leadNote.deleteMany({ where: { id: noteId } });
      if (count === 0) return 'not-found';
      await tx.tenantAuditLog.create({
        data: { tenantId: note.tenantId, actorUserId: actor.userId, action: 'lead.note_deleted', entityType: 'lead', entityId: leadId, metadata: { authorUserId: note.authorId } },
      });
      return 'ok';
    });
  }

  /**
   * Удаление заявки по запросу человека (Phase 9, F6). Одной транзакцией: ссылка в журнале приёма обнуляется,
   * заявка удаляется, история, заметки и письма в очереди — вместе с ней (каскад). В аудите — только id и источник, без имени и контактов: удалённые данные
   * не должны сохраниться в другом месте. Чужая и несуществующая заявка — not-found (RLS).
   */
  async remove(id: string, actorUserId: string): Promise<'ok' | 'not-found'> {
    return this.tenantDb.run(async tx => {
      const lead = await tx.lead.findUnique({ where: { id }, select: { tenantId: true, source: true } });
      if (!lead) return 'not-found';
      await tx.formSubmission.updateMany({ where: { leadId: id }, data: { leadId: null } });
      await tx.lead.delete({ where: { id } }); // история — каскадом внешнего ключа (прямого DELETE истории у роли нет)
      await tx.tenantAuditLog.create({
        data: { tenantId: lead.tenantId, actorUserId, action: 'lead.deleted', entityType: 'lead', entityId: id, metadata: { source: lead.source } },
      });
      return 'ok';
    });
  }

  /** Активные участники компании — для фильтра «ответственный» и выбора при назначении. */
  async assignees(): Promise<{ userId: string; name: string; role: TenantRole }[]> {
    const rows = await this.tenantDb.run(tx => tx.membership.findMany({
      where: { isActive: true }, select: { userId: true, role: true, user: { select: { name: true } } }, orderBy: { user: { name: 'asc' } },
    }));
    return rows.map(r => ({ userId: r.userId, name: r.user.name, role: r.role }));
  }
}

import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { addDays, companyNow, dayString, parseDay } from '../company-time.js';
import { parseEnvironment } from '../config/environment.js';
import { t } from '../i18n.js';
import type {
  LeadAssignee, LeadDetail, LeadHomeItem, LeadListItem, LeadListResponse, LeadsSummaryResponse, LeadsTodayResponse,
} from '@modulyn/contracts';
import { Contexts, CurrentTenantUser, RequireModule, Roles } from '../auth/decorators.js';
import { LEAD_STATUSES, LeadConflictError, LeadsStore, type LeadFilters, type LeadHomeRow, type LeadRow, type LeadStatusKey } from '../database/leads-store.service.js';
import type { TenantPrincipal } from '../tenancy/request-context.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZES = [25, 50, 100];
const NOTE_MAX = 2000;
const TODAY_LIMIT = 100;
const UNANSWERED_LIMIT = 10;
const SNIPPET_MAX = 160;
const PHONE = /^[0-9+()\-\s./]{3,50}$/;

function isStatus(value: unknown): value is LeadStatusKey {
  return typeof value === 'string' && (LEAD_STATUSES as readonly string[]).includes(value);
}

function item(row: LeadRow): LeadListItem {
  return { ...row, createdAt: row.createdAt.toISOString(), nextContactOn: row.nextContactOn ? dayString(row.nextContactOn) : null };
}

/** Для главной достаточно начала текста; полный — в карточке. */
function homeItem({ snippet, ...row }: LeadHomeRow): LeadHomeItem {
  const chars = [...(snippet ?? '').replace(/\s+/g, ' ').trim()];
  return { ...item(row), snippet: chars.length === 0 ? null : chars.length > SNIPPET_MAX ? chars.slice(0, SNIPPET_MAX).join('').trimEnd() + '…' : chars.join('') };
}

/** Один параметр адреса. Повторённый параметр (?status=A&status=B) — 400: несколько статусов передаются через запятую. */
function one(value: unknown): string | undefined {
  if (Array.isArray(value) || (value !== undefined && typeof value !== 'string')) throw new BadRequestException(t('err.paramRepeated'));
  return value;
}

/** Разбор параметров списка из адреса (L2). Неверные значения — понятная 400, а не тихое игнорирование. */
export function parseFilters(query: Record<string, unknown>, me: string): LeadFilters {
  const statusParam = one(query.status);
  const statuses = statusParam ? statusParam.split(',').filter(Boolean) : [];
  if (!statuses.every(isStatus)) throw new BadRequestException(t('err.filterStatus'));
  const assigneeParam = one(query.assignee);
  let assignee: LeadFilters['assignee'] = { kind: 'any' };
  if (assigneeParam === 'me') assignee = { kind: 'user', userId: me };
  else if (assigneeParam === 'none') assignee = { kind: 'none' };
  else if (assigneeParam) {
    if (!UUID.test(assigneeParam)) throw new BadRequestException(t('err.filterAssignee'));
    assignee = { kind: 'user', userId: assigneeParam };
  }
  const q = one(query.q)?.trim() ?? '';
  if (q.length > 100) throw new BadRequestException(t('err.searchTooLong'));
  const sort = one(query.sort) ?? 'created_desc';
  if (sort !== 'created_desc' && sort !== 'created_asc') throw new BadRequestException(t('err.sortInvalid'));
  const page = Number(one(query.page) ?? '1');
  if (!Number.isInteger(page) || page < 1 || page > 100_000) throw new BadRequestException(t('err.pageInvalid'));
  const pageSize = Number(one(query.pageSize) ?? '25');
  if (!PAGE_SIZES.includes(pageSize)) throw new BadRequestException(t('err.pageSize'));
  return { statuses: statuses as LeadStatusKey[], assignee, q: q || null, sort, page, pageSize };
}

function object(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequestException(t('err.badRequest'));
  return body as Record<string, unknown>;
}

function optionalText(body: Record<string, unknown>, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new BadRequestException(t('err.fieldInvalid', { field: key }));
  const trimmed = value.trim();
  if (trimmed.length > max) throw new BadRequestException(t('err.fieldTooLong', { field: key, max }));
  return trimmed || null;
}

/**
 * Модуль «Заявки» (Phase 6–7). @RequireModule на классе: при отключённом модуле закрыт любой маршрут.
 * Права (A2): обе роли видят все заявки компании, создают и меняют статусы; назначает только администратор,
 * но свободную заявку каждый может взять себе (Phase 13, U7).
 * Заявка другой компании и несуществующая — одинаковый 404 (RLS: чужой строки для запроса просто нет).
 */
@Contexts('tenant')
@RequireModule('leads')
@Controller('leads')
export class LeadsController {
  private readonly timeZone = parseEnvironment(process.env).companyTimeZone;

  constructor(private readonly leads: LeadsStore) {}

  private today(): string {
    return companyNow(this.timeZone, new Date()).today;
  }

  /** Дата следующего контакта (N3): от сегодня (по времени компании) до года вперёд; null — снять. */
  private nextContact(value: unknown): Date | null {
    if (value === null) return null;
    const date = parseDay(value);
    const today = this.today();
    if (!date || dayString(date) < today || dayString(date) > addDays(today, 366)) throw new BadRequestException(t('err.nextContactInvalid'));
    return date;
  }

  private optionalContact(value: unknown): Date | null | undefined {
    return value === undefined ? undefined : this.nextContact(value);
  }

  private noteText(value: unknown): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.includes('\0')) throw new BadRequestException(t('err.noteRequired'));
    // Длина в символах, как в БД (char_length), а не в единицах UTF-16: эмодзи считается за один.
    if ([...text].length > NOTE_MAX) throw new BadRequestException(t('err.noteTooLong', { max: NOTE_MAX }));
    return text;
  }

  private done(result: 'ok' | 'not-found' | 'done'): void {
    if (result === 'not-found') throw new NotFoundException();
    if (result === 'done') throw new BadRequestException(t('err.nextContactDone'));
  }

  @Get('summary')
  summary(): Promise<LeadsSummaryResponse> {
    return this.leads.summary();
  }

  /** «На сегодня» (Phase 12, N4). mine — свои и без ответственного; по умолчанию администратор видит все. */
  @Get('today')
  async dueToday(@Query() query: Record<string, unknown>, @CurrentTenantUser() me: TenantPrincipal): Promise<LeadsTodayResponse> {
    const scope = one(query.scope) ?? (me.role === 'TENANT_ADMIN' ? 'all' : 'mine');
    if (scope !== 'mine' && scope !== 'all') throw new BadRequestException(t('err.badRequest'));
    const today = this.today();
    const due = await this.leads.due(parseDay(today)!, scope === 'mine' ? me.userId : null, TODAY_LIMIT);
    const unanswered = await this.leads.unanswered(UNANSWERED_LIMIT);
    return { today, scope, items: due.items.map(homeItem), total: due.total, unanswered: { items: unanswered.items.map(homeItem), total: unanswered.total } };
  }

  @Get('assignees')
  assignees(): Promise<LeadAssignee[]> {
    return this.leads.assignees();
  }

  @Get()
  async list(@Query() query: Record<string, unknown>, @CurrentTenantUser() me: TenantPrincipal): Promise<LeadListResponse> {
    const filters = parseFilters(query, me.userId);
    const { items, total } = await this.leads.list(filters);
    return { items: items.map(item), total, page: filters.page, pageSize: filters.pageSize, today: this.today() };
  }

  @Get(':id')
  async get(@Param('id') id: string, @CurrentTenantUser() me: TenantPrincipal): Promise<LeadDetail> {
    if (!UUID.test(id)) throw new NotFoundException();
    const lead = await this.leads.get(id);
    if (!lead) throw new NotFoundException();
    return {
      ...item(lead), message: lead.message, updatedAt: lead.updatedAt.toISOString(), today: this.today(),
      notes: lead.notes.map(n => ({ ...n, createdAt: n.createdAt.toISOString(), canDelete: n.author.userId === me.userId || me.role === 'TENANT_ADMIN' })),
      contacts: lead.contacts.map(c => ({
        ...c, createdAt: c.createdAt.toISOString(), plannedOn: c.plannedOn ? dayString(c.plannedOn) : null, previousOn: c.previousOn ? dayString(c.previousOn) : null,
      })),
      history: lead.history.map(h => ({ ...h, createdAt: h.createdAt.toISOString() })),
    };
  }

  /** Ручная заявка (L4): имя и хотя бы один контакт. */
  @Post() @HttpCode(201)
  async create(@Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<{ id: string }> {
    const body = object(raw);
    const name = optionalText(body, 'name', 200);
    if (!name) throw new BadRequestException(t('err.nameRequired'));
    const email = optionalText(body, 'email', 320)?.toLowerCase() ?? null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException(t('err.leadEmailInvalid'));
    const phone = optionalText(body, 'phone', 50);
    if (phone && !PHONE.test(phone)) throw new BadRequestException(t('err.phoneInvalid'));
    if (!email && !phone) throw new BadRequestException(t('err.contactRequired'));
    const message = optionalText(body, 'message', 5000);
    return { id: await this.leads.create({ name, email, phone, message }, me.userId) };
  }

  /** Смена статуса (L1, L3): from — статус, который видел пользователь; если заявку уже изменили — 409. */
  @Post(':id/status') @HttpCode(204)
  async changeStatus(@Param('id') id: string, @Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    const body = object(raw);
    if (!isStatus(body.from) || !isStatus(body.to)) throw new BadRequestException(t('err.statusInvalid'));
    if (body.from === body.to) throw new BadRequestException(t('err.alreadyInStatus'));
    try {
      if ((await this.leads.changeStatus(id, body.from, body.to, me.userId)) === 'not-found') throw new NotFoundException();
    } catch (error) {
      if (error instanceof LeadConflictError) {
        throw new ConflictException({ statusCode: 409, message: t('err.leadChanged'), code: 'LEAD_CHANGED', current: error.current });
      }
      throw error;
    }
  }

  /** Заметка; вместе с ней можно поставить или снять дату следующего контакта (Phase 12, N1, N3). */
  @Post(':id/notes') @HttpCode(204)
  async addNote(@Param('id') id: string, @Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    const body = object(raw);
    this.done(await this.leads.record(id, { body: this.noteText(body.body), nextContactOn: this.optionalContact(body.nextContactOn) }, me.userId));
  }

  /** «Связались» (12.9): разговор остаётся в истории, назначенная дата закрывается; заметка и новая дата — по желанию. */
  @Post(':id/contacted') @HttpCode(204)
  async contacted(@Param('id') id: string, @Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    const body = object(raw);
    this.done(await this.leads.record(id, {
      contacted: true, nextContactOn: this.optionalContact(body.nextContactOn), ...(body.body === undefined ? {} : { body: this.noteText(body.body) }),
    }, me.userId));
  }

  @Delete(':id/notes/:noteId') @HttpCode(204)
  async removeNote(@Param('id') id: string, @Param('noteId') noteId: string, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id) || !UUID.test(noteId)) throw new NotFoundException();
    const result = await this.leads.removeNote(id, noteId, me);
    if (result === 'not-found') throw new NotFoundException();
    if (result === 'forbidden') throw new ForbiddenException();
  }

  @Put(':id/next-contact') @HttpCode(204)
  async setNextContact(@Param('id') id: string, @Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    this.done(await this.leads.record(id, { nextContactOn: this.nextContact(object(raw).date) }, me.userId));
  }

  /** «Взять себе» (Phase 13, U7): только заявку без ответственного; отобрать чужую или снять себя так нельзя. */
  @Post(':id/take') @HttpCode(204)
  async take(@Param('id') id: string, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    const result = await this.leads.take(id, me.userId);
    if (result === 'not-found') throw new NotFoundException();
    if (result !== 'ok') throw new ConflictException({ statusCode: 409, message: t('err.leadTaken', { name: result.takenBy }), code: 'LEAD_TAKEN' });
  }

  /** Назначение ответственного (L5) — только администратор компании. null — снять назначение. */
  @Roles('TENANT_ADMIN')
  @Put(':id/assignee') @HttpCode(204)
  async assign(@Param('id') id: string, @Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    const userId = object(raw).userId;
    if (userId !== null && (typeof userId !== 'string' || !UUID.test(userId))) throw new BadRequestException(t('err.assigneeInvalid'));
    const result = await this.leads.assign(id, userId, me.userId);
    if (result === 'not-found') throw new NotFoundException();
    if (result === 'bad-assignee') throw new BadRequestException(t('err.assigneeInactive'));
  }

  /** Удаление заявки (Phase 9, F6) — только администратор компании; необратимо. */
  @Roles('TENANT_ADMIN')
  @Delete(':id') @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException();
    if ((await this.leads.remove(id, me.userId)) === 'not-found') throw new NotFoundException();
  }
}

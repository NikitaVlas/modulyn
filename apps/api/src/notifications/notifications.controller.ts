import { BadRequestException, Body, Controller, Get, HttpCode, Put } from '@nestjs/common';
import type { NotificationSettings } from '@modulyn/contracts';
import { Contexts, CurrentTenantUser } from '../auth/decorators.js';
import { NotificationsStore } from '../database/notifications-store.service.js';
import { t } from '../i18n.js';
import type { TenantPrincipal } from '../tenancy/request-context.js';

const KEYS = ['newLead', 'assigned', 'daily'] as const;

/** Свои переключатели писем в этой компании (Phase 12). Чужие недоступны: идентификатор человека берётся из сессии. */
@Contexts('tenant')
@Controller('notifications/settings')
export class NotificationsController {
  constructor(private readonly store: NotificationsStore) {}

  @Get()
  get(@CurrentTenantUser() me: TenantPrincipal): Promise<NotificationSettings> {
    return this.store.settings(me.userId);
  }

  @Put() @HttpCode(204)
  async update(@Body() raw: unknown, @CurrentTenantUser() me: TenantPrincipal): Promise<void> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new BadRequestException(t('err.badRequest'));
    const body = raw as Record<string, unknown>;
    if (!KEYS.every(k => typeof body[k] === 'boolean')) throw new BadRequestException(t('err.badRequest'));
    await this.store.updateSettings(me.userId, { newLead: body.newLead === true, assigned: body.assigned === true, daily: body.daily === true });
  }
}

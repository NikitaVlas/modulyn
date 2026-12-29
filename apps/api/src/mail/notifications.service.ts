import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { companyNow, parseDay } from '../company-time.js';
import { originFor, parseEnvironment } from '../config/environment.js';
import { NotificationsStore, type MailBatch, type MailTenant } from '../database/notifications-store.service.js';
import { MailService } from './mail.service.js';
import { leadsMail } from './templates.js';

const TICK_MS = 60_000;
const FIRST_RUN_MS = 15_000;
/** Утреннее письмо (N7): с 8:00; если сервер не работал до 12:00, в этот день оно не создаётся. */
const DAILY_FROM_HOUR = 8;
const DAILY_UNTIL_HOUR = 12;

/**
 * Письма сотрудникам (Phase 12, 12.5): раз в минуту разбирает очередь mail_notifications.
 * Запрос, создавший запись (приём заявки, назначение), от почты не зависит. Сбой одной компании не мешает другим.
 * В лог — только вид письма: без адресов, имён и текста. В тестах таймер не запускается, вызывается tick().
 */
@Injectable()
export class NotificationsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Notifications');
  private readonly env = parseEnvironment(process.env);
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(private readonly store: NotificationsStore, private readonly mail: MailService) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    const schedule = (delay: number) => {
      if (this.stopped) return;
      this.timer = setTimeout(() => {
        void this.tick().catch(() => this.logger.warn('Notifications skipped: database not reachable')).finally(() => schedule(TICK_MS));
      }, delay);
      this.timer.unref();
    };
    schedule(FIRST_RUN_MS);
  }

  onApplicationShutdown(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    const { today, hour } = companyNow(this.env.companyTimeZone, now);
    const day = parseDay(today)!;
    for (const tenant of await this.store.tenants()) {
      try {
        if (hour >= DAILY_FROM_HOUR && hour < DAILY_UNTIL_HOUR) await this.store.enqueueDaily(tenant.id, day, now);
        for (const batch of await this.store.claim(tenant.id, now)) await this.deliver(tenant, batch, day, now);
      } catch (error) {
        this.logger.error(`Notifications failed for one company: ${(error as { code?: string }).code ?? (error as Error).name}`);
      }
    }
  }

  private async deliver(tenant: MailTenant, batch: MailBatch, today: Date, now: Date): Promise<void> {
    const content = await this.store.content(tenant.id, batch, today, now);
    if (!content) { await this.store.finish(tenant.id, batch, 'SKIPPED', now); return; }
    const sent = await this.mail.send(leadsMail({
      ...content, kind: batch.kind, companyName: tenant.displayName, today, origin: originFor(this.env, tenant.slug), brand: this.env.brand,
    }));
    if (sent) await this.store.finish(tenant.id, batch, 'SENT', now);
    else if (await this.store.retry(tenant.id, batch, now) === 'failed') this.logger.error(`Notification given up after repeated failures: ${batch.kind}`);
  }
}

import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { GoogleService } from './auth/google.service.js';
import { OriginMiddleware } from './auth/origin.middleware.js';
import { PasswordService } from './auth/password.service.js';
import { SessionsService } from './auth/sessions.service.js';
import { ThrottleService } from './auth/throttle.service.js';
import { TokensService } from './auth/tokens.service.js';
import { AuthStore } from './database/auth-store.service.js';
import { DatabaseService } from './database/database.service.js';
import { MaintenanceService } from './database/maintenance.service.js';
import { TenantDb } from './database/tenant-db.service.js';
import { TenantDirectory } from './database/tenant-directory.service.js';
import { PlatformStore } from './database/platform-store.service.js';
import { MembersStore } from './database/members-store.service.js';
import { ModulesStore } from './database/modules-store.service.js';
import { LeadsStore } from './database/leads-store.service.js';
import { LeadsController } from './leads/leads.controller.js';
import { FormsStore } from './database/forms-store.service.js';
import { FormEndpointsController } from './forms/form-endpoints.controller.js';
import { IntakeController } from './forms/intake.controller.js';
import { CapabilitiesController } from './modules/capabilities.controller.js';
import { ModulesCatalogCheck } from './modules/modules-catalog.check.js';
import { HealthController } from './health/health.controller.js';
import { InvitationsController } from './auth/invitations.controller.js';
import { MailService } from './mail/mail.service.js';
import { NotificationsService } from './mail/notifications.service.js';
import { NotificationsStore } from './database/notifications-store.service.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { InvitationsService } from './members/invitations.service.js';
import { MembersController } from './members/members.controller.js';
import { PlatformTenantsController } from './platform/tenants.controller.js';
import { TenancyMiddleware } from './tenancy/tenancy.middleware.js';
import { TenantController } from './tenancy/tenant.controller.js';

@Module({
  controllers: [HealthController, TenantController, CapabilitiesController, AuthController, InvitationsController, MembersController, PlatformTenantsController, LeadsController, FormEndpointsController, IntakeController, NotificationsController],
  providers: [
    DatabaseService, TenantDb, TenantDirectory, TenancyMiddleware, PlatformStore, MembersStore, MailService, InvitationsService,
    ModulesStore, LeadsStore, ModulesCatalogCheck, FormsStore, MaintenanceService, NotificationsStore, NotificationsService,
    AuthStore, PasswordService, TokensService, SessionsService, ThrottleService, GoogleService, OriginMiddleware,
    // Все маршруты по умолчанию требуют входа; открытые помечены @Public() (подшаг 3.5).
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}

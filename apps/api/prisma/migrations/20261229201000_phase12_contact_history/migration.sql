-- Phase 12 (12.9) — история контактов: назначенная, перенесённая и снятая дата, состоявшийся разговор.
-- Раньше снятая дата исчезала без следа. Только добавления: версия 0.11.0 продолжает работать с этой базой.

CREATE TYPE "lead_contact_kind" AS ENUM ('SCHEDULED', 'DONE', 'CANCELED');

CREATE TABLE "lead_contact_events" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "lead_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "kind" "lead_contact_kind" NOT NULL,
  "planned_on" DATE,
  "previous_on" DATE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_contact_events_pkey" PRIMARY KEY ("id"),
  -- Дата обязательна для «назначен» и «снята»; «связались» бывает и без назначенной даты. Прежняя дата — только у переноса.
  CONSTRAINT "lead_contact_events_dates" CHECK (("kind" = 'DONE' OR "planned_on" IS NOT NULL) AND ("kind" = 'SCHEDULED' OR "previous_on" IS NULL))
);
CREATE INDEX "lead_contact_events_tenant_id_lead_id_created_at_idx" ON "lead_contact_events"("tenant_id", "lead_id", "created_at");
ALTER TABLE "lead_contact_events" ADD CONSTRAINT "lead_contact_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "lead_contact_events" ADD CONSTRAINT "lead_contact_events_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lead_contact_events" ADD CONSTRAINT "lead_contact_events_tenant_id_actor_id_fkey" FOREIGN KEY ("tenant_id", "actor_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "lead_contact_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lead_contact_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "lead_contact_events"
  USING      ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- История не переписывается и не удаляется отдельно: только вместе с заявкой (каскад).
GRANT SELECT, INSERT ON "lead_contact_events" TO modulyn_app;

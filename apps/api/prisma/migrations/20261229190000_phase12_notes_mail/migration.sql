-- Phase 12 (12.2) — заметки к заявке, дата следующего контакта, личные переключатели писем, очередь писем.
-- Только добавления: версия 0.11.0 продолжает работать с этой базой (откат — docs/operations.md, 7.2).

CREATE TYPE "mail_kind" AS ENUM ('NEW_LEAD', 'ASSIGNED', 'DAILY');
CREATE TYPE "mail_status" AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'FAILED');

-- ───────────── Дата следующего контакта (N3) и переключатели писем (N5–N8) ─────────────
ALTER TABLE "leads" ADD COLUMN "next_contact_on" DATE;
CREATE INDEX "leads_tenant_id_next_contact_on_idx" ON "leads"("tenant_id", "next_contact_on");

ALTER TABLE "memberships"
  ADD COLUMN "notify_new_lead" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "notify_assigned" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "notify_daily" BOOLEAN NOT NULL DEFAULT true;

-- ───────────── Заметки (N1, N2) ─────────────
CREATE TABLE "lead_notes" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "lead_id" UUID NOT NULL,
  "author_id" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_notes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "lead_notes_body_length" CHECK (char_length("body") BETWEEN 1 AND 2000)
);
CREATE INDEX "lead_notes_tenant_id_lead_id_created_at_idx" ON "lead_notes"("tenant_id", "lead_id", "created_at");
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_tenant_id_author_id_fkey" FOREIGN KEY ("tenant_id", "author_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────── Очередь писем: только идентификаторы, без имён и текста ─────────────
CREATE TABLE "mail_notifications" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "kind" "mail_kind" NOT NULL,
  "lead_id" UUID,
  "digest_date" DATE,
  "status" "mail_status" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mail_notifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mail_notifications_subject" CHECK (("kind" = 'DAILY') = ("digest_date" IS NOT NULL) AND ("kind" = 'DAILY') = ("lead_id" IS NULL)),
  CONSTRAINT "mail_notifications_finished" CHECK (("status" = 'PENDING') = ("finished_at" IS NULL))
);
-- Утреннее письмо одному человеку за день создаётся один раз, сколько бы экземпляров API ни работало.
CREATE UNIQUE INDEX "mail_notifications_tenant_id_user_id_digest_date_key" ON "mail_notifications"("tenant_id", "user_id", "digest_date");
CREATE INDEX "mail_notifications_tenant_id_status_next_attempt_at_idx" ON "mail_notifications"("tenant_id", "status", "next_attempt_at");
ALTER TABLE "mail_notifications" ADD CONSTRAINT "mail_notifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "mail_notifications" ADD CONSTRAINT "mail_notifications_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "mail_notifications" ADD CONSTRAINT "mail_notifications_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ───────────── RLS и права ─────────────
ALTER TABLE "lead_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lead_notes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "lead_notes"
  USING      ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE "mail_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mail_notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "mail_notifications"
  USING      ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Заметку можно добавить и удалить, но не переписать (N2). Очередь писем чистит только modulyn_cleanup().
GRANT SELECT, INSERT, DELETE ON "lead_notes" TO modulyn_app;
GRANT SELECT, INSERT, UPDATE ON "mail_notifications" TO modulyn_app;

-- ───────────── Очистка: прежняя функция (Phase 9) плюс очередь писем — 30 дней после завершения ─────────────
-- Права на вызов сохраняются (CREATE OR REPLACE). Заметки не чистятся: они живут, пока существует заявка.
CREATE OR REPLACE FUNCTION "modulyn_cleanup"() RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  day_ago        timestamptz := now() - interval '1 day';
  month_ago      timestamptz := now() - interval '30 days';
  journal_cutoff timestamptz := now() - interval '90 days';
  audit_cutoff   timestamptz := now() - interval '365 days';
  previous_tenant text := current_setting('app.tenant_id', true);
  keep_user_sessions uuid[] := '{}';
  t record;
  n bigint;
  c_tenant_sessions bigint := 0;
  c_invitations bigint := 0;
  c_submissions bigint := 0;
  c_tenant_audit bigint := 0;
  c_mail bigint := 0;
  result jsonb := '{}'::jsonb;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('modulyn_cleanup')) THEN
    RETURN jsonb_build_object('skipped', true);
  END IF;

  DELETE FROM "login_handoffs" WHERE "expires_at" < day_ago;
  GET DIAGNOSTICS n = ROW_COUNT; result := result || jsonb_build_object('login_handoffs', n);
  DELETE FROM "password_resets" WHERE "expires_at" < day_ago OR "used_at" < day_ago;
  GET DIAGNOSTICS n = ROW_COUNT; result := result || jsonb_build_object('password_resets', n);
  DELETE FROM "auth_throttle" WHERE "window_start" < day_ago;
  GET DIAGNOSTICS n = ROW_COUNT; result := result || jsonb_build_object('auth_throttle', n);

  FOR t IN SELECT "id" FROM "tenants" LOOP
    PERFORM set_config('app.tenant_id', t."id"::text, true);
    DELETE FROM "tenant_sessions" WHERE "tenant_id" = t."id"
      AND ("revoked_at" < month_ago OR LEAST("expires_at", "absolute_expires_at") < month_ago);
    GET DIAGNOSTICS n = ROW_COUNT; c_tenant_sessions := c_tenant_sessions + n;
    -- Оставшиеся сессии компании держат свои сессии входа (внешний ключ).
    keep_user_sessions := keep_user_sessions || ARRAY(SELECT "user_session_id" FROM "tenant_sessions" WHERE "tenant_id" = t."id");
    DELETE FROM "invitations" WHERE "tenant_id" = t."id" AND COALESCE("accepted_at", "revoked_at", "expires_at") < month_ago;
    GET DIAGNOSTICS n = ROW_COUNT; c_invitations := c_invitations + n;
    DELETE FROM "form_submissions" WHERE "tenant_id" = t."id" AND "created_at" < journal_cutoff;
    GET DIAGNOSTICS n = ROW_COUNT; c_submissions := c_submissions + n;
    DELETE FROM "tenant_audit_logs" WHERE "tenant_id" = t."id" AND "created_at" < audit_cutoff;
    GET DIAGNOSTICS n = ROW_COUNT; c_tenant_audit := c_tenant_audit + n;
    DELETE FROM "mail_notifications" WHERE "tenant_id" = t."id" AND COALESCE("finished_at", "created_at") < month_ago;
    GET DIAGNOSTICS n = ROW_COUNT; c_mail := c_mail + n;
  END LOOP;
  PERFORM set_config('app.tenant_id', COALESCE(previous_tenant, ''), true);
  result := result || jsonb_build_object('tenant_sessions', c_tenant_sessions, 'invitations', c_invitations,
                                         'form_submissions', c_submissions, 'tenant_audit_logs', c_tenant_audit,
                                         'mail_notifications', c_mail);

  DELETE FROM "user_sessions" us
  WHERE ("revoked_at" < month_ago OR LEAST("expires_at", "absolute_expires_at") < month_ago)
    AND us."id" <> ALL (keep_user_sessions)
    AND NOT EXISTS (SELECT 1 FROM "login_handoffs" h WHERE h."user_session_id" = us."id");
  GET DIAGNOSTICS n = ROW_COUNT; result := result || jsonb_build_object('user_sessions', n);
  DELETE FROM "platform_sessions" WHERE "revoked_at" < month_ago OR LEAST("expires_at", "absolute_expires_at") < month_ago;
  GET DIAGNOSTICS n = ROW_COUNT; result := result || jsonb_build_object('platform_sessions', n);
  DELETE FROM "platform_audit_logs" WHERE "created_at" < audit_cutoff;
  GET DIAGNOSTICS n = ROW_COUNT; result := result || jsonb_build_object('platform_audit_logs', n);

  RETURN result;
END;
$$;

-- 025_service_role_grants.sql — self-contained least-privilege grants for the
-- SECURITY INVOKER RPCs in 013, 015, 018, 020, 021, 022 and 024, plus the
-- service_role table paths that call them. Fresh databases built from the
-- migrations alone no longer rely on Supabase's implicit default privileges.
-- Columns are granted explicitly so secrets (users.password_hash, accounts
-- tokens) and unused payment PII stay out of service_role's reach.
BEGIN;
SET LOCAL lock_timeout = '3s';

GRANT USAGE ON SCHEMA public TO service_role;

-- 013 reset_password_and_revoke_sessions: tokens, credential account, users, sessions, revocations.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.verification_tokens TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.accounts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ba_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_session_revocations TO service_role;

-- users: only the columns listed in USER_SAFE_SELECT_COLUMNS plus what 022/024
-- and Better Auth write. password_hash is never read by service_role code.
GRANT SELECT (id, name, email, image, email_verified, is_admin, is_banned, banned_at, banned_reason,
              last_active_at, session_version, plan, created_at, updated_at, role, banned, ban_reason, ban_expires)
  ON public.users TO service_role;
GRANT INSERT (id, name, email, email_verified, image, is_admin, is_banned, plan, role, banned, created_at, updated_at)
  ON public.users TO service_role;
GRANT UPDATE (name, email, email_verified, image, is_admin, is_banned, banned_at, banned_reason,
              last_active_at, plan, role, banned, ban_reason, ban_expires, updated_at, session_version)
  ON public.users TO service_role;
GRANT DELETE ON public.users TO service_role;

-- 020/021/022 stripe lease and settlement lifecycle. DELETE on stripe_events stays revoked by 022;
-- payments has no DELETE grant. Column lists keep customer PII and unused columns out of reach.
GRANT SELECT, INSERT, UPDATE ON public.stripe_events TO service_role;
GRANT SELECT (id, user_id, stripe_session_id, stripe_payment_intent_id, amount_cents, currency, status,
              product_name, metadata, created_at, updated_at) ON public.payments TO service_role;
GRANT INSERT (user_id, stripe_session_id, stripe_payment_intent_id, amount_cents, currency, status,
              customer_email, product_name, metadata, created_at) ON public.payments TO service_role;
GRANT UPDATE (status, updated_at) ON public.payments TO service_role;
GRANT SELECT (id, user_id, plan, amount_monthly, status, started_at, cancelled_at, created_at, updated_at)
  ON public.subscriptions TO service_role;
GRANT INSERT (user_id, plan, amount_monthly, status, started_at, cancelled_at, updated_at)
  ON public.subscriptions TO service_role;
GRANT UPDATE (plan, amount_monthly, status, started_at, cancelled_at, updated_at) ON public.subscriptions TO service_role;
GRANT SELECT ON public.refunds TO service_role;
GRANT SELECT, INSERT ON public.page_views TO service_role;
GRANT SELECT, INSERT, DELETE ON public.admin_audit_log TO service_role;
GRANT SELECT (key, value, updated_at, updated_by) ON public.site_settings TO service_role;
GRANT INSERT (key, value, updated_at, updated_by) ON public.site_settings TO service_role;
GRANT UPDATE (value, updated_at, updated_by) ON public.site_settings TO service_role;

-- payments.id is BIGSERIAL (010 already grants this; repeated for fresh bases).
DO $sequence$
DECLARE
  payment_sequence TEXT := pg_get_serial_sequence('public.payments', 'id');
BEGIN
  IF payment_sequence IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO service_role', payment_sequence);
  END IF;
END;
$sequence$;

NOTIFY pgrst, 'reload schema';
COMMIT;

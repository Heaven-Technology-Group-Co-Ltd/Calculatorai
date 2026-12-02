-- REVIEW ONLY: Cloudflare Better Auth compatibility for the current production schema.
-- Applies migrations 009 and 011 together; this does not execute migration 010.
-- Migration 011 updates role/ban mirrors and inserts credential account records.
-- Review backup, access and existing constraints before executing on production.
BEGIN;
-- =============================================================================
-- Premium Math Calculator — Verification Token Types (009)
-- =============================================================================
-- Distinguish email-verification tokens from password-reset tokens.
-- Previously both flows shared rows, so a verification token could be
-- redeemed as a password reset and vice versa.
-- Run AFTER 008 in the Supabase SQL Editor.
-- =============================================================================

ALTER TABLE verification_tokens
  ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'email_verify';

CREATE INDEX IF NOT EXISTS verification_tokens_identifier_type_idx
  ON verification_tokens (identifier, type);

-- 011_better_auth.sql — Cloudflare Phase 2 (BR-2). Additive only.
-- Run AFTER 010 in the Supabase SQL Editor.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS role        TEXT NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS banned      BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ban_reason  TEXT,
  ADD COLUMN IF NOT EXISTS ban_expires TIMESTAMPTZ;

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS password TEXT;

CREATE TABLE IF NOT EXISTS public.ba_sessions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  token           TEXT NOT NULL UNIQUE,
  user_id         UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at      TIMESTAMPTZ NOT NULL,
  ip_address      TEXT,
  user_agent      TEXT,
  impersonated_by UUID REFERENCES public.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ba_sessions_user_id ON public.ba_sessions(user_id);

-- Backfill mirrors from the app-facing columns.
UPDATE public.users SET role = 'admin'   WHERE is_admin = TRUE  AND role   <> 'admin';
UPDATE public.users SET banned = TRUE    WHERE is_banned = TRUE AND banned = FALSE;

-- One-time password bridge: bcrypt hash moves into the credential account row.
INSERT INTO public.accounts (type, provider, provider_account_id, user_id, password)
SELECT 'credential', 'credential', u.id::text, u.id, u.password_hash
  FROM public.users u
 WHERE u.password_hash IS NOT NULL
ON CONFLICT (provider, provider_account_id) DO NOTHING;

-- Bidirectional flag sync. is_admin/is_banned stay the app-facing source of truth.
CREATE OR REPLACE FUNCTION public.sync_user_flags() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'admin' THEN
      NEW.is_admin := TRUE;
    END IF;
    IF COALESCE(NEW.banned, FALSE) THEN
      NEW.is_banned := TRUE;
    END IF;
    NEW.role   := CASE WHEN NEW.is_admin THEN 'admin' ELSE 'user' END;
    NEW.banned := NEW.is_banned;
    IF NEW.banned_reason IS NOT NULL THEN
      NEW.ban_reason := NEW.banned_reason;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    NEW.role := CASE WHEN NEW.is_admin THEN 'admin' ELSE 'user' END;
  ELSIF NEW.role IS DISTINCT FROM OLD.role AND NEW.role IN ('admin','user') THEN
    NEW.is_admin := (NEW.role = 'admin');
  END IF;
  IF NEW.is_banned IS DISTINCT FROM OLD.is_banned THEN
    NEW.banned := NEW.is_banned;
  ELSIF NEW.banned IS DISTINCT FROM OLD.banned THEN
    NEW.is_banned := NEW.banned;
  END IF;
  IF NEW.banned_reason IS DISTINCT FROM OLD.banned_reason THEN
    NEW.ban_reason := NEW.banned_reason;
  ELSIF NEW.ban_reason IS DISTINCT FROM OLD.ban_reason THEN
    NEW.banned_reason := NEW.ban_reason;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_sync_flags ON public.users;
CREATE TRIGGER users_sync_flags
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_user_flags();

ALTER TABLE public.ba_sessions ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
COMMIT;

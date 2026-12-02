-- 012_ba_sessions_login_method.sql — Store loginMethod from @better-auth/infra dash() plugin.
-- Run in the Supabase SQL Editor before deploying the updated auth-adapter.

ALTER TABLE public.ba_sessions
  ADD COLUMN IF NOT EXISTS login_method TEXT;

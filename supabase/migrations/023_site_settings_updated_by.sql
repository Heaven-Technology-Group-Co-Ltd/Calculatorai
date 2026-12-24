-- 003 renames legacy public.settings to site_settings; that path lacks updated_by.
-- Add it idempotently so admin settings writes work on fresh and upgraded databases.
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT 'system';
NOTIFY pgrst, 'reload schema';

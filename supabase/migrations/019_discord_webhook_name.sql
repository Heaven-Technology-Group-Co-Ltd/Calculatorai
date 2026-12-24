DO $repair$
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  ALTER TABLE public.discord_webhooks ADD COLUMN IF NOT EXISTS name text;

  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.discord_webhooks'::regclass AND attname = 'name'
      AND NOT attisdropped AND atttypid = 'pg_catalog.text'::regtype AND attgenerated = ''
  ) THEN
    RAISE EXCEPTION 'Expected writable discord_webhooks.name text';
  END IF;

  ALTER TABLE public.discord_webhooks ADD COLUMN IF NOT EXISTS updated_at timestamptz;
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.discord_webhooks'::regclass AND attname = 'updated_at'
      AND NOT attisdropped AND atttypid = 'pg_catalog.timestamptz'::regtype AND attgenerated = ''
      AND (NOT attnotnull OR atthasdef)
  ) THEN
    RAISE EXCEPTION 'Expected writable discord_webhooks.updated_at timestamptz with optional insert';
  END IF;

  UPDATE public.discord_webhooks SET name = 'Webhook ' || id::text WHERE name IS NULL;
  ALTER TABLE public.discord_webhooks ALTER COLUMN name SET NOT NULL;
END
$repair$;

NOTIFY pgrst, 'reload schema';

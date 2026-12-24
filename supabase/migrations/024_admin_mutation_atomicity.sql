BEGIN;
SET LOCAL lock_timeout = '3s';

-- Each RPC performs every table write plus the admin_audit_log insert in one
-- transaction, so a failed audit write rolls the mutation back with it.

CREATE OR REPLACE FUNCTION public.admin_ban_user(
  p_admin_id text, p_target uuid, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  banned_user public.users%ROWTYPE;
BEGIN
  UPDATE public.users
     SET is_banned = TRUE,
         banned_at = clock_timestamp(),
         banned_reason = NULLIF(p_reason, '')
   WHERE id = p_target
   RETURNING * INTO banned_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.ba_sessions WHERE user_id = p_target;

  INSERT INTO public.user_session_revocations (user_id, revoked_at)
  VALUES (p_target, clock_timestamp())
  ON CONFLICT (user_id) DO UPDATE
  SET revoked_at = GREATEST(public.user_session_revocations.revoked_at, EXCLUDED.revoked_at);

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_type, target_id, metadata)
  VALUES (p_admin_id, 'ban_user', 'user', p_target::text,
          jsonb_build_object('reason', NULLIF(p_reason, '')));

  RETURN jsonb_build_object(
    'id', banned_user.id,
    'name', banned_user.name,
    'email', banned_user.email,
    'image', banned_user.image,
    'email_verified', banned_user.email_verified,
    'is_admin', banned_user.is_admin,
    'is_banned', banned_user.is_banned,
    'banned_at', banned_user.banned_at,
    'banned_reason', banned_user.banned_reason,
    'last_active_at', banned_user.last_active_at,
    'session_version', banned_user.session_version,
    'plan', banned_user.plan,
    'created_at', banned_user.created_at,
    'updated_at', banned_user.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_unban_user(
  p_admin_id text, p_target uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  unbanned_user public.users%ROWTYPE;
BEGIN
  UPDATE public.users
     SET is_banned = FALSE,
         banned_at = NULL,
         banned_reason = NULL
   WHERE id = p_target
   RETURNING * INTO unbanned_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.user_session_revocations WHERE user_id = p_target;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_type, target_id)
  VALUES (p_admin_id, 'unban_user', 'user', p_target::text);

  RETURN jsonb_build_object(
    'id', unbanned_user.id,
    'name', unbanned_user.name,
    'email', unbanned_user.email,
    'image', unbanned_user.image,
    'email_verified', unbanned_user.email_verified,
    'is_admin', unbanned_user.is_admin,
    'is_banned', unbanned_user.is_banned,
    'banned_at', unbanned_user.banned_at,
    'banned_reason', unbanned_user.banned_reason,
    'last_active_at', unbanned_user.last_active_at,
    'session_version', unbanned_user.session_version,
    'plan', unbanned_user.plan,
    'created_at', unbanned_user.created_at,
    'updated_at', unbanned_user.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_change_plan(
  p_admin_id text, p_target uuid, p_plan text, p_amount_monthly integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  active_subscription uuid;
BEGIN
  IF p_plan NOT IN ('basic', 'pro', 'enterprise') THEN
    RAISE EXCEPTION 'Invalid plan' USING ERRCODE = '22023';
  END IF;
  IF p_amount_monthly IS NULL OR p_amount_monthly < 0 THEN
    RAISE EXCEPTION 'Invalid amount' USING ERRCODE = '22023';
  END IF;

  UPDATE public.users SET plan = p_plan WHERE id = p_target;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT id INTO active_subscription
    FROM public.subscriptions
   WHERE user_id = p_target AND status = 'active'
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF active_subscription IS NOT NULL THEN
    UPDATE public.subscriptions
       SET plan = p_plan, amount_monthly = p_amount_monthly, updated_at = clock_timestamp()
     WHERE id = active_subscription;
  ELSE
    INSERT INTO public.subscriptions (user_id, plan, amount_monthly, status, started_at)
    VALUES (p_target, p_plan, p_amount_monthly, 'active', clock_timestamp());
  END IF;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_type, target_id, metadata)
  VALUES (p_admin_id, 'change_plan', 'user', p_target::text,
          jsonb_build_object('plan', p_plan));

  RETURN jsonb_build_object('plan', p_plan);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_settings(
  p_admin_id text, p_entries jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  entry jsonb;
  setting_key text;
  setting_value text;
  written_at timestamptz := clock_timestamp();
  saved jsonb := '[]'::jsonb;
BEGIN
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) = 0 THEN
    RAISE EXCEPTION 'Settings entries required' USING ERRCODE = '22023';
  END IF;

  FOR entry IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    setting_key := entry->>'key';
    setting_value := entry->>'value';
    IF setting_key IS NULL OR setting_key !~ '^[a-z0-9_]+$' OR char_length(setting_key) > 64 THEN
      RAISE EXCEPTION 'Invalid setting key' USING ERRCODE = '22023';
    END IF;
    IF setting_value IS NULL OR char_length(setting_value) > 10000 THEN
      RAISE EXCEPTION 'Invalid setting value' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.site_settings (key, value, updated_at, updated_by)
    VALUES (setting_key, setting_value, written_at, p_admin_id)
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;

    INSERT INTO public.admin_audit_log (admin_user_id, action, target_type, target_id, metadata)
    VALUES (p_admin_id, 'update_setting', 'setting', setting_key,
            jsonb_build_object('value', setting_value));

    saved := saved || jsonb_build_array(jsonb_build_object(
      'key', setting_key, 'value', setting_value,
      'updated_at', written_at, 'updated_by', p_admin_id
    ));
  END LOOP;

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_ban_user(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_unban_user(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_change_plan(text, uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_save_settings(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ban_user(text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_unban_user(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_change_plan(text, uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_settings(text, jsonb) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

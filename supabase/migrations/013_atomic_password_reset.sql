-- Apply before deploying the matching reset-password route.
CREATE OR REPLACE FUNCTION public.reset_password_and_revoke_sessions(
  p_email TEXT,
  p_token TEXT,
  p_password_hash TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  reset_user_id UUID;
  reset_token TEXT;
BEGIN
  -- Delete only the supplied live reset token. The row lock ensures two
  -- concurrent requests using the same link cannot both reset the password.
  DELETE FROM public.verification_tokens
   WHERE identifier = p_email AND token = p_token
     AND type = 'password_reset' AND expires > clock_timestamp()
   RETURNING token INTO reset_token;

  IF reset_token IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.users SET password_hash = p_password_hash
   WHERE email = p_email
   RETURNING id INTO reset_user_id;

  IF reset_user_id IS NULL THEN
    RAISE EXCEPTION 'Reset account no longer exists';
  END IF;

  INSERT INTO public.accounts (type, provider, provider_account_id, user_id, password)
  VALUES ('credential', 'credential', reset_user_id::TEXT, reset_user_id, p_password_hash)
  ON CONFLICT (provider, provider_account_id) DO UPDATE
  SET password = EXCLUDED.password;

  -- Better Auth reads live sessions from ba_sessions, not the legacy ledger.
  DELETE FROM public.ba_sessions
   WHERE user_id = reset_user_id OR impersonated_by = reset_user_id;

  INSERT INTO public.user_session_revocations (user_id, revoked_at)
  VALUES (reset_user_id, clock_timestamp())
  ON CONFLICT (user_id) DO UPDATE
  SET revoked_at = GREATEST(public.user_session_revocations.revoked_at, EXCLUDED.revoked_at);

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_password_and_revoke_sessions(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_password_and_revoke_sessions(TEXT, TEXT, TEXT) TO service_role;

BEGIN;

CREATE OR REPLACE FUNCTION public.p53_admin_state(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = ''
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'name', u.name,
    'email', u.email,
    'is_admin', u.is_admin,
    'is_banned', u.is_banned,
    'revoked_at', r.revoked_at
  )
  FROM public.users AS u
  LEFT JOIN public.user_session_revocations AS r ON r.user_id = u.id
  WHERE u.id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.p53_admin_state(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p53_admin_state(uuid) TO service_role;

COMMIT;

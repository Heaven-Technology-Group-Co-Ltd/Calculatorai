BEGIN;
SET LOCAL search_path = pg_catalog;

-- Check the live role attribute even when a session reuses an earlier query plan.

CREATE OR REPLACE FUNCTION public.p52_payment_months(p_since timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
SET row_security = off
AS $$
BEGIN
  IF current_user <> 'service_role' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Full service visibility required';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'month', bucket, 'cents', cents, 'usd', usd
    ) ORDER BY bucket), '[]'::jsonb)
    FROM (
      SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS bucket,
             sum(amount_cents) AS cents,
             bool_and(lower(currency) IS NOT DISTINCT FROM 'usd') AS usd
      FROM public.payments
      WHERE status IN ('succeeded', 'partially_refunded', 'refunded')
        AND created_at >= p_since
      GROUP BY 1
    ) AS monthly
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.p52_finance(p_since timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
SET row_security = off
AS $$
BEGIN
  IF current_user <> 'service_role' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Full service visibility required';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'months', public.p52_payment_months(p_since),
      'users', (SELECT count(*) FROM public.users),
      'refunds', (SELECT count(*) FROM public.refunds WHERE status = 'processed' AND created_at >= p_since)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.p52_dashboard_counts(
  p_users_since timestamptz, p_views_since timestamptz,
  p_previous_since timestamptz, p_active_since timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
SET row_security = off
AS $$
BEGIN
  IF current_user <> 'service_role' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Full service visibility required';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'totalUsers', u.total, 'recentUsers', u.recent, 'activeUsers', u.active,
      'views', v.current_views, 'previousViews', v.previous_views
    )
    FROM (
      SELECT count(*) AS total,
             count(*) FILTER (WHERE created_at >= p_users_since) AS recent,
             count(*) FILTER (WHERE last_active_at >= p_active_since) AS active
      FROM public.users
    ) AS u CROSS JOIN (
      SELECT count(*) FILTER (WHERE created_at >= p_views_since) AS current_views,
             count(*) FILTER (WHERE created_at < p_views_since) AS previous_views
      FROM public.page_views
      WHERE created_at >= coalesce(p_previous_since, p_views_since)
    ) AS v
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.p53_admin_state(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = ''
SET row_security = off
AS $$
BEGIN
  IF current_user <> 'service_role' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Full service visibility required';
  END IF;
  RETURN (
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
    WHERE u.id = p_user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.p52_weekly_counts(
  p_start timestamptz, p_previous timestamptz, p_cutoff timestamptz
) RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT SECURITY INVOKER
SET search_path = ''
SET row_security = off
AS $$
BEGIN
  IF current_user <> 'service_role' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Full service visibility required';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'totalUsers', accounts.total,
      'newUsers', accounts.recent,
      'pvThisWeek', traffic.current_views,
      'pvLastWeek', traffic.previous_views
    )
    FROM (
      SELECT count(*) AS total,
             count(*) FILTER (WHERE created_at >= p_start AND created_at < p_cutoff) AS recent
      FROM public.users
    ) AS accounts
    CROSS JOIN (
      SELECT count(*) FILTER (WHERE created_at >= p_start) AS current_views,
             count(*) FILTER (WHERE created_at < p_start) AS previous_views
      FROM public.page_views
      WHERE created_at >= p_previous AND created_at < p_cutoff
    ) AS traffic
  );
END;
$$;

DO $permissions$
DECLARE
  routine regprocedure;
  recipient name;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.p52_payment_months(timestamptz)'::regprocedure,
    'public.p52_finance(timestamptz)'::regprocedure,
    'public.p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure,
    'public.p53_admin_state(uuid)'::regprocedure,
    'public.p52_weekly_counts(timestamptz,timestamptz,timestamptz)'::regprocedure
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC CASCADE', routine);
    FOR recipient IN
      SELECT DISTINCT roles.rolname
      FROM pg_proc AS proc
      CROSS JOIN LATERAL aclexplode(proc.proacl) AS acl
      JOIN pg_roles AS roles ON roles.oid = acl.grantee
      WHERE proc.oid = routine AND acl.grantee <> proc.proowner
    LOOP
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I CASCADE', routine, recipient);
    END LOOP;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', routine);
    IF EXISTS (
      SELECT 1 FROM pg_proc AS proc
      CROSS JOIN LATERAL aclexplode(proc.proacl) AS acl
      WHERE proc.oid = routine AND acl.grantee <> proc.proowner
        AND (acl.grantee <> 'service_role'::regrole OR acl.is_grantable)
    ) OR has_function_privilege('anon', routine, 'EXECUTE')
      OR has_function_privilege('authenticated', routine, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected execute privileges for %', routine;
    END IF;
  END LOOP;
END;
$permissions$;

COMMIT;

BEGIN;

CREATE OR REPLACE FUNCTION public.p52_payment_months(p_since timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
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
  ) AS monthly;
$$;

CREATE OR REPLACE FUNCTION public.p52_finance(p_since timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'months', public.p52_payment_months(p_since),
    'users', (SELECT count(*) FROM public.users),
    'refunds', (SELECT count(*) FROM public.refunds WHERE status = 'processed' AND created_at >= p_since)
  );
$$;

CREATE OR REPLACE FUNCTION public.p52_dashboard_counts(
  p_users_since timestamptz, p_views_since timestamptz,
  p_previous_since timestamptz, p_active_since timestamptz
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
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
  ) AS v;
$$;

REVOKE ALL ON FUNCTION public.p52_payment_months(timestamptz),
  public.p52_finance(timestamptz),
  public.p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p52_payment_months(timestamptz),
  public.p52_finance(timestamptz),
  public.p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz)
  TO service_role;

COMMIT;

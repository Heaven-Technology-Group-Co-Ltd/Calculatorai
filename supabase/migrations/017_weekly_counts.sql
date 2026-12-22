BEGIN;

CREATE OR REPLACE FUNCTION public.p52_weekly_counts(
  p_start timestamptz, p_previous timestamptz, p_cutoff timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path = ''
AS $$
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
  ) AS traffic;
$$;

REVOKE ALL ON FUNCTION public.p52_weekly_counts(timestamptz,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p52_weekly_counts(timestamptz,timestamptz,timestamptz)
  TO service_role;

COMMIT;

DO $$
DECLARE
  routine regprocedure;
  summary jsonb;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.p52_weekly_counts(timestamptz,timestamptz,timestamptz)'::regprocedure,
    'public.p52_finance(timestamptz)'::regprocedure,
    'public.p52_payment_months(timestamptz)'::regprocedure,
    'public.p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure
  ] LOOP
    ASSERT NOT has_function_privilege('anon',routine,'execute');
    ASSERT NOT has_function_privilege('authenticated',routine,'execute');
    ASSERT has_function_privilege('service_role',routine,'execute');
  END LOOP;
  SET LOCAL ROLE service_role;
  ASSERT public.p52_weekly_counts('2026-03-02Z','2026-02-23Z','2026-03-09Z')
    = '{"newUsers":56,"totalUsers":400,"pvThisWeek":2520,"pvLastWeek":2520}'::jsonb;
  summary := public.p52_finance('2026-03-03Z');
  ASSERT (summary->>'refunds')::int = 1;
  ASSERT (summary->>'users')::int = 400;
  ASSERT public.p52_payment_months('2027-01-01Z') = '[]'::jsonb;
  ASSERT (public.p52_payment_months('2026-03-01Z')->0->>'month')='2026-03';
  ASSERT (public.p52_payment_months('2026-02-01Z')->0->>'month')='2026-02';
  ASSERT (public.p52_payment_months('2026-03-01Z')->0->>'cents')::bigint =
    (SELECT sum(amount_cents) FROM payments WHERE created_at >= '2026-03-01Z' AND status IN ('succeeded','refunded','partially_refunded'));
  ASSERT public.p52_dashboard_counts('2026-03-09Z','2026-03-03Z','2026-02-24Z',null)
    = '{"recentUsers":8,"totalUsers":400,"activeUsers":0,"views":2520,"previousViews":2520}'::jsonb;
  ASSERT public.p52_dashboard_counts('2026-03-09Z','2026-03-03Z',null,'2026-03-03Z')
    = '{"recentUsers":8,"totalUsers":400,"activeUsers":42,"views":2520,"previousViews":0}'::jsonb;
END $$;
RESET ROLE;
BEGIN;
INSERT INTO payments VALUES (9001,1,'eur','succeeded','2026-03-09Z');
SET LOCAL ROLE service_role;
DO $$ BEGIN
  ASSERT public.p52_payment_months('2026-03-09Z')->0->>'usd'='false';
END $$;
ROLLBACK;

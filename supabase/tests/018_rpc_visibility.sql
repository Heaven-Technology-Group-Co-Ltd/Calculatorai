-- Only on a disposable local cluster after 001–017, with psql -v opt073_disposable=on.
\set ON_ERROR_STOP on
\if :opt073_disposable
\else
  DO $$ BEGIN RAISE EXCEPTION 'Disposable cluster required'; END $$;
\endif
SET plpgsql.check_asserts = on;
CREATE TEMP VIEW reporting_contract AS
  SELECT oid, replace(pg_get_functiondef(oid), E'\r\n', E'\n') AS definition, proowner, proacl
  FROM pg_proc
  WHERE pronamespace = 'public'::regnamespace AND proname IN (
    'p52_payment_months', 'p52_finance', 'p52_dashboard_counts',
    'p53_admin_state', 'p52_weekly_counts'
  );
CREATE TEMP TABLE before_hardening AS TABLE reporting_contract;
DO $$ BEGIN ASSERT (SELECT count(*) FROM before_hardening) = 5; END $$;
CREATE ROLE opt073_old_reader;
CREATE ROLE opt073_child_reader;
GRANT EXECUTE ON FUNCTION public.p52_payment_months(timestamptz),
  public.p52_finance(timestamptz),
  public.p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz),
  public.p53_admin_state(uuid),
  public.p52_weekly_counts(timestamptz,timestamptz,timestamptz)
  TO opt073_old_reader WITH GRANT OPTION;
SET ROLE opt073_old_reader;
GRANT EXECUTE ON FUNCTION public.p52_finance(timestamptz) TO opt073_child_reader;
RESET ROLE;

\ir ../migrations/018_rpc_visibility.sql
\ir ../migrations/018_rpc_visibility.sql

BEGIN;
GRANT SELECT ON public.users, public.payments, public.refunds, public.page_views,
  public.user_session_revocations TO service_role;
INSERT INTO public.users(id, email, is_admin)
VALUES ('a135d926-af61-42c7-bb4b-ae34c9ec5058', 'audit@example.invalid', true);

DO $test$
DECLARE
  routine regprocedure;
  reader name;
  signatures regprocedure[] := ARRAY[
    'public.p52_payment_months(timestamptz)'::regprocedure,
    'public.p52_finance(timestamptz)'::regprocedure,
    'public.p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure,
    'public.p53_admin_state(uuid)'::regprocedure,
    'public.p52_weekly_counts(timestamptz,timestamptz,timestamptz)'::regprocedure
  ];
BEGIN
  FOREACH routine IN ARRAY signatures LOOP
    FOREACH reader IN ARRAY ARRAY['anon','authenticated','opt073_old_reader','opt073_child_reader'] LOOP
      ASSERT NOT has_function_privilege(reader, routine, 'EXECUTE');
    END LOOP;
    ASSERT has_function_privilege('service_role', routine, 'EXECUTE');
    ASSERT NOT has_function_privilege('service_role', routine, 'EXECUTE WITH GRANT OPTION');
    ASSERT (SELECT NOT prosecdef AND proconfig @> ARRAY['row_security=off','search_path=""']
            FROM pg_proc WHERE oid=routine);
  END LOOP;
END;
$test$;

SET LOCAL ROLE service_role;
DO $test$
BEGIN
  ASSERT public.p52_payment_months(now()) IS NOT NULL;
  ASSERT (public.p52_finance(now())->>'users')::int > 0;
  ASSERT (public.p52_dashboard_counts(now(),now(),NULL,NULL)->>'totalUsers')::int > 0;
  ASSERT (public.p52_weekly_counts(now()-interval '7 days',now()-interval '14 days',now())->>'totalUsers')::int > 0;
  ASSERT (public.p53_admin_state('a135d926-af61-42c7-bb4b-ae34c9ec5058')->>'is_admin')::boolean;
END;
$test$;
RESET ROLE;

ALTER ROLE service_role NOBYPASSRLS;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  statement text;
BEGIN
  FOREACH statement IN ARRAY ARRAY[
    'SELECT public.p52_payment_months(now())',
    'SELECT public.p52_finance(now())',
    'SELECT public.p52_dashboard_counts(now(),now(),NULL,NULL)',
    'SELECT public.p52_weekly_counts(now()-interval ''7 days'',now()-interval ''14 days'',now())',
    'SELECT public.p53_admin_state(''a135d926-af61-42c7-bb4b-ae34c9ec5058'')'
  ] LOOP
    BEGIN
      EXECUTE statement;
      RAISE EXCEPTION 'Expected SQLSTATE 42501 for %', statement;
    EXCEPTION WHEN insufficient_privilege THEN
      ASSERT SQLSTATE = '42501';
    END;
  END LOOP;
END;
$test$;
ROLLBACK;

DROP ROLE opt073_child_reader;
DROP ROLE opt073_old_reader;

-- Reinstall the previous contracts only in this disposable database.
\ir ../migrations/015_reporting_rpc.sql
\ir ../migrations/016_admin_state.sql
\ir ../migrations/017_weekly_counts.sql
DO $rollback$
BEGIN
  ASSERT NOT EXISTS (TABLE before_hardening EXCEPT TABLE reporting_contract);
  ASSERT NOT EXISTS (TABLE reporting_contract EXCEPT TABLE before_hardening);
END;
$rollback$;
\ir ../migrations/018_rpc_visibility.sql
DROP TABLE before_hardening;
DROP VIEW reporting_contract;

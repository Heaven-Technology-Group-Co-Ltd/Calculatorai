BEGIN;
DO $$
DECLARE
  uid uuid := 'a135d926-af61-42c7-bb4b-ae34c9ec5058';
  routine regprocedure := 'public.p53_admin_state(uuid)'::regprocedure;
BEGIN
  ASSERT NOT has_function_privilege('anon',routine,'execute');
  ASSERT NOT has_function_privilege('authenticated',routine,'execute');
  ASSERT has_function_privilege('service_role',routine,'execute');
  ASSERT NOT (SELECT prosecdef FROM pg_proc WHERE oid=routine);
  SET LOCAL ROLE service_role;
  ASSERT public.p53_admin_state(uid) = jsonb_build_object('id',uid,'name','fixture',
    'email','profile@example.invalid','is_admin',true,'is_banned',false,'revoked_at',null);
  ASSERT public.p53_admin_state('00000000-0000-0000-0000-000000000000') IS NULL;
  RESET ROLE;
  INSERT INTO public.user_session_revocations VALUES (uid,'2020-01-01Z');
  SET LOCAL ROLE service_role;
  ASSERT (public.p53_admin_state(uid)->>'revoked_at')::timestamptz = '2020-01-01Z'::timestamptz;
  RESET ROLE;
END $$;
COMMIT;

BEGIN;
ALTER ROLE service_role NOBYPASSRLS;
SET LOCAL ROLE service_role;
DO $$
BEGIN
  PERFORM public.p53_admin_state('a135d926-af61-42c7-bb4b-ae34c9ec5058');
  RAISE EXCEPTION 'Expected restricted SQL read to fail';
EXCEPTION WHEN insufficient_privilege THEN
  ASSERT SQLSTATE = '42501';
END $$;
ROLLBACK;

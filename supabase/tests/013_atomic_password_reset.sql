-- Run only against a disposable test database after migrations 001–013.
BEGIN;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.reset_password_and_revoke_sessions(text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.reset_password_and_revoke_sessions(text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.reset_password_and_revoke_sessions(text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected reset RPC grants';
  END IF;
END;
$$;

INSERT INTO public.users (id, name, email, password_hash)
VALUES
  ('8d2001aa-0000-4000-8000-000000000001', 'Reset fixture', 'reset-fixture@example.invalid', 'old-fixture'),
  ('8d2001aa-0000-4000-8000-000000000002', 'Control fixture', 'control-fixture@example.invalid', 'old-fixture');

INSERT INTO public.ba_sessions (user_id, token, expires_at, impersonated_by)
VALUES
  ('8d2001aa-0000-4000-8000-000000000001', 'reset-old', NOW() + INTERVAL '1 hour', NULL),
  ('8d2001aa-0000-4000-8000-000000000002', 'control-old', NOW() + INTERVAL '1 hour', NULL),
  ('8d2001aa-0000-4000-8000-000000000002', 'reset-impersonation', NOW() + INTERVAL '1 hour', '8d2001aa-0000-4000-8000-000000000001');

INSERT INTO public.verification_tokens (identifier, token, expires, type)
VALUES
  ('reset-fixture@example.invalid', 'reset-live', NOW() + INTERVAL '1 hour', 'password_reset'),
  ('reset-fixture@example.invalid', 'reset-expired', NOW() - INTERVAL '1 hour', 'password_reset'),
  ('reset-fixture@example.invalid', 'other-purpose', NOW() + INTERVAL '1 hour', 'email_verify');

SET LOCAL ROLE service_role;

DO $$
BEGIN
  IF public.reset_password_and_revoke_sessions('reset-fixture@example.invalid', 'reset-expired', 'wrong')
     OR public.reset_password_and_revoke_sessions('reset-fixture@example.invalid', 'other-purpose', 'wrong') THEN
    RAISE EXCEPTION 'An unusable token was accepted';
  END IF;

  IF NOT public.reset_password_and_revoke_sessions('reset-fixture@example.invalid', 'reset-live', 'new-fixture') THEN
    RAISE EXCEPTION 'A live reset was not applied';
  END IF;

  IF public.reset_password_and_revoke_sessions('reset-fixture@example.invalid', 'reset-live', 'wrong') THEN
    RAISE EXCEPTION 'A reset token was consumed twice';
  END IF;

  IF NOT EXISTS (SELECT FROM public.users WHERE email = 'reset-fixture@example.invalid' AND password_hash = 'new-fixture')
     OR NOT EXISTS (SELECT FROM public.accounts
                     WHERE provider = 'credential' AND provider_account_id = '8d2001aa-0000-4000-8000-000000000001'
                       AND password = 'new-fixture')
     OR EXISTS (SELECT FROM public.ba_sessions WHERE token IN ('reset-old', 'reset-impersonation'))
     OR NOT EXISTS (SELECT FROM public.ba_sessions WHERE token = 'control-old')
     OR NOT EXISTS (SELECT FROM public.user_session_revocations WHERE user_id = '8d2001aa-0000-4000-8000-000000000001')
     OR NOT EXISTS (SELECT FROM public.verification_tokens WHERE token = 'other-purpose') THEN
    RAISE EXCEPTION 'Unexpected state after successful reset';
  END IF;
END;
$$;

RESET ROLE;

-- Inject a constraint failure during session revocation so the test verifies
-- rollback of an earlier token deletion and of both credential writes.
CREATE FUNCTION pg_temp.reject_fixture_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'fixture revocation failure' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER reject_fixture_revocation
BEFORE INSERT OR UPDATE ON public.user_session_revocations
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_fixture_revocation();

INSERT INTO public.verification_tokens (identifier, token, expires, type)
VALUES ('reset-fixture@example.invalid', 'reset-retry', NOW() + INTERVAL '1 hour', 'password_reset');

INSERT INTO public.ba_sessions (user_id, token, expires_at)
VALUES ('8d2001aa-0000-4000-8000-000000000001', 'reset-fresh', NOW() + INTERVAL '1 hour');

DO $$
BEGIN
  BEGIN
    PERFORM public.reset_password_and_revoke_sessions('reset-fixture@example.invalid', 'reset-retry', 'rollback-fixture');
    RAISE EXCEPTION 'Expected injected failure';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'fixture revocation failure' THEN
      RAISE;
    END IF;
  END;

  IF NOT EXISTS (SELECT FROM public.users WHERE email = 'reset-fixture@example.invalid' AND password_hash = 'new-fixture')
     OR NOT EXISTS (SELECT FROM public.accounts
                     WHERE provider = 'credential' AND provider_account_id = '8d2001aa-0000-4000-8000-000000000001'
                       AND password = 'new-fixture')
     OR NOT EXISTS (SELECT FROM public.ba_sessions WHERE token = 'reset-fresh')
     OR NOT EXISTS (SELECT FROM public.verification_tokens WHERE token = 'reset-retry') THEN
    RAISE EXCEPTION 'Failed reset did not roll back transaction';
  END IF;
END;
$$;

ROLLBACK;

\set ON_ERROR_STOP on
SET plpgsql.check_asserts = on;
DO $$ BEGIN
  ASSERT current_database() = 'opt075_test' AND inet_server_addr() = inet '127.0.0.1';
END $$;
CREATE SCHEMA opt075_isolated_qa;
\ir ../contract.sql
SELECT :'qa_valid'::boolean AND :qa_missing=37 AS clean \gset
\if :clean
\else
  \echo :qa_blockers
  DO $$ BEGIN RAISE EXCEPTION 'Unexpected clean baseline'; END $$;
\endif
\set opt075_commit on
\ir ../recover.sql
SET ROLE service_role;
DO $fallback$
BEGIN
  ASSERT public.p52_finance(now())->>'users'='0';
  PERFORM id,amount_cents,currency,created_at FROM public.payments WHERE status='succeeded' ORDER BY id;
  PERFORM id FROM public.refunds WHERE status='processed' AND created_at>=now();
  PERFORM session_id,user_agent,created_at FROM public.page_views WHERE created_at>=now();
  PERFORM id,name,email,is_admin,is_banned FROM public.users;
  PERFORM revoked_at FROM public.user_session_revocations WHERE user_id IS NOT NULL;
  ASSERT NOT has_column_privilege('service_role','public.users','password_hash','SELECT');
  BEGIN
    PERFORM * FROM public.page_views;
    RAISE EXCEPTION 'Unexpected wildcard access';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$fallback$;
RESET ROLE;
BEGIN;
SELECT :'opt075_undo' \gexec
COMMIT;
\unset opt075_commit
-- Model only the observed grants, without recreating a hosted project.
GRANT SELECT ON public.users, public.user_session_revocations TO service_role;
GRANT SELECT(id) ON public.payments TO service_role;
\ir ../contract.sql
SELECT :qa_missing=27 AS partial \gset
\if :partial
\else
  DO $$ BEGIN RAISE EXCEPTION 'Unexpected grant delta'; END $$;
\endif
\set original_grants :qa_grants
\ir ../recover.sql
\ir ../contract.sql
SELECT :'qa_grants'=:'original_grants' AS unchanged \gset
\if :unchanged
\else
  DO $$ BEGIN RAISE EXCEPTION 'Dry run leaked privileges'; END $$;
\endif

\set opt075_commit on
\ir ../recover.sql
\set rollback_grants :opt075_undo
\ir ../recover.sql
SELECT :'opt075_undo'='' AND :qa_missing=0 AS replay \gset
\if :replay
\else
  DO $$ BEGIN RAISE EXCEPTION 'Replay changed grants'; END $$;
\endif

BEGIN;
INSERT INTO public.users (id,name,email,is_admin)
VALUES ('07500000-0000-4000-8000-000000000001','QA','fixture@example.invalid',true);
INSERT INTO public.payments(amount_cents,status,created_at) VALUES (4200,'succeeded','2026-01-02Z');
INSERT INTO public.page_views(path,created_at) VALUES ('/qa','2026-01-02Z');
SET LOCAL ROLE service_role;
DO $checks$
DECLARE
  audit_id uuid;
BEGIN
  ASSERT public.p52_finance('2026-01-01Z')->'months'->0->>'cents'='4200';
  ASSERT public.p52_dashboard_counts(now(),'2026-01-01Z',NULL,NULL)->>'views'='1';
  ASSERT public.p52_weekly_counts('2026-01-01Z','2025-12-25Z','2026-01-08Z')->>'pvThisWeek'='1';
  ASSERT public.p53_admin_state('07500000-0000-4000-8000-000000000001')->>'is_admin'='true';
  PERFORM url FROM public.discord_webhooks WHERE status='active' AND event_type='analytics' LIMIT 1;
  PERFORM formula_id FROM public.formula_usage ORDER BY created_at DESC LIMIT 1;
  INSERT INTO public.admin_audit_log(admin_user_id,action,target_type,target_id,metadata)
    VALUES ('qa','weekly_report_sent',NULL,NULL,NULL) RETURNING id INTO audit_id;
  DELETE FROM public.admin_audit_log WHERE id=audit_id;
  ASSERT FOUND;
  ASSERT NOT has_column_privilege('service_role','public.payments','customer_email','SELECT');
  ASSERT NOT has_table_privilege('service_role','public.payments','DELETE');
  ASSERT NOT has_table_privilege('service_role','public.admin_audit_log','UPDATE');
  ASSERT NOT has_column_privilege('anon','public.discord_webhooks','url','SELECT');
END;
$checks$;
ROLLBACK;

BEGIN;
SELECT :'rollback_grants' \gexec
COMMIT;
\ir ../contract.sql
SELECT :'qa_grants'=:'original_grants' AND :qa_missing=27 AS restored \gset
\if :restored
  \echo PASS clean=37 partial=27 recovered=0 restored=27
\else
  DO $$ BEGIN RAISE EXCEPTION 'Rollback lost original privileges'; END $$;
\endif

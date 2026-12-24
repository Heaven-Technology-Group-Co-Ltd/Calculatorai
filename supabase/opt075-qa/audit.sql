\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '5s';
\ir contract.sql
SELECT current_setting('server_version') AS postgres,
       :'qa_valid'::boolean AS contract_matches, :'qa_blockers' AS blockers,
       :qa_missing AS missing_privileges, :'qa_grants' AS proposed_only,
       to_regnamespace('opt075_isolated_qa') IS NOT NULL AS qa_marker;
SELECT 'Webhook settings require discord_webhooks.name' AS application_drift
WHERE NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = to_regclass('public.discord_webhooks')
  AND attname = 'name' AND NOT attisdropped AND attnotnull AND attgenerated = '' AND atttypid = 'text'::regtype);
SELECT 'Webhook settings require discord_webhooks.updated_at' AS application_drift
WHERE NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = to_regclass('public.discord_webhooks')
  AND attname = 'updated_at' AND NOT attisdropped AND attgenerated = ''
  AND atttypid = 'timestamptz'::regtype AND (NOT attnotnull OR atthasdef));
SELECT c.relname, has_table_privilege('service_role',c.oid,'SELECT') AS whole_table_read,
       has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') AS table_write
FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
  ('users','user_session_revocations','payments','refunds','page_views','formula_usage','discord_webhooks','admin_audit_log')
ORDER BY c.relname;
SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS tracked \gset
\if :tracked
  SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;
\else
  \echo No migration ledger present. Object checks do not prove historical application.
\endif
ROLLBACK;

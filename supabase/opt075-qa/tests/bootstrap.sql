-- Disposable local cluster only. No application credentials or hosted connections.
\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF current_database() <> 'opt075_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1'
     OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('service_role','anon','authenticated')) THEN
    RAISE EXCEPTION 'Requires an empty loopback test cluster';
  END IF;
END;
$guard$;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
\ir ../../migrations/001_initial_schema.sql
\ir ../../migrations/002_calculation_history.sql
\ir ../../migrations/003_fix_schema_mismatch.sql
\ir ../../migrations/004_column_alignment.sql
\ir ../../migrations/005_health_checks.sql
\ir ../../migrations/006_bot_heartbeats.sql
\ir ../../migrations/007_health_history.sql
\ir ../../migrations/008_health_report.sql
\ir ../../migrations/009_verification_token_types.sql
\ir ../../migrations/010_security_hardening.sql
\ir ../../migrations/011_better_auth.sql
\ir ../../migrations/012_ba_sessions_login_method.sql
\ir ../../migrations/013_atomic_password_reset.sql
\ir ../../migrations/014_recurring_billing.sql
\ir ../../migrations/015_reporting_rpc.sql
\ir ../../migrations/016_admin_state.sql
\ir ../../migrations/017_weekly_counts.sql
\ir ../../migrations/018_rpc_visibility.sql

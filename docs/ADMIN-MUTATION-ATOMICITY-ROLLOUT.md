# Admin mutation atomicity rollout (migration 024)

OPT-07.9.7. `supabase/migrations/024_admin_mutation_atomicity.sql` adds four SECURITY INVOKER RPCs whose table writes and `admin_audit_log` insert share one transaction: `admin_ban_user`, `admin_unban_user`, `admin_change_plan`, `admin_save_settings`. EXECUTE is revoked from PUBLIC/anon/authenticated and granted only to service_role. The migration ends with `NOTIFY pgrst, 'reload schema'`.

Deploy the API routes and migration together: the routes now call these RPCs and do not fall back to table writes.

## Pre-deploy checklist (hosted)

1. Confirm migration 023 is applied (`site_settings.updated_by` exists) and record the current schema migration list.
2. Confirm `service_role` owns the tables the RPCs write (`users`, `ba_sessions`, `user_session_revocations`, `subscriptions`, `site_settings`, `admin_audit_log`) and can INSERT `admin_audit_log`; otherwise every call rolls back.
3. Apply 024 on staging first; re-running it is idempotent (CREATE OR REPLACE, REVOKE/GRANT).
4. Verify PostgREST reloads and exposes the four functions; check `has_function_privilege('anon', ..., 'EXECUTE')` and `authenticated` are false, `service_role` true.
5. Smoke on staging: change plan, ban with reason, unban, save both general settings; confirm DB rows, one `admin_audit_log` row each, and dashboard toast/row refresh.
6. Negative smoke on staging: call each RPC with the anon/authenticated role (must be denied) and with an invalid plan/empty settings array (must fail 422/400 without writes).
7. Apply to production in a low-traffic window. Additive only; rollback is dropping the four functions and reverting the routes to the previous commit.
8. Post-deploy: repeat the four UI mutations once on a test account pair, then confirm no unexpected 500s on `/api/users/[id]/ban`, `/api/users/[id]/unban`, `/api/users/[id]/plan`, `/api/settings`.

## Local verification

Disposable loopback PG17 + PostgREST 16.8 + Chromium only; no hosted credentials.

```sh
node qa/opt797/admin-atomicity.mjs
OPT795_MODE=fresh P52_REPORTING_RPC=false P53_ADMIN_STATE_RPC=false node qa/opt793/dashboard-accuracy.mjs
```

`qa/opt797/admin-atomicity.mjs` installs a BEFORE INSERT trigger on `admin_audit_log` that raises after the RPC's table writes have run, drives all four flows through the admin UI, and asserts a 500 plus visible error with users/subscriptions/revocations/site_settings/audit unchanged; it then removes the fault and retries each flow. It also seeds a baseline `description` setting so the settings rollback compares both keys directly, verifies anon and authenticated get 42501 `permission denied` on all four RPCs, and checks an invalid plan is rejected 422 by the route and 22023 by the RPC with no write. `qa/opt793/dashboard-accuracy.mjs` and `qa/opt794/dashboard-ranges.mjs` both apply migration 024.

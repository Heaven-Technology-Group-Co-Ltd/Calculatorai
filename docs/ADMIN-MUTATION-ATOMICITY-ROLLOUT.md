# Admin mutation atomicity rollout (migrations 024–025)

OPT-07.9.7–07.10. Adds `supabase/migrations/025_service_role_grants.sql` (explicit least-privilege table/column/sequence grants for `service_role` so the SECURITY INVOKER RPCs work on a database built from migrations alone) and the PR #26 High fixes (H1 checkout validation, H4 login enumeration, H5 PUT bypass).

 `supabase/migrations/024_admin_mutation_atomicity.sql` adds four SECURITY INVOKER RPCs whose table writes and `admin_audit_log` insert share one transaction: `admin_ban_user`, `admin_unban_user`, `admin_change_plan`, `admin_save_settings`. EXECUTE is revoked from PUBLIC/anon/authenticated and granted only to service_role. The migration ends with `NOTIFY pgrst, 'reload schema'`.

Deploy the API routes and migration together: the routes now call these RPCs and do not fall back to table writes.

## Staging deploy steps

1. Confirm migration 023 is applied (`site_settings.updated_by` exists) and record the current schema migration list.
2. Confirm `service_role` owns the tables the RPCs write (`users`, `ba_sessions`, `user_session_revocations`, `subscriptions`, `site_settings`, `admin_audit_log`) and can INSERT `admin_audit_log`; otherwise every call rolls back.
3. Apply 024 on staging; re-running it is idempotent (CREATE OR REPLACE, REVOKE/GRANT).
4. Verify PostgREST reloads and exposes the four functions; check `has_function_privilege('anon', ..., 'EXECUTE')` and `authenticated` are false, `service_role` true.
4a. Apply 025 on staging (idempotent); verify `has_table_privilege`/`has_column_privilege` for `service_role` match `qa/opt797/grants.mjs`. On a hosted database that already had implicit grants, 025 only adds what is missing.
5. Deploy the matching application build.

## Staging smoke test (synthetic/test account pair only)

Positive — through the admin UI:

| Flow | Expect |
| --- | --- |
| Change plan to pro | `users.plan=pro`, active subscription `pro/1200`, one `change_plan` audit row, toast + row updated |
| Ban with reason | `is_banned=true`, reason stored, `user_session_revocations` row, one `ban_user` audit row, row shows Banned |
| Unban | flags cleared, revocation removed, one `unban_user` audit row, row shows Active |
| Save general settings | both `site_name` and `description` rows, two `update_setting` audit rows, API reread matches |

Negative:

- Call each RPC directly with the anon/authenticated role → denied (`42501`), no DB change.
- `/api/users/[id]/plan` with an invalid plan → 422; RPC with invalid plan → `22023`; no user/subscription/audit write.
- Fake audit failure is covered locally only (trigger injection); staging can skip it if the RPC body is unchanged.

## Production rollout

Apply 024 in a low-traffic window after staging passes. Additive only. Post-deploy: repeat the four UI mutations once on a test account pair, then confirm no unexpected 500s on `/api/users/[id]/ban`, `/api/users/[id]/unban`, `/api/users/[id]/plan`, `/api/settings`.

## Rollback plan

1. Revert the application build to the commit before the routes changed (`fb20764`).
2. `DROP FUNCTION public.admin_ban_user(text, uuid, text), public.admin_unban_user(text, uuid), public.admin_change_plan(text, uuid, text, integer), public.admin_save_settings(text, jsonb);` (025 grants are additive and safe to leave; dropping them is not required for rollback).
3. `NOTIFY pgrst, 'reload schema';`
4. No data backfill needed: 024 creates no tables and changes no rows.

## Local verification (disposable loopback PG17 + PostgREST 16.8 + Chromium; no hosted credentials)

```sh
node qa/opt797/admin-atomicity.mjs
OPT795_MODE=fresh   P52_REPORTING_RPC=false P53_ADMIN_STATE_RPC=false node qa/opt793/dashboard-accuracy.mjs
OPT795_MODE=upgrade P52_REPORTING_RPC=false P53_ADMIN_STATE_RPC=false node qa/opt793/dashboard-accuracy.mjs
node qa/opt794/dashboard-ranges.mjs
OPT794_REPORTING_RPC=true node qa/opt794/dashboard-ranges.mjs
pnpm test && pnpm type-check && pnpm lint && pnpm run build
```

Also `node qa/opt797/grants.mjs` (12 PASS on a bare migrated PG17 cluster, including 025 re-apply).

Last recorded results (2026-12-24 OPT-07.10): `qa/opt797` 14 PASS; `qa/opt797/grants.mjs` 12 PASS; `qa/opt793` 22 PASS fresh and 22 PASS upgrade; `qa/opt794` 15 PASS with `P52_REPORTING_RPC=false` and 15 PASS with `true`; Vitest 106 files, 726 passed / 8 skipped (734); type-check, lint (0 errors) and build exit 0; `git diff --check` clean.

- `qa/opt797/admin-atomicity.mjs` installs a BEFORE INSERT trigger on `admin_audit_log` that raises after the RPC's table writes have run, drives all four flows through the admin UI, and asserts a 500 plus visible error with users/subscriptions/revocations/site_settings/audit unchanged; it then removes the fault and retries each flow. It seeds a baseline `description` setting so the settings rollback compares both keys, verifies anon and authenticated get 42501 `permission denied` on all four RPCs, and checks an invalid plan is rejected 422 by the route and 22023 by the RPC with no write.
- `qa/opt793/dashboard-accuracy.mjs`, `qa/opt794/dashboard-ranges.mjs` and `qa/opt797/admin-atomicity.mjs` all apply migrations 024 and 025.

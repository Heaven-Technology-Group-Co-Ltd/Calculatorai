# Cutover checklist — migrations 022, 024, 025 (H3)

Combined, ordered checklist for `docs/PAYMENT-CUTOVER.md` (022) and `docs/ADMIN-MUTATION-ATOMICITY-ROLLOUT.md` (024, 025).

Run **two complete, separate cycles**: finish every box of **Cycle A — Staging** (steps 0 → 5) before starting **Cycle B — Production** at its step 0. Do not interleave staging and production steps.

Do **not** deploy code before 022 is applied (the webhook calls `stripe_event_transition_v2`, and `stripe_receipt_guard` rejects old writers once 022 is in). Once 022 is committed, never revert the Worker to a pre-022 build (§6).

Status at checklist creation (OPT-07.11): `main` = `c02c048` (PR #26 merged), `CLOUDFLARE_AUTO_DEPLOY=false`, no production deploy ran for the merge. Migrations 022/024/025 are **not** applied to any hosted database; both cycles below are pending.

---

## Cycle A — Staging (complete 0 → 5 before starting Cycle B)

### A0. Preconditions

- [ ] Record current `main` SHA and the last deployed staging Worker version (`wrangler deployments list` / Cloudflare dashboard).
- [ ] Confirm `CLOUDFLARE_AUTO_DEPLOY` is `false` for the whole window (`gh variable list`).
- [ ] Confirm the **migration-runner role** (typically `postgres` on Supabase) can run the DDL and issue the `GRANT`/`REVOKE` statements in 022/024/025: it must own (or be superuser/over) every table and function those files alter, and own or hold `GRANT OPTION` on the tables, column grants and the `payments` id sequence it grants to `service_role`. Check with (run as the runner):

```sql
SELECT current_user;
SELECT relname, relowner::regrole AS owner
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('users','subscriptions','payments','stripe_events','stripe_charge_refunds',
                  'site_settings','admin_audit_log','ba_sessions','user_session_revocations','page_views')
ORDER BY 1;
SELECT proname, proowner::regrole AS owner
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('stripe_event_transition','stripe_apply_event');
SELECT schema_name, schema_owner FROM information_schema.schemata WHERE schema_name = 'public';
SELECT pg_get_serial_sequence('public.payments','id') AS payments_id_sequence;
```

  Any object whose owner is not the runner (and the runner is not a superuser / member with ownership rights) will make 022 fail on `ALTER`/`RENAME` or 025 fail on `GRANT` — fix ownership as the Supabase owner before proceeding.
- [ ] Verify migration 020 and 021 are already applied (`stripe_events.lease_owner/lease_until` exist; `stripe_event_transition(text,text,uuid,text)` exists).
- [ ] Verify migration 023 is applied (`site_settings.updated_by` exists).
- [ ] Backup verified (PITR or dump) and restore path known for the staging database.

### A1. Pause webhook ingress and drain

- [ ] Release owner pauses webhook ingress for `POST /api/payments/webhook` with a retryable `503` (Stripe endpoint pause or edge rule). All Stripe events — `invoice.paid`, checkout, payment_intent and charge.refunded — arrive at this same path, so this pauses **all** webhook processing, including `invoice.paid` (the 014 invoice ledger is not written until delivery resumes). Stripe retries undelivered events after resume, within its retry window — keep the pause short. This is an operational step; the app has no webhook kill switch — do not edit code in the window. If `invoice.paid` must keep flowing during the window, split it onto a separate Stripe endpoint/route first; otherwise assume it is paused with everything else.
- [ ] Drain all workers on the old build and confirm **zero live leases** and **no in-flight handlers**:

```sql
-- 1) live leases and unprocessed receipts (must return 0)
SELECT count(*) AS live_leases
FROM public.stripe_events
WHERE processed_at IS NULL AND lease_until > clock_timestamp();
-- 2) receipts that are unprocessed with no lease (must return 0; 020 constraint)
SELECT count(*) AS orphaned
FROM public.stripe_events
WHERE (processed_at IS NULL) <> (lease_owner IS NULL OR lease_until IS NULL);
-- 3) duplicate session/intent ids (must return 0; gate for 022 unique index)
SELECT stripe_session_id, count(*) FROM public.payments
WHERE stripe_session_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
SELECT stripe_payment_intent_id, count(*) FROM public.payments
WHERE stripe_payment_intent_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
```

- [ ] Confirm `stripe_events` writers are stopped (zero old workers). Direct in-flight writes share `service_role`; do not start the next step with any old writer alive.

### A2. Apply migrations 022 → 024 → 025 (database owner / migration runner)

Apply in this exact order, one file at a time, checking exit status after each. Each file is its own transaction (`BEGIN … COMMIT`).

- [ ] **022** `supabase/migrations/022_payment_cutover.sql` — renames `stripe_event_transition` → `stripe_event_transition_v2`, creates schema `stripe_control` (`cancellations`, `reviewed`, `reopen_checkout`, `check_checkout`, `can_grant`, `guard_receipt` + trigger `stripe_receipt_guard`), rewrites `stripe_apply_event`, revokes `DELETE` on `stripe_events`. Ends with `NOTIFY pgrst, 'reload schema'`. Any failure rolls back the whole file; stop, do not partially apply.
- [ ] **024** `supabase/migrations/024_admin_mutation_atomicity.sql` — idempotent (`CREATE OR REPLACE`, REVOKE/GRANT). Creates `admin_ban_user`, `admin_unban_user`, `admin_change_plan`, `admin_save_settings`; EXECUTE only for `service_role`.
- [ ] **025** `supabase/migrations/025_service_role_grants.sql` — idempotent. Least-privilege table/column/sequence grants for `service_role` so the SECURITY INVOKER RPCs work on a database built from migrations alone.

Verify after applying:

```sql
-- H2 grants: every row returned is a failure; zero rows = matches qa/opt797/grants.mjs
\i qa/opt797/grants-check.sql
-- 024 EXECUTE: anon/authenticated false, service_role true
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
       has_function_privilege('service_role', p.oid, 'EXECUTE')  AS service_role
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('admin_ban_user','admin_unban_user','admin_change_plan','admin_save_settings')
ORDER BY 1;
-- 022 surface: v2 exists, stripe_control not exposed, receipt guard present
SELECT to_regprocedure('public.stripe_event_transition_v2(text,text,uuid,text)') AS v2;
SELECT nspname FROM pg_namespace WHERE nspname = 'stripe_control'; -- must not be in PostgREST db-schemas
SELECT tgname, tgrelid::regclass FROM pg_trigger WHERE tgname = 'stripe_receipt_guard' AND NOT tgisinternal;
```

- [ ] `grants-check.sql` returns zero rows on staging after 025; if an older hosted DB has implicit grants, 025 only adds what is missing. Any `overgranted-*` row: stop and review before deploying.
- [ ] Confirm PostgREST schema cache reloaded (the `NOTIFY` from 022/024/025; otherwise `NOTIFY pgrst, 'reload schema';` manually) and all four admin RPCs appear in the PostgREST schema.

### A3. Deploy staging Worker

- [ ] `pnpm deploy:staging` (builds with `wrangler.staging.toml`, deploys `calculatorai-staging`). Or run the `Verify Cloudflare build` workflow manually — its production deploy job only runs on `push main` with `CLOUDFLARE_AUTO_DEPLOY=true`.
- [ ] Confirm the staging Worker is running the `c02c048` build and health/status endpoints respond.
- [ ] Confirm `STRIPE_WEBHOOK_SECRET` on the staging Worker matches the Stripe endpoint that will be resumed.

### A4. Smoke tests (staging, synthetic test accounts)

#### A4a. Admin flows (4 positive, through the admin UI)

| Flow | Expect |
| --- | --- |
| Ban with reason | `users.is_banned=true` + reason, `user_session_revocations` row, one `ban_user` audit row, row shows Banned |
| Unban | flags cleared, revocation removed, one `unban_user` audit row, row shows Active |
| Change plan to pro | `users.plan=pro`, active `subscriptions` row `pro/1200`, one `change_plan` audit row |
| Save general settings | `site_name` and `description` rows written, two `update_setting` audit rows, API reread matches |

#### A4b. Admin negative paths

- [ ] Direct PostgREST calls to each of the 4 RPCs as `anon` and `authenticated` → `42501` permission denied, no DB change.
- [ ] `/api/users/[id]/plan` with an invalid plan → `422`; RPC with invalid plan → `22023`; no user/subscription/audit write.
- [ ] `PUT /api/users/[id]` with `{ "plan": "pro" }` or `{ "is_banned": false }` → `400`; state unchanged (H5 strict schema).
- [ ] Verify `admin_ban_user`/`admin_change_plan` roll back when audit insert fails (covered locally by `qa/opt797`; staging can skip fault injection if RPC bodies are unchanged).

#### A4c. Checkout webhook (test-mode Stripe events against the resumed/allow-listed endpoint, or signed test events)

| Case | Expect |
| --- | --- |
| `checkout.session.completed` with `payment_status:"paid"`, `currency:"usd"`, `amount_total == plan.amountCents`, valid user binding | one `payments` row `succeeded`, `users.plan` and active `subscriptions` updated, `stripe_events.processed_at` set |
| Same event but `payment_status:"unpaid"` (or `no_payment_required`, `currency:"eur"`, wrong `amount_total`, null amount) | `200`, **no** `stripe_apply_event`, no payment/entitlement, receipt completed as skipped |
| `checkout.session.async_payment_succeeded` with paid USD exact amount | treated as canonical `checkout.session.completed` (single settlement) |
| `checkout.session.async_payment_failed` | `200`, no entitlement, skipped |
| Duplicate delivery of a completed event | `200` duplicate, no second row/entitlement |

#### A4d. Observable health

- [ ] No unexpected `500`/`503` on `/api/users/[id]/ban`, `/unban`, `/plan`, `/api/settings`, `/api/payments/webhook`.
- [ ] `stripe_events` has no rows with `processed_at IS NULL` and expired `lease_until` after smoke.

### A5. Resume staging ingress

- [ ] Resume Stripe webhook delivery for the staging `POST /api/payments/webhook` and confirm the first live event is accepted (Stripe dashboard → webhook endpoint shows 200). Stripe retries events queued during the pause.
- [ ] Confirm no old staging worker is serving (all traffic on the new build).
- [ ] Do not change `CLOUDFLARE_AUTO_DEPLOY` from the staging cycle.
- [ ] **Cycle A complete** — only now start Cycle B at B0.

---

## Cycle B — Production (start only after Cycle A is fully complete)

### B0. Preconditions

- [ ] All Cycle A boxes are checked and the staging smoke passed.
- [ ] Record current `main` SHA (`c02c048`) and the last deployed production Worker version (`wrangler deployments list` / Cloudflare dashboard).
- [ ] Confirm `CLOUDFLARE_AUTO_DEPLOY` is still `false` (`gh variable list`).
- [ ] Confirm the migration-runner role (typically `postgres` on Supabase) owns, or can run DDL on and issue `GRANT`s for, the tables/functions/sequence listed in A0 — run the same A0 queries against the production database (read-only; do not apply anything yet).
- [ ] Verify 020, 021 and 023 are already applied on production (same checks as A0).
- [ ] Backup verified (PITR or dump) and restore path known for the production database.
- [ ] Prefer a low-traffic window; announce the ingress pause.

### B1. Pause webhook ingress and drain

- [ ] Release owner pauses webhook ingress for `POST /api/payments/webhook` with a retryable `503` (Stripe endpoint pause or edge rule). As in A1, this pauses **all** Stripe events on that path including `invoice.paid`; Stripe retries them after resume within its retry window. If `invoice.paid` must keep flowing, split it onto a separate endpoint/route first. No app code changes in the window.
- [ ] Drain all old workers and run the three A1 SQL checks on production (zero live leases, zero orphaned receipts, zero duplicate session/intent ids).
- [ ] Confirm zero old `stripe_events` writers remain.

### B2. Apply migrations 022 → 024 → 025 (database owner / migration runner)

- [ ] Apply `022_payment_cutover.sql`, then `024_admin_mutation_atomicity.sql`, then `025_service_role_grants.sql` in that order, one file at a time; stop on any failure (each file is one transaction).
- [ ] Run the A2 verification SQL on production: `qa/opt797/grants-check.sql` returns zero rows; `anon`/`authenticated` EXECUTE false and `service_role` true on the four admin RPCs; `stripe_event_transition_v2` and `stripe_receipt_guard` exist; `stripe_control` is not in PostgREST db-schemas.
- [ ] Confirm PostgREST schema reloaded and the four admin RPCs are exposed.

### B3. Deploy production Worker

- [ ] `pnpm build:cloudflare-production`, then `wrangler deploy --config dist/server/wrangler.json` with the production secrets. Do not set `CLOUDFLARE_AUTO_DEPLOY=true` yet.
- [ ] Confirm the production Worker serves the `c02c048` build and health/status endpoints respond.
- [ ] Confirm `STRIPE_WEBHOOK_SECRET` on the production Worker matches the Stripe endpoint that will be resumed.

### B4. Smoke tests (production, test account pair; light)

- [ ] Repeat the four admin flows from A4a once on a test account pair (ban → unban → plan → settings) and confirm the expected DB rows and audit rows.
- [ ] Re-check the key negative paths: anon/authenticated RPC calls → `42501`; invalid plan → `422`; `PUT /api/users/[id]` with `plan`/`is_banned` → `400`.
- [ ] Run the A4c checkout webhook table once with test-mode signed events (paid grants; unpaid/no_payment_required/eur/wrong amount skipped; async succeeded grants; async failed skipped; duplicate 200).
- [ ] No unexpected `500`/`503` on `/api/users/[id]/ban`, `/unban`, `/plan`, `/api/settings`, `/api/payments/webhook`.

### B5. Resume production ingress and (optionally) re-enable auto-deploy

- [ ] Resume Stripe webhook delivery for production `POST /api/payments/webhook` and confirm the first live event is accepted (Stripe dashboard shows 200; queued retries arrive).
- [ ] Confirm no old production worker is serving.
- [ ] When ready, set `CLOUDFLARE_AUTO_DEPLOY=true` (`gh variable set CLOUDFLARE_AUTO_DEPLOY --body true --repo Heaven-Technology-Group-Co-Ltd/Calculatorai`) **only** after B4 passes. Keep it `false` if releases should be deployed manually.
- [ ] Note: auto-deploy runs on the next `push main`; setting the variable does not deploy the current SHA by itself.
- [ ] **Cycle B complete.**

---

## 6. Rollback

- **Before 022 is applied**: reverting the Worker to the previous deployment is allowed — the old build still matches the pre-022 database. Keep `CLOUDFLARE_AUTO_DEPLOY=false` until ready.
- **During migration (before commit)**: each migration file is a single transaction; on error the file rolls back. Do not commit a partial 022.
- **After 022 is committed**: do **not** revert the Worker to the previous deployment. `stripe_receipt_guard` rejects old direct writers to `stripe_events`, so a pre-022 build cannot process webhooks against a 022 database. Hold ingress and **roll forward with a v2-compatible build only**. Never downgrade to a direct writer or discard review/cancellation history. Recovery of one confirmed missing payment goes through `stripe_control.reopen_checkout(...)` per `docs/PAYMENT-CUTOVER.md` ("Reviewed recovery"), then original signed Stripe redelivery.
- **024-only rollback (022 already live and v2 build stays)**: revert the app to `fb20764`, `DROP FUNCTION public.admin_ban_user(text, uuid, text), public.admin_unban_user(text, uuid), public.admin_change_plan(text, uuid, text, integer), public.admin_save_settings(text, jsonb);`, `NOTIFY pgrst, 'reload schema';` — 024 creates no tables and changes no rows; 025 grants are additive and safe to leave; no data backfill.
- [ ] After any rollback or roll-forward fix, re-run `qa/opt797/grants-check.sql` and the A4/B4 smoke table on the affected environment to confirm state.

## References

- `docs/PAYMENT-CUTOVER.md` — 022 pause/drain/roll-forward rules and reviewed recovery.
- `docs/ADMIN-MUTATION-ATOMICITY-ROLLOUT.md` — 024/025 staging steps, smoke table, rollback.
- `qa/opt797/grants.mjs` — disposable PG17 grant suite; `qa/opt797/grants-check.sql` — read-only SQL version for hosted DBs.
- `qa/opt797/admin-atomicity.mjs` — disposable-DB admin flow + fault injection suite.
- `docs/cloudflare-auto-deploy.md` — auto-deploy variable and environment setup.

# P5.3 Admin authorization

Draft PR #32. The server flag `P53_ADMIN_STATE_RPC=true` opts in for 32 methods using withAdmin and GET /api/auth/admin-check. The default stays off. Dashboard proxy requests remain on the existing path. DELETE /api/users/[id]/impersonate has a separate exit flow.

## Trust boundary

Strict rate limiting still runs first. Better Auth verifies the session. Within that read only, AsyncLocalStorage suppresses the redundant account and optional billing enrichment. The session supplies identity, creation time and impersonation status. It cannot grant the admin role. Each authorized request needs fresh user and revocation state from one SQL statement. No decision cache or fallback on RPC errors.

Migration 016 uses invoker permissions with execution limited to service_role among API roles. [PostgreSQL row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) must raise an error if policies would hide a revocation. Local SQL checks include loss of BYPASSRLS. Timestamps use the existing inclusive millisecond cutoff. Missing accounts, banned users and revoked sessions return 401. Impersonation and missing privileges return 403. Quota exhaustion returns 429. Unavailable quota or invalid RPC state returns 503.

## Local paired comparison

Baseline gate from f7ae16c2, same current session callback outside the identity scope. Each round alternates order within 40 pairs per method, 1,320 samples per side. Each cell is before → after in milliseconds. Nearest rank per round, then median across rounds.

| Round | Gate P50 | Gate P95 | Gate P99 | Handler P95 |
| --- | --- | --- | --- | --- |
| 1 | 0.6509 → 0.4070 | 0.9898 → 0.6252 | 1.2763 → 0.8438 | 1.3845 → 1.0140 |
| 2 | 0.6059 → 0.3811 | 0.8215 → 0.5264 | 0.9992 → 0.6813 | 1.1013 → 0.8202 |
| 3 | 0.5609 → 0.3595 | 0.7160 → 0.4657 | 0.8504 → 0.5636 | 0.9932 → 0.7185 |

Median gate P95 fell 35.9%. Profile and authorization reads fell from three to one on success with recurring billing off. The previous two authorization reads ran in parallel. Skipping the earlier profile read removes a serial dependency. Real handlers use local PostgreSQL 17 with 10,001 users and a Supabase transport adapter. The verified session input, rate limiter response and downstream operations are fixtures. Cookie verification, hosted PostgREST, network latency and Worker scheduling are outside this measurement. Compare these timings only within this harness.

Every pair checks the full gate decision, response status and byte count. A separate pass simulates demotion on all 33 methods and requires 403 with no downstream calls. The normal Vitest suite exercises real Better Auth cookies separately.

### Gate P95 by method (ms)

| Method | Before | After |
| --- | ---: | ---: |
| GET /api/analytics/formulas | 0.7580 | 0.4992 |
| GET /api/analytics/funnel | 0.7642 | 0.5330 |
| GET /api/analytics/report | 0.7200 | 0.5415 |
| POST /api/analytics/report | 0.7766 | 0.5279 |
| GET /api/analytics/sessions | 0.7229 | 0.5603 |
| GET /api/analytics/traffic | 0.8092 | 0.4855 |
| GET /api/auth/admin-check | 0.7081 | 0.4366 |
| GET /api/finance/invoices | 0.7458 | 0.5145 |
| POST /api/finance/invoices | 0.7567 | 0.5427 |
| GET /api/finance/refunds | 0.8298 | 0.4535 |
| POST /api/finance/refunds | 0.8510 | 0.5520 |
| GET /api/finance/revenue | 0.7515 | 0.5123 |
| PUT /api/finance/subscriptions/[id] | 0.8631 | 0.5384 |
| GET /api/finance/subscriptions | 0.8080 | 0.5527 |
| POST /api/finance/subscriptions | 0.7816 | 0.5179 |
| GET /api/settings | 0.7620 | 0.4659 |
| POST /api/settings | 0.7932 | 0.4833 |
| PUT /api/settings/webhooks/[id] | 0.7385 | 0.5108 |
| DELETE /api/settings/webhooks/[id] | 0.7700 | 0.4857 |
| POST /api/settings/webhooks/[id]/test | 0.8454 | 0.5514 |
| GET /api/settings/webhooks | 0.7481 | 0.5670 |
| POST /api/settings/webhooks | 0.7648 | 0.4344 |
| GET /api/stats | 0.7882 | 0.4926 |
| POST /api/users/[id]/ban | 0.8025 | 0.4696 |
| POST /api/users/[id]/impersonate | 0.7351 | 0.4746 |
| POST /api/users/[id]/message | 0.7989 | 0.4940 |
| POST /api/users/[id]/plan | 0.7266 | 0.4473 |
| GET /api/users/[id] | 0.7564 | 0.4581 |
| PUT /api/users/[id] | 0.8046 | 0.4622 |
| POST /api/users/[id]/sessions | 0.7224 | 0.4601 |
| DELETE /api/users/[id]/sessions | 0.6791 | 0.4335 |
| POST /api/users/[id]/unban | 0.8098 | 0.4476 |
| GET /api/users | 0.7396 | 0.4889 |

## Reproduce

Install project dependencies with the lockfile and provide PostgreSQL 17 binaries via P52_PGBIN on a machine with port 55452 free. Run from the repository root with the baseline commit available locally. Run P5.2 and P5.3 sequentially because both use the same loopback port.

```sh
npm install --prefix .wrangler/p52 --ignore-scripts --no-audit --no-fund pg@8.16.3
node scripts/p52/tests/local.mjs --admin
pnpm exec vitest run --maxWorkers=1
```

The runner starts a disposable cluster and stops it after testing. The per-round matrix is written to `.wrangler/p53/admin.json`.

## Release checks

Keep disabled until backend reviewers validate migration 016 grants, real cookies, revocation, impersonation and concurrent session isolation on a dedicated QA Worker and database. Compare flag off/on with identical traffic in three rounds. Suggested thresholds are at least 20% lower median gate P95, no more than 5% higher P99 and zero authorization mismatches. Check end-to-end latency separately. Roll back by disabling the flag and verifying legacy reads before considering removal of the unused function. No shared migration or deployment is part of this benchmark.

# P5.2 — Reporting RPC

**Draft #32, opt-in only.** No shared database, live webhook or Worker is required for this experiment. The default path uses the existing Supabase table reads. The switch is the server-side string `P52_REPORTING_RPC=true`. Missing, false or any other value selects table reads. SQL is in `supabase/migrations/015_reporting_rpc.sql`.

## What changed

- POST /api/analytics/report reads current and previous counts in one RPC, alongside three independent bounded samples. Retains the 10,000 requested row limits, exact time windows, client-side ranking, audit before webhook and the GET last-sent path. A failed count or sample stops delivery. Concurrency during report reads rises from one to four. Check connection headroom on QA.
- GET /api/stats uses the same count RPC for three user counts and seven-day views. It reads grouped monthly payments separately. The three detail reads still supply visitor, device, signup and recent activity displays.
- GET /api/finance/revenue reads monthly payments, user count and processed refund count in one SQL statement. Both revenue paths use the same UTC month grouping, integer cents, inclusive start boundary and gross statuses succeeded, partially_refunded and refunded. Failed and pending payments stay excluded. The application rejects non-USD buckets and unsafe totals. Zero accounts return null ARPU. The legacy path reads timestamp prefixes, so confirm PostgREST returns UTC in QA.
- All functions are stable, security invoker, use qualified tables and an empty search path. Only service_role receives application execution privileges. Existing admin middleware is still required. There is no per-request retry through legacy SQL after RPC errors.

## Local experiment

Windows, Node 24.21.0, PostgreSQL 17.12 on loopback, UTC. The runner initializes a separate password-protected cluster, confirms its directory, loads synthetic tables and the migration, validates grants, then connects under a read-only service_role. It stops that cluster on exit. No credentials from Supabase are needed. Baseline route files are read from integration commit 2cd541d1b2b893fad88f9a9eab4d2bed1a9c9291. Shared dependencies including the legacy payment reader are unchanged.

The benchmark exercises actual route handlers and the Supabase JS client, using a local fetch adapter to translate the tested PostgREST subset to parameterized PostgreSQL queries. Admin identity, webhook lookup, audit persistence and Discord delivery are simulated. The test compares the emitted message and enforces audit before delivery. The clock is frozen at 2026-03-10 UTC for identical windows. The fixtures contain 400 users, 5,400 views, 1,200 formula events, 3 refunds and 3,005 payments, including 3,002 qualifying in 30 days. Each period (7, 30, 90 days) compares baseline, disabled and enabled results. The report always uses its own weekly windows.

Three paired rounds, 50 sequential requests per variant per API per round, reversing order in round two. The 900 measured requests use 30 days. Latency includes query execution, adapter serialization, handler work and response parsing. Calls count reporting reads over the transport boundary, not SQL operations inside functions or shared admin checks. Bytes are uncompressed JSON response bodies from these reads and exclude headers. Timings are medians of trial percentiles in milliseconds, nearest rank. With only 50 samples p99 is the maximum of each trial.

| API | Read calls | Bytes | p50 | p95 | p99 |
|---|---:|---:|---:|---:|---:|
| Report POST | 7 → 4 | 70,170 → 70,255 | 5.16 → 3.22 | 6.54 → 4.37 | 7.36 → 4.78 |
| Stats GET | 11 → 5 | 460,893 → 227,557 | 40.08 → 28.38 | 43.92 → 31.53 | 46.60 → 32.83 |
| Finance revenue GET | 6 → 1 | 233,512 → 128 | 12.91 → 2.13 | 15.54 → 2.56 | 18.92 → 3.39 |

| p95 decrease by trial | 1 | 2 | 3 |
|---|---:|---:|---:|
| Report | 27.9% | 40.5% | 32.6% |
| Stats | 29.2% | 31.0% | 28.0% |
| Finance | 82.2% | 83.5% | 82.8% |

Report trades 85 extra JSON bytes for fewer serial waits. Finance avoids transferring raw payment pages. Stats still transfers detailed page views and signups. Read counts alone cannot establish database CPU savings or provider cost. Real PostgREST plans, network latency, RLS policies, account distribution, webhook latency and concurrent peak traffic remain unmeasured.

## Repeat on Windows

Use a clean worktree with the baseline commit available. The fixture runner needs PostgreSQL 17 binaries and port 55452 free. Set P52_PGBIN if installed elsewhere. The pg driver is confined to the ignored benchmark directory.

```powershell
pnpm install --frozen-lockfile
npm install --prefix .wrangler/p52 --ignore-scripts --no-audit --no-fund pg@8.16.3
node scripts/p52/tests/local.mjs
Get-Content .wrangler/p52/measurements.json
```

## Decision and rollback

Proceed to isolated QA evaluation only. Database owners verify grants, migration compatibility, plan cost and UTC boundaries in a separate QA database. Analytics and Finance owners compare outputs and delivery order under representative volumes. Platform verifies at least three matched normal and peak trials, p95 reduction at least 25% for Report and 20% for Stats and Finance, no p99 increase over 5%, no added errors or permission differences, and adequate DB capacity. Keep live rollout on hold pending those checks. To revert on QA disable the flag and restart the QA runtime. No destructive migration is needed. Do not run the synthetic schema on shared infrastructure.

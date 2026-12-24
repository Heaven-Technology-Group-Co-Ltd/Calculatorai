# P5.4 Integrated Cloudflare QA benchmark

21 December 2026 · Draft PR #32 · Hold production

Two isolated workers.dev scripts ran the four handlers affected by P5.1 and P5.2 through the shared P5.3 admin path. This measures the combined change. It does not isolate individual contributions or cover the other 29 admin methods.

| Variant | Git input | Worker | Version |
| --- | --- | --- | --- |
| Before P5.1 | d8b5799 | calculatorai-qa-p54-before | 2057c84c-1546-499e-a0bb-2e42f1cc5b6f |
| After P5.3 | a398e73 | calculatorai-qa-p54-after | 7b5e51d2-e9e4-46af-8042-4758b83c26f8 |

## Results

Each arm attempted 60 requests per route per dataset. Both datasets used 3 serial rounds of 20 pairs, alternating which arm ran first. Each round used nearest rank. Tables show medians of three round percentiles in ms. P99 is the maximum in each round. Only pairs with two successes enter these latency comparisons. The test keeps failures separately without retries.

### Full fixture

400 users, 1,200 formula events, 5,400 page views, 3,005 payment rows and three refunds. Baseline completed 184/240. Candidate completed 240/240. A failure here is WebSocket abnormal closure 1006.

| Handler | Failures before → after | Matched | Worker P50 | Worker P95 | Worker P99 | Client P95 | DB calls |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| GET analytics/formulas | 14 → 0 | 46 | 65 → 54 | 80 → 66 | 80 → 66 | 275 → 129 | 5 → 3 |
| GET stats | 41 → 0 | 19 | 130 → 61 | 147 → 68 | 147 → 68 | 242 → 148 | 15 → 7 |
| POST analytics/report | 0 → 0 | 60 | 217 → 101 | 251 → 147 | 467 → 149 | 322 → 215 | 11 → 6 |
| GET finance/revenue | 1 → 0 | 59 | 121 → 51 | 152 → 67 | 152 → 68 | 223 → 125 | 10 → 3 |

Successful pairs matched exactly, including report content and audit-before-delivery order. Stats had just 5, 7 and 7 matched pairs. Its baseline latency is particularly subject to survivor bias. Across all 60 candidate successes per handler, pooled client P95 was 126, 151, 215 and 130 ms in table order. Worker P95 for Formulas improved 17.5% on matched pairs, below a 20% target.

Median response-body bytes from the transport per full request fell from 461,146 to 227,778 for Stats and 233,765 to 349 for Finance. Report bytes rose slightly from 70,487 to 70,540. Calls include rate limiting and admin reads, exclude simulated audit/webhook operations and do not count statements within each RPC. No measured billing savings. Report can use four concurrent database calls, so fewer calls may still increase connection pressure.

### Reduced fixture

Same accounts and refunds, 120 formula events, 540 views and 305 payments. Both arms completed 240/240. All 240 pairs matched.

| Handler | Worker P50 | Worker P95 | Client P95 | Calls |
| --- | --- | --- | --- | --- |
| Formulas | 65 → 50 | 71 → 55 | 147 → 116 | 5 → 3 |
| Stats | 66 → 53 | 79 → 60 | 158 → 132 | 12 → 7 |
| Report | 202 → 96 | 237 → 108 | 303 → 170 | 11 → 6 |
| Finance | 66 → 51 | 80 → 56 | 162 → 116 | 7 → 3 |

## Measurement limits and failures

A parallel pilot stopped on four baseline disconnects. A serial diagnostic stopped on three more. Cloudflare Analytics for the benchmark scripts recorded 63 exceededResources events on baseline and zero on candidate across the wider experiment, consistent with seven preliminary and 56 measured disconnects. Aggregate telemetry cannot establish the exact resource or map each event to a request. The final two serial datasets exclude pilots. Do not infer capacity or an availability SLO.

Each sample uses a new authenticated WebSocket. The client interval includes upgrade, test session setup and result receipt. Worker time covers handler execution through response parsing using Date.now(), which may advance only on I/O in Workers. It cannot resolve CPU work after the last I/O. P5.1 CPU results remain in the [local benchmark](p51-analytics-formulas.md).

The route and payment clocks use 2026-03-10 UTC. The Worker runs pinned TypeScript code, Supabase JS, Better Auth with a signed per-request test cookie, memory adapter, and real custom session enrichment. Next request/response use Web API adapters. Recurring billing is disabled. Each preflight checks application status 200, a corrupted cookie returning 401 and injected demotion returning 403 before business queries. The rate limiter uses the SQL function with an independent identifier per request to avoid cross-sample throttling. The test does not exercise real identity persistence, rate saturation, Stripe or message delivery.

The local driver opens outbound WSS to the named Workers. It maps a restricted PostgREST subset to an ephemeral loopback PostgreSQL 17 cluster using the P5.2 fixture and migrations 015/016. Neither Worker receives any database credential. The experiment includes the Windows-to-Cloudflare path and local SQL execution. Hosted Supabase and browser latency remain unmeasured. No shared migrations, production routes, scheduled triggers or bindings to existing benchmarks.

## Reproduction and release

Use the project lockfile, Node 24, PowerShell 7, both pinned commits and PostgreSQL 17. The build extracts only tracked source from each pinned revision and generates independent bundles under ignored .wrangler/p54. The existing test account uses an encrypted local key.xml. The secret is never committed. Run the database harnesses sequentially because they share local port 55452.

```powershell
npm install --prefix .wrangler/p52 --ignore-scripts --no-audit --no-fund pg@8.16.3 ws@8.23.4
node scripts/p54/build.mjs
node --test scripts/p54/tests/guard.test.mjs
./scripts/p54/run.ps1 -Small -Pilot
./scripts/p54/run.ps1 -Small
./scripts/p54/run.ps1
```

Rebuilding locally does not change the deployed Workers. Confirm version IDs before measurement. A separate post-run full-size smoke check failed to complete Formulas. The reduced preflight passed all four routes. A failed preflight blocks reporting. The report prints matched median P50/P95/P99, client P95, median sum of adapter durations, calls and response bytes followed by round P95s and pooled successful P95s. Raw JSON stays ignored. The Workers are idle without the authenticated driver.

Backend owner should validate real cookies, UTC grouping and service-role grants in a dedicated hosted QA database. Platform owner should measure CPU, memory and pool headroom at matched concurrency. Suggested release checks require zero errors, exact parity, at least 20% lower P95 and no more than 5% P99 regression in three valid rounds per route. Hold while baseline failures invalidate comparisons. Stop the driver to end the trial. For application rollback disable both RPC flags and restore the prior formula handler. Production flags were unchanged.

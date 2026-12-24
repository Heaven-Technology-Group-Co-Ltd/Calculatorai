# P5.5 Worker resource benchmark and release decision

21 December 2026 · PR #32 · Hold rollout

## Narrow change

Stats used to serialize two day boundaries while filtering each view for each day. The new visitor chart computes 14 timestamps once, counts anonymous rows individually and deduplicates sessions within each local day. It retains the original half-open string comparisons, calendar boundaries, ordering, input cap, authorization and response shape. Tests cover duplicates, anonymous rows, excluded boundaries and the 10,000-row cap. No query changes, permission changes, migrations or cache. A SQL rewrite would move more work into the database and require matching timezone and sampling semantics. A plan upgrade would raise the budget without reducing the work.

## Controlled HTTP test

| | Before | After |
| --- | --- | --- |
| Input | 725a513 | d52ce04 |
| QA Worker | calculatorai-qa-p55-before | calculatorai-qa-p55-after |
| Version | a8f5072e-34a2-498c-b024-2b08a1e5bcc8 | 080bf019-8f41-46dc-a88a-618595930c5b |

Both use P5.1–P5.3, signed Better Auth test cookies and identical replay of the P5.4 SQL fixture. The harness initializes a memory auth instance per request. It rejects unknown queries, compares the whole JSON response with a local reference and checks 401/403 before business reads. Billing is off and the report cannot send messages. No database calls occur during HTTP replay. The Worker clock is fixed for dashboard dates. All HTTP observations came from BKK. The authenticated harness is separate from the application router.

### Stats only

The repeat window was isolated from other routes. Cloudflare GraphQL reported 60 successes per script, no errors, from 14:36:11 inclusive to 14:39:00 exclusive UTC. The driver measured 3 alternating rounds of 20 pairs. Cloudflare quantiles cover the whole window. Client times use pooled nearest rank. Inspect script names, status groups and sample counts before comparing any rerun.

| Metric | Before | After |
| --- | ---: | ---: |
| CPU total, microseconds | 960372 | 338996 |
| CPU mean, ms | 16.006 | 5.650 |
| CPU P50 / P95 / P99, ms | 15.339 / 20.836 / 24.757 | 4.792 / 8.924 / 10.106 |
| V8 isolate memory P50 / P95 / P99, MiB | 19.91 / 34.47 / 34.90 | 14.60 / 23.03 / 23.18 |
| GC P95, ms | 1.309 | 1.407 |
| Client P50 / P95 / P99, ms | 34.33 / 43.96 / 143.20 | 24.85 / 43.07 / 96.31 |
| Illustrative marginal USD per million Stats requests | 0.620 | 0.413 |

CPU P95 fell 57.2% and memory P95 fell 33.2%. Client P95 fell only 2.0%. GC P95 rose. P99 CPU is slightly above the [Workers Free 10 ms allowance](https://developers.cloudflare.com/workers/platform/limits/). There were no resource failures in this HTTP comparison. A passing small run cannot establish capacity.

The [Standard pricing model](https://developers.cloudflare.com/workers/platform/pricing/) above assumes all included requests and CPU have been consumed. Multiply average CPU milliseconds by USD 0.02 and add USD 0.30 per million HTTP requests. This estimates 33.4% lower marginal Worker cost. It excludes subscriptions, database, storage, egress, WebSockets and engineering. No paid resources were enabled and no invoice savings are claimed.

Cloudflare memoryUsageBytes measures isolate memory across invocations. The process shim provided no usable RSS reading. Separate local workerd inspector sampling over three fresh isolates per variant, each serving 60 Stats requests, showed median sampled V8 heap 8.450 → 8.767 MiB and median sampled maximum 12.540 → 11.274 MiB. Samples are after each response and can miss peaks. These values must stay separate from Cloudflare isolate telemetry.

### Four-route HTTP cross-check

All 240 requests per variant completed with matching JSON. Client P95 in ms was Stats 60.55 → 49.87, Finance 54.13 → 48.47, Formulas 26.02 → 33.25 and Report 27.44 → 36.34. Only Stats application code changed. The other routes show latency variability that needs investigation on the actual hosted path. No general speedup claim.

## Reproduction of the earlier failure

The second pair uses private test credentials and standalone workers.dev scripts calculatorai-qa-p55-wire-before (249ae821-e70a-4a7d-bd64-24db9bf61ea1) and calculatorai-qa-p55-wire-after (51789c90-55f6-454c-a5ee-069677d98ff5). The WSS driver uses real SQL on an ephemeral PostgreSQL instance on loopback with the [P5.4 synthetic dataset](p54-cloudflare-qa.md). The baseline bundle is byte-identical to P5.4 before (d8b5799). The candidate is d52ce04. This comparison includes P5.1–P5.3 changes. It cannot attribute the improvement solely to P5.5.

| Route | Measured disconnects before → after | Matched pairs | Worker interval P95 ms before → after |
| --- | --- | ---: | --- |
| Formulas | 9 → 0 | 51 | 80 → 61 |
| Finance revenue | 2 → 0 | 58 | 144 → 70 |
| Stats | 38 → 0 | 22 | 135 → 67 |
| Report | 0 → 0 | 60 | 241 → 117 |

The first three routes completed. An additional baseline 1006 disconnect in Report preflight stopped that run. Report completed separately on a new identical synthetic cluster. These are two sessions. No failed measured requests were retried. The table excludes unmatched pairs from latency, which biases the results in favor of successful requests. P95 is the median of three nearest-rank round P95s. Stats is exploratory. Timestamps inside Workers may not advance during pure CPU work.

Cloudflare Analytics for 14:40–14:44 UTC showed at least 46 exceededResources events on the baseline, none on the candidate and clientDisconnected entries on both. Client completion and server connection status are different signals. Aggregation and ingestion delay prevent one-to-one attribution. In the earlier P5.4 window (12:55–13:33 UTC), the affected group showed 10 ms median CPU and 40.61 MiB P95 isolate memory. This is consistent with CPU pressure. It does not identify the exact exhausted resource per invocation. P5.4's optimized variant already had no exceededResources events in that window.

## Release decision

Hold production. Both active Supabase projects were already in use and a new free project was refused for capacity. No existing project was paused or modified. Hosted PostgREST timings, database connection pressure, sustained load and actual end-to-end savings are unverified. Keep the feature flags off. The backend owner should validate dedicated hosted QA, UTC parity, real persisted sessions, revocations and rollback. The platform owner should check three clean repetitions at representative concurrency with no disconnects or resource errors, CPU P99 below 10 ms on Free, no more than 5% P95 regression on other routes, and identical authorization and business responses. The current results fail these release checks. The Stats change can be rolled back with a revert of d52ce04. The QA Workers have no triggers, production routes, database credentials or permissions to send webhooks.

## Runbook

Use Node 24, PostgreSQL 17, the project lockfile, the ignored P5.4 driver dependencies and full Git history. Keep the HTTP and WSS keys separate and local. The capture reads only disposable fixture tables. Keep P54_SMALL unset during capture. Never run the database suites concurrently on port 55452.

```powershell
npm install --prefix .wrangler/p52 --ignore-scripts --no-audit --no-fund pg@8.16.3 ws@8.23.4
node scripts/p54/build.mjs --p55 --capture
node scripts/p52/tests/local.mjs --integrated --capture-p55
node scripts/p54/build.mjs --p55
node scripts/p54/build.mjs --p55 --wire
./scripts/p55/run.ps1 heap
./scripts/p55/run.ps1 http
node scripts/p55/report.mjs
./scripts/p55/run.ps1 wire
```

Building does not publish. Check deployed versions and use the corresponding user-protected key.xml under each ignored phase directory. Run wire-report only for a separate Report session after verifying all three other routes completed and no Report samples were recorded. The combined report rejects duplicate Report records. Keep partial results. Use [metrics.graphql](../scripts/p55/metrics.graphql) with the exact script name, account and UTC interval after ingestion settles. Sum CPU microseconds divided by successful request count and 1000 gives mean CPU milliseconds for the success group. Report non-success groups separately. The client report lists errors, matched counts and pooled client P50/P95/P99 per variant.

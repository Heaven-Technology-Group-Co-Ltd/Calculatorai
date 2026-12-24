# P4.2 paired status reader experiment

Decision pending. Retain TypeScript until matched trials demonstrate a repeatable benefit. Backend owns contract and authorization parity. Performance engineering owns run validity and resource evidence. Platform owns pricing, network and deployment approval.

## Boundary

The Rust example runs the P4.1 Axum router with one Tokio thread. Node 24 uses the repository snapshot parser and publicReport behind a minimal HTTP adapter. Both read the same synthetic operational fixture refreshed every 60 seconds. Preflight compares parsed JSON except three variable time fields and checks no-store. The test covers one successful cached GET /api/status. JSON number encoding, HTTP stacks and instrumentation differ. No TLS, Worker, Vinext middleware, database, history, authentication or external endpoints participate. DB connections are zero by construction. No inference about a live RPC or complete backend migration is warranted.

Windows i5-12400F, one logical processor per server, 256 MiB process commit limit each, below-normal priority. CPU IDs 4 and 6 swap on trial two. Two native paced clients use logical processor pairs 8/9 and 10/11 at normal priority with 512 MiB each. Closed-loop stress retains Node clients on 8 and 10 at below-normal priority. Affinity does not reserve a physical core. Windows scheduling, other processes, shared caches and CPU frequency can affect measurements. Cold time includes launch and polling through the first validated response. Compare steady-state results separately.

## Reproduce on Windows

Use an idle machine with the same CPU layout, Rust 1.99.1, Python 3.10 and Node 24. Run from the repository root. Keep the session awake and signed in. Do not start a second copy on the same machine.

```powershell
pnpm install --frozen-lockfile
python -m venv .wrangler/p42/venv
$python = '.wrangler/p42/venv/Scripts/python.exe'
& $python -m pip install psutil==7.2.2 pywin32==312
pnpm exec tsc -p backend/bench/p42
node node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/bin/esbuild backend/bench/p42/server.ts --bundle --platform=node --outfile=.wrangler/p42/server.cjs
cargo build --manifest-path backend/Cargo.toml --release --locked --example p42 --example p42_paced
& $python backend/bench/p42/run.py pilot
& $python backend/bench/p42/run.py full
& $python backend/bench/p42/report.py <run-directory> --core-hour 0.04 --gib-hour 0.005
```

Each run writes a new ignored backend/evidence/p42-* directory. Create an empty STOP file inside that run directory to terminate the local experiment. Windows Job Objects close the children. Interrupted runs must be kept separate. No rollback or cache invalidation on other environments is needed.

## Interpretation

Full runs rotate synthetic 50, 100 and 200 requests/s three times with 300 s warm-up and 1200 s measurement per pair. These rates have no verified production peak mapping. Closed-loop stress follows at 1, 8 and 32 in flight for 30 s each, then recovery at 100/s for 60 s and uninterrupted soak at 20/s for 86400 s (1,728,000 scheduled per reader). Check minute records for gaps, rising RSS and failure counts. Verify wall duration and request totals. A pause or reboot invalidates continuity.

Percentiles in milliseconds cover successful dispatch through body parsing. Client scheduling lag is separate from HTTP time. Server-Timing excludes network and is implementation-specific. Internal queue delay is not independently instrumented. Requests over 100 ms late or beyond 32 in flight count as generator drops. Reject the whole pair for decision purposes if either side has any drop, error or count mismatch. Cumulative minute percentiles cannot be averaged. CPU seconds use process accounting and sampled RSS can miss peaks.

Illustrative reserved cost per million successes equals (elapsed seconds / 3600) × (core hourly rate + 0.25 × GiB hourly rate) × 1,000,000 / successes. Example USD rates 0.04 and 0.005 are assumptions. For the corrected full run use the generator measurement interval, excluding startup and monitor polling. Equal allocations at equal successful throughput cost the same. Lower RSS alone does not reduce a reserved bill. Excludes client, network, DB, redundancy and engineering. Model actual quotes and migration payback before approval.

Go requires verified normal and peak loads, three valid repetitions at each, at least 20% lower p95 or unit cost consistently, no reliability or permission regression, matched staging transport and a complete soak. Until then hold rollout.

## Corrected Windows pacing

The first full run was stopped during warm-up. After four minutes at 50/s the old clients had skipped 22 and 2 slots. Both lag p95 values exceeded 15 ms. A standalone 5 ms sleep probe measured p95 15.58 ms for Node and 5.30 ms for native Rust. This establishes scheduling jitter. The old counter combined lateness and capacity so the individual missed slots cannot be attributed exactly.

Both readers now receive fixed-rate requests from identical native clients. A dedicated thread waits for absolute monotonic deadlines and a separate Tokio worker performs HTTP. No global timer setting changes. The 100 ms lateness and 32 in-flight cutoffs remain. The late and capacity counters distinguish omissions. The lag histogram covers scheduled deadline to task start, ms covers task start through validation, and scheduledMs covers deadline through validation. No replay of dropped slots. The two processes start independently, so compare whole windows rather than individual request timestamps.

Reject both readers if either fails counts, has outstanding requests, drops or errors, or paced lag exceeds p95 2 ms, p99 5 ms or max 100 ms. Review per-minute continuity separately. The corrected pilot completed 3500 requests per reader across 50/100/200 requests per second without drops or errors. Lag p95 ranged from 0.558 to 0.580 ms. Pilot and historical cost figures use different time accounting from the corrected full run. Do not pool runs or compare open-loop HTTP latency across client versions.

## Original pilot only

Ten-second Windows stress windows after a short ramp, zero HTTP errors. The preliminary 200/s load pair was invalid due to eight unsent TypeScript requests. Pilot cold polling was too coarse to compare. The full runner uses a shorter connection probe and adds minute resource samples.

|Concurrency|Rust req/s|TS req/s|Rust p95 ms|TS p95 ms|
|---:|---:|---:|---:|---:|
|1|6569|7772|0.249|0.208|
|8|12703|13775|0.943|0.981|
|32|19298|18548|2.519|2.645|

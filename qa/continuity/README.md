# QA continuity workers

Windows collection ended on 21 December 2026. The native P4.2 run was explicitly stopped after 140 complete one-minute windows. Its last cumulative record showed 168,000 successes per side and zero soak errors or drops. The interrupted run cannot satisfy the native 24-hour gate.

The separate QA clock uses a SQLite Durable Object per series and no local scheduler. The public control path requires a server-side bearer secret and accepts only /p32 or /p42. POST arms an immutable schedule once. GET pages through slot records. DELETE stops alarms and retains evidence. Use a new object identifier for a new study. Neither Worker has production routes, database credentials or a billing binding.

- P3.2 retains all eight original stations. The additional series uses the original UTC five-minute grid, starting at 2026-12-21 13:09:30 UTC and ending after the last sample at 2026-12-27 15:59:30 UTC. Count 1,763 expected samples. The first edge was SIN. Keep this series separate from the Windows BKK station. Region hints cannot guarantee a physical origin. No missed slots are replayed.
- P4.2 Worker starts at 2026-12-21 13:08:59.680 UTC. One synthetic pair per minute for 1,440 minutes, then a final alarm closes the schedule. Rust/Wasm and TypeScript share a private Worker through a service binding. They validate and render the same fixed snapshot with a controlled age of one second. The caller alternates order and compares canonical JSON after decoding. Times include service calls and JSON decoding with millisecond resolution. Startup, shared isolates and clock resolution can dominate. These are low-rate end-to-end checks. They cannot establish native throughput, CPU time, RSS, cost or sustained load tolerance.

## Verification and collection

From the integration checkout, run the following with the project dependencies installed.

```powershell
rustup target add wasm32-unknown-unknown
cargo build --locked --manifest-path qa/continuity/Cargo.toml --target-dir .wrangler/continuity/target --target wasm32-unknown-unknown --release
node --test qa/continuity/tests/timing.test.mjs
pnpm exec wrangler deploy --dry-run -c qa/continuity/reader.toml
pnpm exec wrangler deploy --dry-run -c qa/continuity/clock.toml
./qa/continuity/collect.ps1
```

The collector reads the existing Windows user-protected credential under .wrangler/continuity/key.xml. It writes p32.json and p42.json locally under the same ignored directory. No collector needs to run during the experiment. The remote records remain in Durable Object storage. Preserve access to the credential. Count missing indexes, failed records, parity mismatches and timing gaps separately. A final empty alarm does not certify a complete series.

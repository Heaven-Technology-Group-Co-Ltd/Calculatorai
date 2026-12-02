# Code Review — Cloudflare Workers Phase 4 (`8920548...HEAD`)

- **Date:** 2026-12-02
- **Fixed point:** `8920548` (`git diff 8920548...HEAD`)
- **Commits:** `9d2c148 chore(cf-phase4): audit env vars and add the deploy runbook`
- **Spec source:** `docs/cloudflare-workers-phase4.md`
- **Standards sources:** `AGENTS.md`, `CLAUDE.md`, `RULE.md`, plus Fowler smell baseline

---

## Standards

### (a) Documented standard violations

1. **Missing `Log.txt` update — Hard violation (if task is considered complete)**
   - **Standard:** `RULE.md` ("Quality Gates" #5: "`Log.txt` updated with what was done.") and `CLAUDE.md` ("Logging Protocol": "Log meaningful progress to `Log.txt` mid-task, not just at the end.").
   - **Where:** Entire diff (`cloudflare.config.ts`, `docs/cloudflare-workers-phase4.md`) — `Log.txt` is not modified.

2. **Commit message format — Judgement call**
   - **Standard:** `RULE.md` ("Commit Hygiene": "Commit message: `<area>: <what changed>` — e.g. `calculator: add scientific function panel`").
   - **Where:** Commit `9d2c148` uses `chore(cf-phase4): audit env vars and add the deploy runbook` (Conventional Commits style rather than `<area>: <what changed>`).

*(Note: `CLAUDE.md` also requires syncing `math-calculator-vault/` (`03-Sessions/`) on task completion, which is absent from this diff if the vault is tracked here. No secrets are committed, so `RULE.md` "Security Baseline" is satisfied.)*

### (b) Baseline smells (judgement calls)

1. **Duplicated Code — `cloudflare.config.ts`**
   ```ts
   +      SUPABASE_URL: bindings.text(process.env.SUPABASE_URL ?? ""),
   +      GOOGLE_CLIENT_ID: bindings.text(process.env.GOOGLE_CLIENT_ID ?? ""),
   +      EMAIL_FROM: bindings.text(process.env.EMAIL_FROM ?? ""),
   +      DISCORD_ADMIN_IDS: bindings.text(process.env.DISCORD_ADMIN_IDS ?? ""),
   +      ADMIN_DISCORD_IDS: bindings.text(process.env.ADMIN_DISCORD_IDS ?? ""),
   ```
   Five consecutive identical `bindings.text(process.env.<NAME> ?? "")` calls. However, `AGENTS.md` ("Prefer explicit over clever") and `RULE.md` ("Don't abstract prematurely") override refactoring this small flat config object.

2. **Mysterious Name (legacy alias) — `cloudflare.config.ts` & `docs/cloudflare-workers-phase4.md`**
   ```ts
   +      DISCORD_ADMIN_IDS: bindings.text(process.env.DISCORD_ADMIN_IDS ?? ""),
   +      ADMIN_DISCORD_IDS: bindings.text(process.env.ADMIN_DISCORD_IDS ?? ""),
   ```
   Two near-identical env var names for the same admin allowlist concept; `docs/cloudflare-workers-phase4.md` (§1, #18) documents that the route unions both, so keeping both here is justified by compatibility.

---

## Spec

### (a) Missing or partial requirements

- **Deploy, secrets, and cutover unexecuted:**
  - Spec: `- **Status:** \`PREPARED\` (env audit + config done; deploy and cutover need Cloudflare auth)`
  - Staging/production deploy, `cf workers secrets` setup, smoke/CORS probes, Stripe webhook creation, and DNS cutover are documented but not run.
- **SMTP health check unresolved:**
  - Spec (§2): `Decision required before claiming "health endpoint passes" (BR-4 verification). Not changed in this phase.`
  - `src/app/api/status/route.ts:97` still uses `net.connect(...)`, which is unsupported on Workers.
- **Var propagation unverified:**
  - Spec (§3): `Not verified: local runs emit \`vars: {}\` in \`dist/client/wrangler.json\` even with \`SUPABASE_URL\` set in the shell, so confirm the uploaded vars with \`cf workers get\` after the first real deploy.`
  - The 5 new `process.env.* ?? ""` bindings in `cloudflare.config.ts` are not yet verified in a deployed bundle.

### (b) Scope creep

- None. Only `cloudflare.config.ts` (5 non-secret var bindings) and `docs/cloudflare-workers-phase4.md` were changed.

### (c) Wrong implementation / doc-vs-code inaccuracies

1. **Env audit omits `SMTP_PORT` and `NEXT_PUBLIC_URL`, includes `.env`-only `SUPABASE_ANON_KEY`:**
   - Spec (§1): `Sources: every \`process.env.<NAME>\` in \`src/\`, \`next.config.ts\`, \`vite.config.ts\`, \`cloudflare.config.ts\`. 27 names.`
   - `SMTP_PORT` (`src/app/api/status/route.ts:97`, `route.test.ts:44,71`) and `NEXT_PUBLIC_URL` (`src/app/api/status/route.test.ts:46`) are in `src/` but missing from the table, while `SUPABASE_ANON_KEY` (row 22, `none (.env only)`) does not appear in any of the listed source files.
2. **`SMTP_FROM` (and `NODE_ENV`, `NEXT_RUNTIME`) marked `V` without `bindings.text()`:**
   - Spec (§1): `Legend: **V** = plain Worker var (\`bindings.text()\` in \`cloudflare.config.ts\`)` and row 15: `| 15 | \`SMTP_FROM\` | V | \`lib/email.ts\` | Fallback for \`EMAIL_FROM\`; can drop |`
   - `SMTP_FROM` is neither in `cloudflare.config.ts` nor in `Required on Workers - vars (7)`; `NODE_ENV` (#3) and `NEXT_RUNTIME` (#4) are also marked `V` despite being bundler/runtime-provided rather than `bindings.text()`.
3. **`NEXTAUTH_URL` still appears in tests:**
   - Spec (§1, row 23): `| 23 | \`NEXTAUTH_URL\` | - | none | Dead since the \`better-auth\` migration |`
   - Still referenced in `src/lib/admin/admin-gate.test.ts:30` (unused in runtime code).

---

**Summary:** Standards: 4 findings (worst: missing `Log.txt` update — hard violation if task is complete); Spec: 6 findings (worst: env audit in `docs/cloudflare-workers-phase4.md` omits `SMTP_PORT`/`NEXT_PUBLIC_URL` and marks `SMTP_FROM` as `V` without `bindings.text()`, plus Phase 4 deploy/cutover and SMTP probe remain unexecuted).

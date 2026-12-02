# Phase 4 (BR-4) - Cloudflare Workers deploy & cutover

- **Status:** `PREPARED` (env audit + config done; deploy and cutover need Cloudflare auth)
- **Date:** 2026-12-02
- **Branch:** `chore/cloudflare-vinext`
- **Prerequisite:** Phase 3 `DONE` (see `docs/cloudflare-workers-phase3.md`)

---

## 1. Env var audit

Sources: every `process.env.<NAME>` in `src/`, `next.config.ts`, `vite.config.ts`,
`cloudflare.config.ts`. 27 names. Paths are unresolved (`src/...` = either entrypoint).

Legend: **V** = plain Worker var (`bindings.text()` in `cloudflare.config.ts`),
**S** = Worker secret (`cf workers secrets`), **-** = not set on Workers.

| # | Name | Type | Used by | Notes |
|---|---|---|---|---|
| 1 | `NEXT_PUBLIC_APP_URL` | V | `lib/auth.ts`, `lib/email.ts`, auth routes, `payments/create-checkout-session` | Already bound to `https://calculatorai.click`. Also `better-auth` `baseURL` and email link host |
| 2 | `TRUSTED_IP_HEADER` | V | `lib/client-ip.ts` | Already bound to `cf-connecting-ip` |
| 3 | `NODE_ENV` | V | `proxy.ts`, `lib/auth.ts`, `lib/client-ip.ts`, `session-cookie.ts`, `users/[id]/impersonate` | Set by the bundler |
| 4 | `NEXT_RUNTIME` | V | `instrumentation.ts` | Runtime-provided |
| 5 | `SUPABASE_URL` | V | `lib/supabase-client.ts`, `lib/seed-admin.ts` | |
| 6 | `SUPABASE_SERVICE_ROLE_KEY` | S | `lib/supabase-client.ts`, `lib/seed-admin.ts` | RLS bypass |
| 7 | `STRIPE_SECRET_KEY` | S | `lib/stripe.ts` | |
| 8 | `STRIPE_WEBHOOK_SECRET` | S | `payments/webhook/route.ts` | **New endpoint = new signing secret** |
| 9 | `BETTER_AUTH_SECRET` | S | `lib/auth.ts` | Preferred over `NEXTAUTH_SECRET` |
| 10 | `NEXTAUTH_SECRET` | S | `lib/auth.ts` | Fallback only; keep during transition |
| 11 | `GOOGLE_CLIENT_ID` | V | `lib/auth.ts` | Public by design |
| 12 | `GOOGLE_CLIENT_SECRET` | S | `lib/auth.ts` | |
| 13 | `EMAIL_API_KEY` | S | `lib/email.ts` | Resend |
| 14 | `EMAIL_FROM` | V | `lib/email.ts` | Verified sender |
| 15 | `SMTP_FROM` | V | `lib/email.ts` | Fallback for `EMAIL_FROM`; can drop |
| 16 | `ADMIN_API_SHARED_SECRET` | S | `lib/admin/hmac.ts`, `admin/control/route.ts` | Fail-closed |
| 17 | `DISCORD_ADMIN_IDS` | V | `admin/control/route.ts` | Allowlist for `/api/admin/control` |
| 18 | `ADMIN_DISCORD_IDS` | V | `admin/control/route.ts`, `admin/hmac.test.ts` | **Set both** - the route unions `DISCORD_ADMIN_IDS,ADMIN_DISCORD_IDS` |
| 19 | `DISCORD_ADMIN_WEBHOOK_URL` | S | `lib/admin/log-dispatcher.ts` | Degrades to console when unset |
| 20 | `HOSTNAME` | - | `log-dispatcher.ts` | Footer only; falls back to `"local"` |
| 21 | `VERCEL_URL` | - | `log-dispatcher.ts` | Footer only; falls back to `"local"` |
| 22 | `SUPABASE_ANON_KEY` | - | none (`.env` only) | Present locally, unread; not needed on Workers |
| 23 | `NEXTAUTH_URL` | - | none | Dead since the `better-auth` migration |
| 24 | `SEED_ADMIN_EMAIL` | - | `lib/seed-admin.ts` | CLI only (`node seed-admin`) |
| 25 | `SEED_ADMIN_PASSWORD` | - | `lib/seed-admin.ts` | CLI only |
| 26 | `SMTP_HOST` | - | `api/status/route.ts` | See §2 |
| 27 | `DISCORD_BOT_TOKEN` | - | `api/status/route.test.ts` only | Test asserts absence; not a Worker var |

Required on Workers - vars (7): `NEXT_PUBLIC_APP_URL`, `TRUSTED_IP_HEADER`, `SUPABASE_URL`,
`GOOGLE_CLIENT_ID`, `EMAIL_FROM`, `DISCORD_ADMIN_IDS`, `ADMIN_DISCORD_IDS`.
Required secrets (9): `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`,
`EMAIL_API_KEY`, `ADMIN_API_SHARED_SECRET`, `DISCORD_ADMIN_WEBHOOK_URL`,
plus `NEXTAUTH_SECRET` until `BETTER_AUTH_SECRET` is confirmed live.

---

## 2. SMTP is broken on Workers (open item)

`api/status/route.ts` imports `net` and TCP-connects to `SMTP_HOST:SMTP_PORT` to
report the `smtp` service. Workers has no raw TCP; `nodejs_compat` does not provide it.
`/api/status` cannot report `smtp: ok` on Workers regardless of vars.

Two options for the cutover:
1. Replace the probe with a Resend reachability check (`HEAD https://api.resend.com`) and
   keep the `smtp` key so `health_checks` rows and the status page stay stable.
2. Leave it; `/api/status` reports `smtp: error`. Acceptable if the status page hides it.

Decision required before claiming "health endpoint passes" (BR-4 verification). Not
changed in this phase.

---

## 3. Deploy

One-time setup:

```bash
cf auth login                       # or export CLOUDFLARE_API_TOKEN (Workers:Edit + Zone v2)
cf auth whoami
cf workers secrets update BETTER_AUTH_SECRET --worker calculatorai --type secret_text   # repeat per secret
```

Secrets must exist **before** the first version is promoted; the Worker reads them at
request time, so order only affects the first smoke test, not the deploy.

Staging first (no domain binding applies, per Phase 3 note):

```bash
pnpm verify:vinext
pnpm exec vinext-cloudflare previews deploy --preview-name staging
```

Production:

```bash
pnpm exec vinext-cloudflare deploy --dry-run        # validates config, no upload
pnpm deploy:vinext                                  # uploads + promotes to 100%
```

Vars go in `cloudflare.config.ts` (`bindings.text(...)`), never in the CLI - the CLI
secrets command sets secrets only. The five non-secret vars not yet bound
(`SUPABASE_URL`, `GOOGLE_CLIENT_ID`, `EMAIL_FROM`, `DISCORD_ADMIN_IDS`,
`ADMIN_DISCORD_IDS`) now read from the shell env at deploy time, so the deploy shell
must export them. Do not put secrets in `bindings.text()`: the generated
`wrangler.json` ships `vars` in the bundle output.

Not verified: local runs emit `vars: {}` in `dist/client/wrangler.json` even with
`SUPABASE_URL` set in the shell, so confirm the uploaded vars with
`cf workers get` after the first real deploy. The domain-bound Worker is the test
of record.

---

## 4. Cutover sequence (BR-4 Verification & Rollback)

Order matters: the Stripe endpoint must be live **before** the old one closes.

1. Deploy with the domain bound (`cloudflare.config.ts` already lists `calculatorai.click`).
   Cloudflare route + certificate provision can take minutes; check `cf workers deployments`.
2. Smoke on the Worker hostname **before** DNS/Traffic moves:
   ```bash
   curl -s https://calculatorai.<subdomain>.workers.dev/api/health
   curl -s -o /dev/null -w '%{http_code}\n' https://calculatorai.<subdomain>.workers.dev/api/status
   curl -i -X OPTIONS -H 'Origin: http://tauri.localhost' https://calculatorai.<subdomain>.workers.dev/api/history
   curl -i -X OPTIONS -H 'Origin: https://tauri.localhost' https://calculatorai.<subdomain>.workers.dev/api/history
   curl -i -X OPTIONS -H 'Origin: tauri://localhost' https://calculatorai.<subdomain>.workers.dev/api/history
   curl -i -X OPTIONS -H 'Origin: https://evil.example' https://calculatorai.<subdomain>.workers.dev/api/history
   ```
   Expected for the first three: `Access-Control-Allow-Origin` echoed. Fourth: no CORS headers.
   **Blocked:** `fix/desktop-cors` (`2f040fa`, touches only `src/proxy.ts` + `src/proxy.test.ts`)
   is not on this branch, so there is no CORS layer and all four probes return no CORS
   headers. Rebase it onto `chore/cloudflare-vinext` and rerun `pnpm verify:vinext` first.
3. Login / signup / verify / reset / admin dashboard / impersonation manual pass.
4. Stripe: create a **new** webhook endpoint pointing at
   `https://calculatorai.click/api/payments/webhook`, subscribe to the same events,
   send a signed test event, confirm `200` in the Stripe dashboard. Keep the Netlify
   endpoint active until this succeeds.
5. Test-mode checkout end to end.
6. Switch `calculatorai.click` to the Worker (Cloudflare custom domain in
   `cloudflare.config.ts` is the route; the DNS record must be proxied/unproxied per the
   Cloudflare dashboard prompt). Keep the Netlify site deployed and untouched.
7. Re-run step 2 against `https://calculatorai.click`.
8. Only then disable the Netlify Stripe endpoint.

Rollback: revert the DNS record / custom-domain binding back to Netlify. No redeploy
needed; the Netlify site is unchanged throughout.

---

## 5. Open items carried from Phase 3

| Item | Owner | Blocks |
|---|---|---|
| `smtp` status probe on Workers (§2) | decision | BR-4 "health endpoint" gate |
| `fix/desktop-cors` (PR #12) rebase | separate PR | CORS probes, Tauri shell |
| Branch protection / required check for `verify-cloudflare` | repo admin | merge gate |
| Real Netlify runtime env verification (`TRUSTED_IP_HEADER`) | ops | falling back to Netlify |
| `instrumentation.ts` error catcher dormant on Workers | Phase 5+ | production alerting parity |

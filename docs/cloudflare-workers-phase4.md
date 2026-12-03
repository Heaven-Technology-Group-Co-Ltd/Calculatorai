# Phase 4 (BR-4) - Cloudflare Workers deploy & cutover

- **Status:** `PREPARED` (env audit + config + runbook done; no deploy has run)
- **Date:** 2026-12-02
- **Branch:** `chore/cloudflare-vinext`
- **Prerequisite:** Phase 3 `DONE` (see `docs/cloudflare-workers-phase3.md`)

---

## 1. Env var audit

Sources: every `process.env.<NAME>` in `src/`, `next.config.ts`, `vite.config.ts`,
`cloudflare.config.ts`.

Legend: **V** = plain Worker var (`bindings.text()` in `cloudflare.config.ts`),
**S** = Worker secret (`cf workers secrets`), **R** = supplied by the runtime or
bundler, **-** = not set on Workers.

| # | Name | Type | Used by | Notes |
|---|---|---|---|---|
| 1 | `NEXT_PUBLIC_APP_URL` | V | `lib/auth.ts`, `lib/email.ts`, auth routes, `payments/create-checkout-session` | Default `https://calculatorai.click`; the shell overrides it for Preview builds. Also `better-auth` `baseURL` and the email link host |
| 2 | `TRUSTED_IP_HEADER` | V | `lib/client-ip.ts` | Bound to `cf-connecting-ip` |
| 3 | `NODE_ENV` | R | `proxy.ts`, `lib/auth.ts`, `lib/client-ip.ts`, `session-cookie.ts`, `users/[id]/impersonate` | Set by the bundler |
| 4 | `NEXT_RUNTIME` | R | `instrumentation.ts` | Runtime-provided |
| 5 | `SUPABASE_URL` | V | `lib/supabase-client.ts`, `lib/seed-admin.ts` | Required (preflight) |
| 6 | `SUPABASE_SERVICE_ROLE_KEY` | S | `lib/supabase-client.ts`, `lib/seed-admin.ts` | RLS bypass |
| 7 | `STRIPE_SECRET_KEY` | S | `lib/stripe.ts` | |
| 8 | `STRIPE_WEBHOOK_SECRET` | S | `payments/webhook/route.ts` | **New endpoint = new signing secret** |
| 9 | `BETTER_AUTH_SECRET` | S | `lib/auth.ts` | Preferred over `NEXTAUTH_SECRET` |
| 10 | `NEXTAUTH_SECRET` | S | `lib/auth.ts` | Fallback only; keep during transition |
| 11 | `GOOGLE_CLIENT_ID` | V | `lib/auth.ts` | Required (preflight) |
| 12 | `GOOGLE_CLIENT_SECRET` | S | `lib/auth.ts` | |
| 13 | `EMAIL_API_KEY` | S | `lib/email.ts` | Resend |
| 14 | `EMAIL_FROM` | V | `lib/email.ts` | Required (preflight) |
| 15 | `SMTP_FROM` | V | `lib/email.ts` | Fallback for `EMAIL_FROM`; can drop |
| 16 | `ADMIN_API_SHARED_SECRET` | S | `lib/admin/hmac.ts`, `admin/control/route.ts` | Fail-closed |
| 17 | `DISCORD_ADMIN_IDS` | V | `admin/control/route.ts` | Required (preflight) |
| 18 | `ADMIN_DISCORD_IDS` | V | `admin/control/route.ts`, `admin/hmac.test.ts` | Required (preflight). The route unions `DISCORD_ADMIN_IDS,ADMIN_DISCORD_IDS` |
| 19 | `DISCORD_ADMIN_WEBHOOK_URL` | S | `lib/admin/log-dispatcher.ts` | Degrades to console when unset |
| 20 | `HOSTNAME` | - | `log-dispatcher.ts` | Footer only; falls back to `"local"` |
| 21 | `VERCEL_URL` | - | `log-dispatcher.ts` | Footer only; falls back to `"local"` |
| 22 | `SUPABASE_ANON_KEY` | - | none (`.env` only) | Present locally, unread; not needed on Workers |
| 23 | `NEXTAUTH_URL` | - | none | Dead since the `better-auth` migration |
| 24 | `SEED_ADMIN_EMAIL` | - | `lib/seed-admin.ts` | CLI only (`node seed-admin`) |
| 25 | `SEED_ADMIN_PASSWORD` | - | `lib/seed-admin.ts` | CLI only |
| 26 | `SMTP_HOST` | - | `api/status/route.ts` | See §2 |
| 27 | `SMTP_PORT` | - | `api/status/route.ts` | See §2 |
| 28 | `NEXT_PUBLIC_URL` | - | `api/status/route.test.ts` only | Referenced in a comment as the old name; not read at runtime |
| 29 | `DISCORD_BOT_TOKEN` | - | `api/status/route.test.ts` only | Test asserts absence; not a Worker var |

Note: 29 names appear across source and tests. `NEXT_PUBLIC_URL` and `SMTP_PORT`
were missing from the first pass of this audit; neither changes the required list.

Required on Workers - vars (7): `NEXT_PUBLIC_APP_URL`, `TRUSTED_IP_HEADER`, `SUPABASE_URL`,
`GOOGLE_CLIENT_ID`, `EMAIL_FROM`, `DISCORD_ADMIN_IDS`, `ADMIN_DISCORD_IDS`.
Required secrets (9): `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`,
`EMAIL_API_KEY`, `ADMIN_API_SHARED_SECRET`, `DISCORD_ADMIN_WEBHOOK_URL`,
plus `NEXTAUTH_SECRET` until `BETTER_AUTH_SECRET` is confirmed live.

`cloudflare.config.ts` rejects an empty value for the five shell-supplied vars when
`VINEXT_DEPLOY_CHECK=1` (see §3). The values are never printed.

---

## 2. SMTP status probe on Workers (open item)

`api/status/route.ts` calls `net.connect(SMTP_HOST, SMTP_PORT)` for the `smtp` service.
On Workers the `node:net` module resolves to the unenv polyfill
(`@cloudflare/unenv-preset` -> `unenv/dist/runtime/node/net.mjs`), which exports
`connect` as `notImplemented("net.connect")`. Workers *does* expose outbound TCP through
`cloudflare:sockets` (`connect()`), so raw TCP exists; the Node `net` API is the part that
is missing. Port 25 is also blocked by default.

Either way the current probe cannot work: it uses the unimplemented `net.connect`, and an
SMTP port would be blocked even if it did. Two options for the cutover:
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
```

Secrets: prefer one file over nine single-secret calls.

```bash
# worker secrets (production)
cf workers secrets update BETTER_AUTH_SECRET --worker calculatorai --type secret_text
# ...repeat for each name in the required-secrets list
```

`cf previews deploy --secrets-file <path>` attaches Preview-scoped secrets, so Preview does
not inherit the production set (§4).

Export the five non-secret vars plus `VINEXT_DEPLOY_CHECK=1` in the deploy shell. Vars are
bound via `bindings.text()`, which reads the shell env.

Smoke deploy (no domain, nothing promoted at 100% until it is checked):

```bash
pnpm verify:vinext
VINEXT_DEPLOY_CHECK=1 pnpm exec vinext-cloudflare deploy --dry-run
# staging: Preview, so the smoke target is a separate alias with its own secrets
VINEXT_DEPLOY_CHECK=1 pnpm exec vinext-cloudflare previews deploy --preview-name staging
```

`cloudflare.config.ts` no longer binds `domains`. Smoke and Preview deploys cannot
re-point `calculatorai.click`; only the cutover deploy in §4 sets `CUTOVER_DOMAIN`.

Do not put secrets in `bindings.text()`: the generated `wrangler.json` ships `vars` in the
bundle output.

Not verified: local runs still emit `vars: {}` in `dist/client/wrangler.json` even with
`SUPABASE_URL` set in the shell, so confirm uploaded vars with `cf workers get` after the
first deploy. The staging Preview is the test of record.

---

## 4. Preview parity

A Preview carries its own vars, secrets, and bindings, so production secrets are not
available there. To smoke-test auth and email on a Preview:

1. Upload Preview secrets with `cf previews deploy --secrets-file preview.env` (same names
   as production, values from a test/subset account).
2. Set `NEXT_PUBLIC_APP_URL=https://<preview-alias>.workers.dev` in the deploy shell so
   `better-auth` `baseURL` and the Resend sender host point at the Preview, and register
   that URL as a Google OAuth redirect.
3. Verify login, a password reset email, and a Stripe test checkout on the Preview.
4. Only after those pass, treat the smoke result as a gate for production.

A Preview tested with `NEXT_PUBLIC_APP_URL=https://calculatorai.click` exercises the
production auth/email wiring and does not prove Preview parity.

---

## 5. Cutover sequence (BR-4 Verification & Rollback)

1. After the Preview smoke in §4 passes, deploy to the real Worker (no domain bound):
   ```bash
   VINEXT_DEPLOY_CHECK=1 pnpm exec vinext-cloudflare deploy
   ```
   Check `cf workers deployments` and confirm the version is serving at the
   `workers.dev` alias.
2. Smoke on the `workers.dev` alias (not the domain yet):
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
6. **Cutover**: the deploy that binds the domain. Both the shell var and the config
   change travel together:
   ```bash
   VINEXT_DEPLOY_CHECK=1 CUTOVER_DOMAIN=calculatorai.click pnpm exec vinext-cloudflare deploy
   ```
   Cloudflare attaches the custom domain to the Worker and re-points the DNS record.
   `workers.dev` remains a fallback alias. Keep the Netlify site deployed and untouched.
7. Re-run step 2 against `https://calculatorai.click`.
8. Only then disable the Netlify Stripe endpoint.

Rollback: `cf workers triggers deploy` with an empty routes/domains set (or delete the
custom domain from the Worker in the dashboard) to detach it, then confirm
`calculatorai.click` resolves to Netlify again. Netlify stays reachable throughout; no
redeploy is required.

Note: the first `deploy` in step 1 uploads and serves a version at the `workers.dev`
alias. That alias is a separate hostname; production traffic does not touch it until the
domain is attached in step 6.

---

## 6. Open items carried from Phase 3

| Item | Owner | Blocks |
|---|---|---|
| `smtp` status probe on Workers (§2) | decision | BR-4 "health endpoint" gate |
| `fix/desktop-cors` (PR #12) rebase | separate PR | CORS probes, Tauri shell |
| Branch protection / required check for `verify-cloudflare` | repo admin | merge gate |
| Real Netlify runtime env verification (`TRUSTED_IP_HEADER`) | ops | falling back to Netlify |
| `instrumentation.ts` error catcher dormant on Workers | Phase 5+ | production alerting parity |

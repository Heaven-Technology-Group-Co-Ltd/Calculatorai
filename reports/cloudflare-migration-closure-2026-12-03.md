# Cloudflare Workers migration — closure summary

- **Date:** 2026-12-03
- **Repo:** `Calculatorai` (`main` @ `48b9296`)
- **Scope:** BR-1 … BR-4 of `docs/cloudflare-workers-migration-br.md`
- **Production:** `https://calculatorai.click` served by Cloudflare Worker `calculatorai`

---

## 1. Done

### Phase 1 — Email transport (BR-1)
Replaced `nodemailer` SMTP with the Resend HTTP API in the register and
forgot-password routes. Merged as PR #13.

### Phase 2 — Auth rewrite (BR-2)
Replaced `next-auth` v4 with `better-auth`: Supabase adapter, `ba_sessions`
table, admin plugin, impersonation, ban-driven session revocation, and the
catch-all route. Sessions are read through the adapter, and the cookie name
stays in `src/lib/session-cookie.ts`.

### Phase 3 — vinext build (BR-3)
`vinext init --platform=cloudflare`, ESM package, `vite.config.ts` with the
`cloudflare()` environment, `wrangler.production.toml` / `wrangler.staging.toml`,
and the `src/proxy.ts` Tauri CORS allowlist carried onto the Worker.

### Phase 4 — Deploy and cutover (BR-4)
Merged as PR #14, documentation corrected in PR #15.

| Item | Result |
|---|---|
| Worker deploy | `cv` versions `586e7046`, `a487b9e5`, `b47f6a9c`, `51d1baf0` |
| Custom domain | `calculatorai.click` attached to Worker `calculatorai`; `workers.dev` disabled |
| Health / status | `/api/health` 200; `/api/status` 200, all services `ok`, overall `operational` |
| Pages | `/`, `/login`, `/signup`, `/status`, `/purchase` → 200 |
| CORS | 4/4 — three Tauri origins echoed, unknown origin refused |
| Stripe webhook | delivered `payment_intent.succeeded`, `pending_webhooks=0` |
| Google sign-in | working after the team fixed the OAuth state handling |
| Gate | `pnpm verify:vinext` — 315 tests / 75 files, build ok |

Deploy command in use:

```pwsh
$env:CF_WORKER_CONFIG='wrangler.production.toml'
pnpm build:vinext
pnpm wrangler deploy --config dist/server/wrangler.json
```

---

## 2. Fixed

| Issue | Root cause | Fix |
|---|---|---|
| Stripe webhook rejected every delivery (`400 Invalid signature`) | `stripe.webhooks.constructEvent` uses synchronous HMAC; Workers only has SubtleCrypto | switched to `constructEventAsync`; `route.test.ts` mocks updated |
| `@vinext/cloudflare deploy` could not read the build output | Vinext does not emit the Cloudflare Build Output config the CLI expects | deploy through `wrangler` against `dist/server/wrangler.json` |
| Tauri origins got no CORS headers on the Worker | the allowlist lived only on `fix/desktop-cors`, which was unmerged | block re-applied to `src/proxy.ts` |
| Google OAuth `state_mismatch` | OAuth state handling across the Worker origin | fixed by the team; issue recorded in `docs/issues/google-oauth-state-mismatch.md` |
| `process.uptime()` reported 0 on Workers → false "Next.js outage" | Workers does not implement a process uptime | runtime check tolerates 0 |
| Resend plugin not loaded in production | `dash()` missing from the plugin list | `dash()` added; reads `BETTER_AUTH_API_KEY` from the Worker secret |

Corrections to earlier reports (PR #15):

- The Discord admin allowlist **was** configured. `DISCORD_ADMIN_IDS`,
  `ADMIN_DISCORD_IDS`, and `ADMIN_API_SHARED_SECRET` are on Worker `calculatorai`.
- There was **never** a legacy Netlify Stripe endpoint to disable.

---

## 3. Remaining

| Item | Detail | Owner |
|---|---|---|
| Email deliverability | Resend sending domain is `partially_failed`: CNAME `send.calculatorai.click` → `send.forge.rmta.net` does not resolve. Apex has no SPF TXT and no `_dmarc` TXT. DKIM and the `rsend` CNAME are verified. | DNS owner |
| Real email send | No email has been sent to a real recipient since the Resend switch. | after the DNS fix |
| Checkout with a test card | Session creation and PaymentIntent confirmation verified through the Stripe API; the browser redirect-back flow is unexercised. | product |
| `dash()` API key rejected | `/api/auth/dash/config` returns `Invalid API key`; the Worker secret is present, the key value or project binding is wrong. | whoever owns the Better Auth dashboard |
| `smtp` status key | The status page reports Resend reachability under the legacy `smtp` key for compatibility. | follow-up |
| Supabase backups | The plan in use has no automatic backups. | ops |
| Workers CPU / subrequest headroom | Not yet measured against real traffic; analytics routes fan out to Supabase. | ops |

---

## 4. Branch and PR state

- `main` @ `48b9296`
- PR #14 (Phase 1–4, 25 commits, 84 files) — MERGED
- PR #15 (documentation corrections) — MERGED
- PR #12 `fix/desktop-cors` — OPEN, content already in `main`; close it when convenient
- PR #11 `tauri-app` — OPEN, separate work per BR-5
- `agent-scan-2b71` — untracked remote branch with no PR
- `tauri-app` working copy is parked in `stash@{0}`
- `.claude/` and `desktop/` are untracked in the working tree

---

## 5. Rollback

Detach the `calculatorai.click` custom domain from Worker `calculatorai`. DNS returns to
Netlify, which has not been modified.

# BR — Phase 4: Cloudflare Workers deploy & production cutover

- **Status:** `DONE` (deployed + verified on `calculatorai.click`, Stripe webhook delivery confirmed)
- **Date:** 2026-12-02
- **Repo:** `Calculatorai-cf-p2`, branch `chore/cloudflare-vinext`
- **Source BR:** `Calculatorai/docs/cloudflare-workers-migration-br.md` §BR-4
- **Prerequisite:** Phase 3 `DONE` (`docs/cloudflare-workers-phase3.md`)
- **Runbook:** `docs/cloudflare-workers-phase4.md`
- **Outcome report:** `reports/cloudflare-phase4-cutover-2026-12-02.md`

---

## 1. Scope

This BR covers BR-4 only: deploy the vinext Worker to Cloudflare and move
`calculatorai.click` traffic from Netlify to the Worker.

Out of scope (unchanged from the source BR): `discord-bot` (D4), desktop CORS PR
(#11/#12) as its own merge, design-system or feature work.

---

## 2. Requirements and status

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P4-1 | Audit the env vars and split them into Worker `vars` (non-secrets) and Worker secrets | **DONE** | §1 table in `cloudflare-workers-phase4.md`; required vars 7, secrets 9 |
| P4-2 | Deploy the Worker with the deploy gate enabled (`VINEXT_DEPLOY_CHECK=1`) | **DONE** | version `586e7046-3ac2-498f-aa2b-cfd6ccd4aa79` |
| P4-3 | Bind the custom domain `calculatorai.click`; keep Netlify untouched as fallback | **DONE** | custom domain attached during the upload; Netlify site not modified |
| P4-4 | Add a Worker Stripe webhook endpoint and verify a signed test event before disabling the Netlify endpoint | **DONE** | endpoint `we_1Tdpq53WUmkn0k1jWg5HEmEA` (`checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`); it is the only test-mode endpoint, so nothing legacy remained to disable; `STRIPE_WEBHOOK_SECRET` present on the Worker; `payment_intent.succeeded` delivered with `pending_webhooks=0` |
| P4-5 | Health endpoint, login, Stripe test checkout, webhook delivery, CORS probes on `https://calculatorai.click` | **DONE** | health 200, pages 200, CORS 4/4, test-mode checkout session created, webhook delivered; see §4 |
| P4-6 | Rollback is a routing change only (detach the custom domain) | **DONE (documented)** | `cloudflare-workers-phase4.md` §5 rollback step |

---

## 3. Deviations from the source BR

1. **Deploy command.** `npx @vinext/cloudflare deploy` / `pnpm deploy:vinext` fails with
   `Could not read the generated Cloudflare Build Output config.` (root cause in
   `docs/cloudflare-workers-deploy-incident.md`). The deploy uses
   `pnpm wrangler deploy --config dist/server/wrangler.json` instead, with
   `CF_WORKER_CONFIG=wrangler.production.toml` for the production build.
2. **No `wrangler` config commit.** `wrangler.production.toml` and `wrangler.staging.toml`
   live in the working tree; whether they get committed is a separate decision.
3. **CORS landed in Phase 4.** `fix/desktop-cors` (`2f040fa`) was not merged, so the
   Tauri allowlist block was re-applied to `src/proxy.ts` in this phase to satisfy
   P4-5. The branch commit is still the merge source of record for that fix.
4. **Webhook verification made async.** Workers has no synchronous HMAC over `node:crypto`,
   so `stripe.webhooks.constructEvent` threw `SubtleCryptoProvider cannot be used in a
   synchronous context` and every delivery failed with `400 Invalid signature`. The route
   now uses `constructEventAsync`, and `route.test.ts` mocks that method.

---

## 4. Verification record

| Check | Result |
|---|---|
| `pnpm verify:vinext` (type-check, 75 files / 314 tests, production build) | pass |
| `cf auth whoami` | `authenticated: true` |
| Production build vars in `dist/server/wrangler.json` | `EMAIL_FROM`, `TRUSTED_IP_HEADER`, `NEXT_PUBLIC_APP_URL` only; no secrets |
| `GET /api/health` | 200 |
| `GET /api/status` | 200, all four services `ok`, overall `operational` |
| `/`, `/login`, `/signup`, `/status`, `/purchase` | 200 |
| CORS `OPTIONS` `/api/history` — `http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost` | 204 + origin echoed |
| CORS `OPTIONS` — `https://evil.example` | 204, no CORS headers |
| Stripe test-mode checkout session via `/api/payments/create-checkout-session` | 200, `cs_test_…` returned; session retrievable and expirable from the Stripe API |
| Stripe webhook signatures | unsigned POST → 400; signed with the wrong secret → 400; Stripe test event `payment_intent.succeeded` → delivered, `pending_webhooks=0` |
| Google login on production | session visible (reported in `reports/cloudflare-production-migration-2026-12-02.md`) |

### 4.1 Webhook verification failures (found and fixed during verification)

First signed delivery logged
`[Webhook] Signature verification failed: SubtleCryptoProvider cannot be used in a synchronous context.`
on the Worker. The route called the synchronous `constructEvent`. Switching to
`constructEventAsync` fixed it: version `b47f6a9c-f0cd-4747-b355-b9588fe1c54b`, after which the
same test event was delivered with no pending webhooks.

---

## 5. Open items

Closed on 2026-12-03:

| Item | Resolution |
|---|---|
| Old Netlify Stripe endpoint | No legacy endpoint exists. Stripe test mode has exactly one endpoint, `we_1Tdpq53WUmkn0k1jWg5HEmEA` → `https://calculatorai.click/api/payments/webhook`. |
| Discord admin allowlist | `DISCORD_ADMIN_IDS`, `ADMIN_DISCORD_IDS`, `ADMIN_API_SHARED_SECRET` are all present on Worker `calculatorai` (verified with `wrangler secret list`). |

Still open:

| Item | Blocks |
|---|---|
| Browser checkout with a real test card (session creation verified via API; no card was entered) | P4-5 completeness |
| Resend sending domain: `send.calculatorai.click` CNAME is `partially_failed`, and there is no SPF or DMARC TXT on the apex | email deliverability risk (BR §4) |
| `smtp` status probe on Workers | replaced by the Resend reachability check, key kept for compatibility |
| Supabase automatic backups | ops |
| `.env`-only secrets for `BETTER_AUTH_SECRET` (falls back to `NEXTAUTH_SECRET`) | hardening |

---

## 6. Rollback

Detach the custom domain from the Worker (`cf workers triggers deploy` with an empty
routes/domains set, or remove it in the dashboard). `calculatorai.click` resolves back to
Netlify; nothing is redeployed.

# Phase 4 — Cloudflare Workers cutover: execution report

- **Date:** 2026-12-02
- **Repo:** `Calculatorai-cf-p2`, branch `chore/cloudflare-vinext`
- **BR:** `docs/cloudflare-workers-phase4-br.md`
- **Runbook:** `docs/cloudflare-workers-phase4.md`

## What was done

1. Read the 27-name env audit in `docs/cloudflare-workers-phase4.md` §1 and confirmed
   Cloudflare auth (`cf auth whoami` → `authenticated: true`, `fzaza555gg@gmail.com`).
2. Ran the gate: `pnpm verify:vinext` — type-check clean, 75 test files / 314 tests
   pass, production build completes.
3. `pnpm deploy:vinext` failed with `Could not read the generated Cloudflare Build
   Output config.` as documented in `docs/cloudflare-workers-deploy-incident.md`. Used
   Wrangler directly instead.
4. Built for production with `CF_WORKER_CONFIG=wrangler.production.toml` and confirmed
   the generated `dist/server/wrangler.json` carries only the three non-secret vars.
5. Deployed `calculatorai` (version `586e7046-…`). The existing Worker already holds the
   production secrets; the upload kept them.
6. CORS probes on the first deploy returned no CORS headers for any origin, because the
   Tauri allowlist block is only on `fix/desktop-cors` (`2f040fa`), not on this branch.
   Re-applied that block to `src/proxy.ts`, re-ran type-check and tests (still 314 pass),
   rebuilt, and redeployed (version `a487b9e5-9bf8-4d83-bddd-970ea5ade12f`).
7. Probed the live domain.

## Verification (live, `https://calculatorai.click`)

| Check | Result |
|---|---|
| `GET /api/health` | 200 |
| `GET /api/status` | 200; supabase/stripe/smtp/nextjs all `ok`; overall `operational` |
| `/`, `/login`, `/signup`, `/status`, `/purchase` | 200 |
| `OPTIONS /api/history` `Origin: http://tauri.localhost` | 204, `Access-Control-Allow-Origin: http://tauri.localhost` |
| `OPTIONS` `Origin: https://tauri.localhost` | 204, echoed |
| `OPTIONS` `Origin: tauri://localhost` | 204, echoed |
| `OPTIONS` `Origin: https://evil.example` | 204, no CORS headers |

## Not done

- Browser checkout with a real test card: the session was created and verified via the
  Stripe API, but no card was entered, so the redirect-back flow is unexercised.
- No real email send. The Resend sending domain is `partially_failed`: the `send` CNAME
  points at `send.forge.rmta.net`, which does not resolve, and the apex has no SPF or
  DMARC TXT record.

## Corrected on 2026-12-03

Two statements in the first version of this report were wrong and were checked against the
live account:

- **No legacy Netlify Stripe endpoint exists.** Stripe test mode has exactly one endpoint,
  `we_1Tdpq53WUmkn0k1jWg5HEmEA`, pointing at the Worker. Nothing needed disabling.
- **The Discord admin allowlist is configured.** `DISCORD_ADMIN_IDS`, `ADMIN_DISCORD_IDS`,
  and `ADMIN_API_SHARED_SECRET` are all present on Worker `calculatorai`; the earlier claim
  came from reading a local `.env` instead of `wrangler secret list`.

## Stripe webhook (completed after the first report)

1. Confirmed the endpoint in test mode: `we_1Tdpq53WUmkn0k1jWg5HEmEA` →
   `https://calculatorai.click/api/payments/webhook`, events `checkout.session.completed`,
   `payment_intent.succeeded`, `payment_intent.payment_failed`.
2. `STRIPE_WEBHOOK_SECRET` is present on the Worker.
3. Created and verified a test-mode checkout session
   (`/api/payments/create-checkout-session` → 200, `cs_test_…`).
4. A confirmed `pm_card_visa` PaymentIntent produced `payment_intent.succeeded`. The first
   delivery failed: `[Webhook] Signature verification failed: SubtleCryptoProvider cannot
   be used in a synchronous context.`
5. Root cause: `stripe.webhooks.constructEvent` uses sync HMAC, which Workers lacks. Fixed by
   switching to `constructEventAsync` and updating `route.test.ts` mocks (8 tests pass; full
   suite 75 files / 314 tests pass).
6. Redeployed as `b47f6a9c-f0cd-4747-b355-b9588fe1c54b`; the next `payment_intent.succeeded`
   was delivered with `pending_webhooks=0`.

## Rollback

Remove the `calculatorai.click` custom domain from the Worker; DNS falls back to Netlify
with no redeploy.

## Notes for the next session

- `pnpm deploy:vinext` is still broken; use
  `CF_WORKER_CONFIG=wrangler.production.toml pnpm build:vinext && pnpm wrangler deploy --config dist/server/wrangler.json`.
- `BETTER_AUTH_SECRET` is absent from the Worker; `lib/auth.ts` falls back to
  `NEXTAUTH_SECRET`, so sessions work, but the secret should be set explicitly.

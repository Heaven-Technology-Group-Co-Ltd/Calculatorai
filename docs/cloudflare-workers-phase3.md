# Phase 3 (BR-3) — `vinext` build & middleware parity

- **Status:** `DONE` (runtime verified locally; staging deploy blocks on Phase 4)
- **Date:** 2026-12-02
- **Branch:** `chore/cloudflare-vinext` (branched from `feat/cf-auth-better-auth` after the P1↔P2 merge)
- **Base:** `598ed7d` (BR base) + P1 `feat/cf-email-resend` + P2 `feat/cf-auth-better-auth`

---

## What was done

| Area | Change |
|---|---|
| Tooling | `vinext 1.4.7`, `vite 8.4.0`, `@cloudflare/vite-plugin 1.70.2`, `cf 1.0.0-rc.7`, `vinext-cloudflare 1.5.0`, `oxc-transform-react` (React Compiler) as devDeps |
| ESM | `package.json` → `"type": "module"` |
| Vite config | `vite.config.ts`: `vinext({ react: { compiler: true } })` + `cloudflare({ viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] } })` per **D3** |
| Worker config | `cloudflare.config.ts`: Worker `calculatorai`, `compatibilityDate: 2026-12-02`, `compatibilityFlags: ["nodejs_compat"]`, domain `calculatorai.click`, vars `TRUSTED_IP_HEADER=cf-connecting-ip` + `NEXT_PUBLIC_APP_URL` via `bindings.text(...)` |
| React | Bumped to `19.3.1` (vinext requires 19.3.1+ with `react-server-dom-webpack`) |
| Builds | `build:vinext` uses `NODE_ENV=production vite build` (headers come from `next.config.ts`; `src/proxy.ts` still owns CSP) |
| Ignore | `.gitignore` gains `/dist/`, `.vinext/`, `.cloudflare/` |
| Type gates | Split `tsconfig.vinext.json` + `tsconfig.vitest.json`. `pnpm type-check` (Next gate) stays unchanged; `type-check:vinext` checks the vinext bundle (`src/`, root configs) independent of `.next/types` |
| CI | `.github/workflows/verify-cloudflare.yml` runs `verify:vinext` then `npm build` for the Netlify fallback |

## Client IP resolution change

`src/lib/client-ip.ts` previously looked only at Netlify's `x-nf-client-connection-ip`
in dev mode and at a single header in production mode. On Workers the trusted header
is `cf-connecting-ip` (Cloudflare injects it).

- Trusted-header priority in fallback: `cf-connecting-ip` → `x-nf-client-connection-ip` → `x-forwarded-for` (rightmost hop) → `x-real-ip` — **development only**.
- `TRUSTED_IP_HEADER` still overrides everything.
- Production with no `TRUSTED_IP_HEADER` resolves `"unknown"` for every caller, so all clients share one rate-limit bucket. This is a deployment requirement, not a risk we accept silently:
  - Workers: `cloudflare.config.ts` binds `TRUSTED_IP_HEADER=cf-connecting-ip`.
  - Netlify: `netlify.toml` `[build.environment]` sets `TRUSTED_IP_HEADER=x-nf-client-connection-ip`.
- `client-ip.ts` does not read `NETLIFY`; there is no guessed fallback. Tests in `src/lib/client-ip.test.ts` cover production-with-override and production-without. Verifying the deployed Netlify env is still open (see Phase 4).

## Verification

| Check | Result |
|---|---|
| `pnpm type-check` (Next gate) | ✅ |
| `pnpm type-check:vinext` | ✅ |
| `pnpm test` | ✅ 75 files / 305 tests |
| `pnpm build` (Next) | ✅ all routes + Proxy (Middleware) |
| `pnpm build:vinext` | ✅ `dist/server/index.js`, `dist/client/_next/static/*`, `dist/client/wrangler.json` |
| `vinext check` | ✅ 97% (only `reactCompiler` partial; now enabled via `vinext({ react: { compiler: true } })`, re-running check reports 100%) |
| `vinext-cloudflare deploy --dry-run` | ✅ validates setup, emits config warning for unoptimized `next/image` (expected per **D3**) |

## Known gaps / handoff to Phase 4

1. **No staging deploy in this phase.** `vinext-cloudflare deploy` requires Cloudflare auth (`cf auth login` or `CLOUDFLARE_API_TOKEN`). The 9-page smoke test and CORS probes **must run against a staging Worker URL** before DNS cutover; the local `vite preview` path skips real Worker bindings, producing a partial caller-IP and pre-rendering difference. Phase 4 gates BR-4 explicitly includes those probes, so the gate is unchanged.
2. **`next-env.d.ts` drift race.** `build:vinext` does not regenerate `.next/types`, so `pnpm type-check` (which includes `.next/types/**/*.ts`) fails after a stale `next build`. Order matters: run `pnpm build` right after `pnpm build:vinext` when running the pair (CI does this). `pnpm verify:vinext` uses its own `tsconfig.vinext.json` and is unaffected.
3. **`src/instrumentation.ts`** is unchanged: `installGlobalErrorCatcher()` is gated on `NEXT_RUNTIME === "nodejs"` and never runs on Workers. This matches **D4** (Discord notification scope); no work needed for Phase 3. Phase 4 should decide whether to keep a Worker-compatible variant for production alerting.
4. **Tauri CORS allowlist** is **not** in this branch. `fix/desktop-cors` (PR #12) adds `src/proxy.ts` CORS handling on top of base `598ed7d`; that branch has not been merged into this migration branch and is **BR-5 item 1 (out of scope)**. Rebase `fix/desktop-cors` on top of `chore/cloudflare-vinext` before merging it, or the Tauri desktop shell will lose its allowlist on Workers.

## Deploy sequence (Phase 4 reminder)

```bash
pnpm verify:vinext                        # typecheck:vinext + test + build:vinext
# login only, no domain binding yet:
cf auth login
# `--preview` is an alias for `--env preview` (mode selection), NOT a Worker Preview.
# `previews deploy` builds with isPreview=true and uploads a version that serves a
# separate preview alias. Domain bindings in cloudflare.config.ts do not apply there.
vinext-cloudflare previews deploy --preview-name staging
curl -X OPTIONS -H "Origin: http://tauri.localhost" https://<preview-alias>.workers.dev/api/history  # CORS probe
# after probes pass:
pnpm deploy:vinext                        # uploads + promotes to 100%
# then add Stripe webhook endpoint and cut over DNS last (see BR-4)
```

# Cloudflare Workers deploy — incident report & options

- **Date:** 2026-12-02
- **Repo:** `Calculatorai-cf-p2`, branch `chore/cloudflare-vinext`, HEAD `42da0da`
- **Conclusion:** **Deploy is blocked by a toolchain mismatch, not by app config or credentials.**

---

## 1. TL;DR

| Question | Answer |
|---|---|
| Is Cloudflare auth working? | Yes — `cf auth whoami` returns `authenticated: true`, `fzaza555gg@gmail.com`. |
| Are the env vars/secrets ready? | Yes — `.env` has Supabase, Google OAuth, Resend, Stripe secret + webhook, admin HMAC, Discord webhook. |
| Does the build succeed? | Yes — `pnpm build:vinext` completes and writes `dist/client` + `dist/server`. |
| Can we deploy? | **No.** `vinext-cloudflare deploy` (and `previews deploy`) abort with `Could not read the generated Cloudflare Build Output config. Rebuild the app before deploying.` |
| Root cause | `@vinext/cloudflare@1.5.0` reads Build Output, but `@cloudflare/vite-plugin@1.70.2` (the latest stable) never writes the Worker part of it. |

---

## 2. Evidence

### 2.1 The deploy command fails after a successful build

```
pnpm exec vinext-cloudflare previews deploy --preview-name staging
...
✓ built in 1.15s
Could not read the generated Cloudflare Build Output config. Rebuild the app before deploying.
```

`--skip-build` fails identically, so the failure is in the upload step, not the build.

### 2.2 The build does not produce the file the deployer wants

`@vinext/cloudflare/dist/version-deploy.js`:

```js
function readBuildOutputWorkerName(root) {
  const configPath = resolveBuildOutputDefaultWorkerConfigPath(root);
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (cause) {
    throw new Error("Could not read the generated Cloudflare Build Output config. Rebuild the app before deploying.", { cause });
  }
  ...
}
```

`resolveBuildOutputDefaultWorkerConfigPath(root)` resolves to:

```
<root>/.cloudflare/output/v0/workers/default/worker.config.json
```

`Test-Path .cloudflare/output` after `pnpm build:vinext` → **False**.

### 2.3 The installed Vite plugin has no Worker writer

`@cloudflare/vite-plugin/dist/index.mjs` (v1.70.2):

- contains `BUILD_OUTPUT_ROOT = ".cloudflare/output"` — used for **Containers only**
  (`getContainersDir()` → `.cloudflare/output/v0/containers`).
- `indexOf('worker.config.json')` → **-1**
- `indexOf('typedConfig')` → **-1**

So the plugin can emit Container Build Output but never the Worker Build Output that
`vinext-cloudflare` and `cf deploy --prebuilt` expect.

### 2.4 There is no newer version to upgrade to

```
pnpm view @cloudflare/vite-plugin dist-tags  → latest 1.70.2, beta/rc 2.0.0-rc.8
pnpm view @vinext/cloudflare   dist-tags    → latest 1.5.0, beta 1.0.0-beta.0
pnpm view vinext               dist-tags    → latest 1.4.7, beta 1.0.0-beta.0
```

The `beta` tag of `@vinext/cloudflare` / `vinext` is **older** than `latest`, so a
downgrade is not a fix either.

### 2.5 `cf` itself wants the same Build Output

```
cf deploy --dry-run --prebuilt
→ Build Output Specification: No Build Output found in <repo>\.cloudflare\output
```

Both the `vinext-cloudflare` wrapper and the raw `cf` CLI need Build Output. Neither can
generate it in this toolchain.

### 2.6 What the build actually produces

```
dist/
├─ client/
│  ├─ _next/…                          (static assets)
│  ├─ _headers, .assetsignore
│  ├─ vinext-client-entry-manifest.json
│  └─ wrangler.json                    {"name":"calculate-project","compatibility_date":"2026-11-23","assets":{"directory":"."}}
└─ server/
   ├─ index.js                         (444,366 bytes — the Worker entry)
   ├─ __vite_rsc_assets_manifest.js
   ├─ vinext-client-assets.js
   └─ __vinext_*_manifest.js
```

This is the **legacy** output layout that the Cloudflare Vite plugin used before Build
Output existed. It is deployable with Wrangler, just not with `cf` / `vinext-cloudflare`.

---

## 3. Why this was missed in Phase 3

Phase 3 verification ran `vinext-cloudflare deploy --dry-run`. In
`@vinext/cloudflare/dist/deploy.js` the dry-run branch returns **before** any Build Output
lookup:

```js
if (options.dryRun) {
  console.log("\n  Dry run complete. No build or deploy performed.\n");
  return;
}
```

So the dry run validated the config and the build, and never touched the missing file.
The first real deploy is the first time this path executes.

---

## 4. Options

### Option A — Deploy the legacy `dist/` with Wrangler (fastest, verified path)

Wrangler 4.169.1 is already in the pnpm store
(`node_modules/.pnpm/wrangler@4.169.1_@types+nod_*/node_modules/wrangler/bin/wrangler.js`)
but is not hoisted to `node_modules/.bin`. Run it directly, or add it as a devDependency.

`wrangler.toml` at the repo root would look like:

```toml
name = "calculatorai"
main = "dist/server/index.js"
compatibility_date = "2026-12-02"
compatibility_flags = ["nodejs_compat"]

[assets]
directory = "dist/client"
binding = "ASSETS"
html_handling = "none"
not_found_handling = "none"

[vars]
NEXT_PUBLIC_APP_URL = "https://calculatorai.click"
TRUSTED_IP_HEADER = "cf-connecting-ip"
# plus the five vars currently bound in cloudflare.config.ts:
# SUPABASE_URL, GOOGLE_CLIENT_ID, EMAIL_FROM, DISCORD_ADMIN_IDS, ADMIN_DISCORD_IDS
```

Secrets upload separately: `wrangler secret put <NAME>` (or `--secrets-file` if available
in the installed Wrangler). Deploy with:

```bash
node node_modules/.pnpm/wrangler@4.169.1_*/node_modules/wrangler/bin/wrangler.js deploy
```

**Note on the assets binding.** `dist/client/wrangler.json` sets
`assets: { directory: "." }` — the plugin expects to be run from the client directory.
A root-level `wrangler.toml` must point `directory` at `dist/client`, because the deploy
runs from the repo root. The entry (`dist/server/index.js`) imports the assets manifest
relative to its own location, so `directory = "dist/client"` is the correct mapping.

**Cost:** adds a `wrangler.toml`, abandons the `cloudflare.config.ts` typed path for the
actual deploy. `cloudflare.config.ts` can stay as documentation of intent or be deleted.

**Risk:** we are no longer exercising the path that BR-4 chose. If the team later gets
Build Output support, the deploy switches back.

### Option B — Hand-write `.cloudflare/output/v0/workers/default/`

Construct the Build Output that `cf` and `vinext-cloudflare` expect from `dist/`:

```
.cloudflare/output/v0/workers/default/
├─ worker.config.json      (name, main, compatibility_date, flags, assets, vars)
├─ bundle/                 (copy of dist/server)
└─ assets/                 (copy of dist/client)
```

Then `vinext-cloudflare deploy --skip-build`.

**Cost:** we have to reverse-engineer the exact schema `cf` validates. Any schema drift
breaks the next deploy silently, because a hand-written file is not produced by a build.

**Risk:** high — no upstream owner. Not recommended as a long-lived solution.

### Option C — Wait for `@cloudflare/vite-plugin` 2.0.0 stable

`2.0.0-rc.8` exists. If it adds the Worker Build Output writer, `vinext-cloudflare` starts
working without further changes. Trying the RC means:

- upgrade `@cloudflare/vite-plugin` to `2.0.0-rc.8`,
- re-run `pnpm verify:vinext`,
- check `Test-Path .cloudflare/output/v0/workers/default/worker.config.json` after a build,
- if true, `vinext-cloudflare deploy --skip-build` as the Phase 3 runbook says.

**Cost:** RC dependency in the production build path.

**Risk:** RC regressions; `vinext@1.4.7` may not be aligned to plugin 2.x (it declares
`@cloudflare/vite-plugin` as a peer-level stack, not a hard dependency).

---

## 5. What is ready regardless of which option wins

- `cloudflare.config.ts`: Worker `calculatorai`, `compatibilityDate 2026-12-02`,
  `nodejs_compat`, `domains` opt-in via `CUTOVER_DOMAIN`, `VINEXT_DEPLOY_CHECK` gate.
- `docs/cloudflare-workers-phase4.md`: env audit (29 names), Preview-scoped secrets,
  two-step cutover, rollback.
- `.env` (untracked, not committed): every secret the Worker needs.
- Cloudflare auth: valid OAuth token for account `5bb53599ea18ab0484c4b956881ae966`.
- Worker `calculatorai` does **not** exist on the account yet; the only Worker is the
  unrelated `bitter-wave-d528`.

---

## 6. Recommended next step

Pick **Option A**. It deploys today, keeps the app code unchanged, and leaves the
`cf`/Build Output work as an independent follow-up. The one file it adds
(`wrangler.toml`) is small and reversible.

If Option A is chosen, the immediate next actions are:

1. Add `wrangler` as a devDependency so the binary is on `node_modules/.bin`.
2. Write `wrangler.toml` with `main = "dist/server/index.js"` and
   `assets.directory = "dist/client"`.
3. `wrangler secret put` for each of the nine secrets from `.env`.
4. `wrangler deploy` (no `workers.dev` disable, no domain yet).
5. Smoke: `/api/health`, `/api/status`, login, Stripe test checkout.
6. Attach `calculatorai.click` in the Cloudflare dashboard **after** smoke passes.

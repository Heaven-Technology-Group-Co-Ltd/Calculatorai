import { bindings, defineConfig, defineWorker } from "cf/config";

/**
 * Build-time guard for non-secret Worker vars. Set `VINEXT_DEPLOY_CHECK=1` in the
 * smoke/staging shell so a missing value fails the config load instead of
 * deploying a Worker with empty bindings. Values are never echoed.
 */
const PREFLIGHT_ENABLED = process.env.VINEXT_DEPLOY_CHECK === "1";
const REQUIRED_VARS = [
  "SUPABASE_URL",
  "GOOGLE_CLIENT_ID",
  "EMAIL_FROM",
  "DISCORD_ADMIN_IDS",
  "ADMIN_DISCORD_IDS",
] as const;

if (PREFLIGHT_ENABLED) {
  const missing = REQUIRED_VARS.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`cloudflare.config.ts: missing required vars ${missing.join(", ")}`);
  }
}

/**
 * Custom domain is opt-in so a smoke deploy never re-points production. The
 * runbook sets CUTOVER_DOMAIN only for the final cutover deploy.
 */
const CUTOVER_DOMAIN = process.env.CUTOVER_DOMAIN;

export default defineConfig({
  worker: defineWorker({
    name: "calculatorai",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-02",
    // bcryptjs needs node crypto primitives; the Supabase SDK and Stripe SDK
    // both rely on node:* shims as well.
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    ...(CUTOVER_DOMAIN ? { domains: [CUTOVER_DOMAIN] } : {}),
    env: {
      ASSETS: bindings.assets(),
      // Cloudflare injects the caller IP in this header; client-ip.ts honors it.
      TRUSTED_IP_HEADER: bindings.text("cf-connecting-ip"),
      // Preview builds override this from the shell so better-auth and email
      // links point at the Preview alias, not production.
      NEXT_PUBLIC_APP_URL: bindings.text(process.env.NEXT_PUBLIC_APP_URL ?? "https://calculatorai.click"),
      // Non-secret vars only. Secrets are uploaded with `cf workers secrets`.
      SUPABASE_URL: bindings.text(process.env.SUPABASE_URL ?? ""),
      GOOGLE_CLIENT_ID: bindings.text(process.env.GOOGLE_CLIENT_ID ?? ""),
      EMAIL_FROM: bindings.text(process.env.EMAIL_FROM ?? ""),
      DISCORD_ADMIN_IDS: bindings.text(process.env.DISCORD_ADMIN_IDS ?? ""),
      ADMIN_DISCORD_IDS: bindings.text(process.env.ADMIN_DISCORD_IDS ?? ""),
    },
  }),
});

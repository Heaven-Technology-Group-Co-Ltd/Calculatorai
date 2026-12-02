import { bindings, defineConfig, defineWorker } from "cf/config";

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
    domains: ["calculatorai.click"],
    env: {
      ASSETS: bindings.assets(),
      // Cloudflare injects the caller IP in this header; client-ip.ts honors it.
      TRUSTED_IP_HEADER: bindings.text("cf-connecting-ip"),
      NEXT_PUBLIC_APP_URL: bindings.text("https://calculatorai.click"),
    },
  }),
});

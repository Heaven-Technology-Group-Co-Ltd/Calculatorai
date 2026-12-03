import { createRequire } from "module";
const require = createRequire(import.meta.url);
const nextConfig = require("eslint-config-next");

/** @type {import("eslint").Linter.Config[]} */
const config = [
  ...nextConfig,
  {
    rules: {
      // Allow console.warn/error in specific contexts (logger, admin)
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  {
    ignores: [".next/**", "dist/**", ".vinext/**", ".wrangler/**", ".cloudflare/**", "node_modules/**", "discord-bot/**", "desktop/**"],
  },
];

export default config;

import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { patchCssModules } from "vite-css-modules";
import path from "node:path";

function getBuildVersion(): string {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

  try {
    const commit = git("rev-parse", "HEAD").slice(0, 7);
    if (git("rev-parse", "--is-shallow-repository") === "true") {
      return `+git.${commit}`;
    }
    return `+build.${git("rev-list", "--first-parent", "--count", "HEAD")}.${commit}`;
  } catch {
    // Source archives without Git metadata still build with the release version.
    return "";
  }
}

export default defineConfig(({ command }) => ({
  define: {
    "process.env.NEXT_PUBLIC_CALCULATORAI_BUILD": JSON.stringify(
      command === "build" ? getBuildVersion() : ""
    ),
  },
  plugins: [
    patchCssModules({ exportMode: "default" }),
    vinext({ react: { compiler: true } }),
    cloudflare({
      configPath: process.env.CF_WORKER_CONFIG ?? "wrangler.staging.toml",
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
  css: {
    modules: {
      generateScopedName(name: string, filename: string) {
        const relativePath = path.relative(import.meta.dirname, filename.replace(/\?.*$/, "")).replaceAll("\\", "/");
        return `_${name}_${createHash("sha256").update(relativePath).digest("hex").slice(0, 7)}`;
      },
    },
  },
}));

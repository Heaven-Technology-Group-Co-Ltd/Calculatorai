import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";

const local = createRequire(import.meta.url);
const { build } = createRequire(local.resolve("wrangler"))("esbuild");
const dependencies = createRequire(local.resolve("better-auth"));
const versions = {
  before: "d8b57994ea3f50cd2fcb986229618e571a9c3a1b",
  after: "a398e73913f3eb0abae2dd7724f83cc88fd1a80b",
};
const fixture = resolve("scripts/p54/fixtures");
const root = resolve(".wrangler/p54");

function stage(arm, revision) {
  const dir = join(root, arm);
  mkdirSync(dir, { recursive: true });
  const archive = join(root, arm + ".tar");
  execFileSync("git", ["archive", "-o", archive, revision, "src/lib", "src/contracts", "src/app/api", "src/app/status"]);
  execFileSync("tar", ["-xf", archive, "-C", dir]);
  writeFileSync(join(dir, "wrangler.toml"), [
    'name = "calculatorai-qa-p54-' + arm + '"', 'main = "bundle.mjs"',
    'compatibility_date = "2026-12-02"', 'compatibility_flags = ["nodejs_compat"]',
    'workers_dev = true', 'preview_urls = false', 'no_bundle = true',
  ].join("\n"));
  return dir;
}

function isolate(dir) {
  return { name: "qa-boundaries", setup(builder) {
    builder.onResolve({filter: /\/(auth|supabase-client|recurring-billing)$/}, ({path, importer}) => {
      if (importer.includes("node_modules")) return;
      return {path: join(fixture, path.split("/").at(-1) + ".mjs")};
    });
    builder.onLoad({filter: /\.ts$/}, ({path}) => {
      if (!path.startsWith(dir) || !/[/\\](route|payment-revenue)\.ts$/.test(path)) return;
      const source = readFileSync(path, "utf8");
      const prefix = 'import { Frozen as Date, delivery as fetch } from "qa-clock";\n';
      return {contents:prefix + source, loader:"ts"};
    });
  }};
}

for (const [arm, revision] of Object.entries(versions)) {
  const dir = stage(arm, revision);
  const flag = JSON.stringify(String(arm === "after"));
  await build({
    entryPoints:[join(fixture,"worker.mjs")], outfile:join(dir,"bundle.mjs"),
    bundle:true, minify:true, platform:"browser", target:"es2022", format:"esm", external:["node:*"],
    alias:{ "@": join(dir,"src"), "next/server":join(fixture,"next.mjs"),
      "qa-call":dependencies.resolve("better-call").replace(/cjs$/, "mjs"), "qa-clock":join(fixture,"clock.mjs") },
    define:{"process.env.P52_REPORTING_RPC":flag, "process.env.P53_ADMIN_STATE_RPC":flag},
    plugins:[isolate(dir)],
  });
}

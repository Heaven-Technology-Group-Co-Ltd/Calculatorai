// Zero-error convergence gate, stack-agnostic.
//   node .grok/hooks/gates.cjs          run every tier-1 gate, exit 1 on failure
//   node .grok/hooks/gates.cjs --full   add tier-2 gates
//   node .grok/hooks/gates.cjs --hook   Stop mode: block "done" while any gate is red
//   node .grok/hooks/gates.cjs --list   show the gates for this project
//   node .grok/hooks/gates.cjs --reset  drop the cached green verdict
//
// This project is mid-migration: Next.js is still the deployable app and the
// vinext Worker is being brought up on chore/cloudflare-vinext. Both type gates
// run so a commit cannot leave either bundle broken.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PROJECT, run, reply } = require("./lib.cjs");

const CACHE = path.join(PROJECT, ".grok", ".gates-cache.json");
const FULL = process.argv.includes("--full") || process.env.GATE_FULL === "1";

const isRust = fs.existsSync(path.join(PROJECT, "Cargo.toml"));
const pkgPath = path.join(PROJECT, "package.json");
const scripts = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, "utf8")).scripts || {} : {};
const pm = fs.existsSync(path.join(PROJECT, "pnpm-lock.yaml")) ? "pnpm" : "npm";

const hasVinext = fs.existsSync(path.join(PROJECT, "vite.config.ts")) && Boolean(scripts["type-check:vinext"]);

const RUST = [
  { tier: 1, name: "1 type & borrow", cmd: "cargo check --all-targets --all-features" },
  { tier: 1, name: "2 strict clippy", cmd: "cargo clippy --all-targets --all-features -- -D warnings" },
  { tier: 1, name: "3 test suite", cmd: "cargo test --all-features" },
  { tier: 2, name: "5 miri UB/leak", cmd: "cargo +nightly miri test" },
  { tier: 2, name: "6 loom permutation", cmd: "cargo test --features loom" },
];

const NODE = [
  { tier: 1, name: "1 typecheck", cmd: scripts["type-check"] ? pm + " run type-check" : "npx tsc --noEmit" },
  { tier: 1, name: "2 lint (0 warnings)", cmd: scripts.lint ? pm + " run lint" : "npx eslint ." },
  { tier: 1, name: "3 tests", cmd: scripts.test ? pm + " run test" : "" },
  ...(hasVinext ? [{ tier: 1, name: "4 vinext typecheck", cmd: pm + " run type-check:vinext" }] : []),
].filter((g) => g.cmd);

const cfgPath = path.join(PROJECT, ".grok", "gates.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
const gates = cfg.gates || (isRust ? RUST : NODE);

const fingerprint = () => {
  const parts = [
    run("git", ["rev-parse", "HEAD"], 15000).stdout || "",
    run("git", ["status", "--porcelain=v1"], 15000).stdout || "",
    run("git", ["diff", "-U0"], 30000).stdout || "",
  ];
  return crypto.createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16);
};
const cacheKey = () => fingerprint() + ":" + gates.map((g) => g.name).join("|");

const isGreen = (r) => r.status === 0;

const runGates = () => {
  const failed = [];
  for (const g of gates) {
    if (!FULL && g.tier === 2) continue;
    const r = run(g.cmd, [], 600000);
    if (isGreen(r)) {
      console.log("  PASS  " + g.name);
      continue;
    }
    const tail = ((r.stderr || "") + "\n" + (r.stdout || "")).trim().split(/\r?\n/).slice(-25).join("\n");
    console.log("  FAIL  " + g.name + "\n" + tail.split("\n").map((l) => "        " + l).join("\n"));
    failed.push({ name: g.name, tail });
  }
  return failed;
};

const report = (failed) =>
  "ZERO-ERROR GATE: " + failed.length + " gate(s) red - " + failed.map((f) => f.name).join(", ") + "\n\n" +
  "Do not declare this done. Loop: read the error -> find the root cause -> fix -> re-run.\n" +
  "Forbidden: --no-verify, eslint-disable, @ts-ignore, #[allow(..)], test.skip, todo!(), weakening a gate.\n\n" +
  failed.map((f) => f.name + ":\n" + f.tail).join("\n\n").slice(0, 4000);

const mode = process.argv[2];

if (mode === "--reset") {
  fs.rmSync(CACHE, { force: true });
  console.log("gate cache cleared");
  process.exit(0);
}

if (mode === "--list") {
  for (const g of gates) console.log("tier" + g.tier + "  " + g.name + "  ->  " + g.cmd);
  process.exit(0);
}

if (mode === "--hook") {
  let hookInput = {};
  try {
    hookInput = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  } catch {}
  // Grok re-fires Stop after a block; never loop on the same verdict.
  if (hookInput.stopHookActive || hookInput.stop_hook_active) process.exit(0);
  if (!(run("git", ["status", "--porcelain=v1"], 15000).stdout || "").trim()) process.exit(0);

  try {
    if (JSON.parse(fs.readFileSync(CACHE, "utf8")).key === cacheKey()) process.exit(0);
  } catch {}

  const failed = runGates();
  if (!failed.length) {
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify({ key: cacheKey(), ok: true, at: new Date().toISOString() }));
    process.exit(0);
  }
  reply({ decision: "block", reason: report(failed) });
  process.exit(0);
}

console.log("Gates for " + PROJECT + (isRust ? " (rust)" : " (node)"));
const failed = runGates();
if (!failed.length) {
  console.log("ALL GATES GREEN");
  process.exit(0);
}
console.log("\n" + report(failed));
process.exit(1);

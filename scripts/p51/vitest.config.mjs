import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import base from "../../vitest.config.mjs";

const revision = "d8b57994ea3f50cd2fcb986229618e571a9c3a1b";
const path = "src/app/api/analytics/formulas/route.ts";
const baseline = resolve(".wrangler/p51/baseline.ts");
mkdirSync(".wrangler/p51", { recursive: true });
writeFileSync(baseline, execFileSync("git", ["show", revision + ":" + path], { windowsHide: true }));

const config = {
  resolve: { alias: { ...base.resolve.alias, "p51-baseline": baseline } },
  test: { environment: "node", include: ["scripts/p51/tests/paired.test.mjs"], testTimeout: 180000 },
};
export default config;

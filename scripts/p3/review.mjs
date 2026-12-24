import { readFileSync } from "node:fs";
import { recommend } from "../../src/lib/status/canary.ts";

try {
  const { signals, metrics } = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
  const decision = recommend(signals, metrics);
  process.stdout.write(JSON.stringify({ dryRun: true, ...decision }) + "\n");
  if (decision.action !== "review") process.exitCode = decision.action === "rollback" ? 2 : 1;
} catch (error) {
  console.error("Invalid canary evidence:", error.name);
  process.exitCode = 3;
}

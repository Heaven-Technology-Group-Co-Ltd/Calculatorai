import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function read(name, trial) {
  return JSON.parse(readFileSync(`.wrangler/p51/${name}-${trial}.json`, "utf8"));
}

function compare(trial) {
  const before = read("before", trial);
  const after = read("after", trial);
  assert.deepEqual(before.metadata, after.metadata);
  assert.deepEqual(before.trials.map(row => row.count), [0, 100, 1000]);
  return before.trials.map((base, index) => {
    const candidate = after.trials[index];
    assert.equal(base.count, candidate.count);
    assert.equal(base.digest, candidate.digest);
    assert.equal(base.samples.length, candidate.samples.length);
    const pair = key => [base, candidate].map(row => row[key].toFixed(3)).join("/");
    return [trial, base.count, base.samples.length, pair("p50"), pair("p95"), pair("p99"),
      pair("cpuMs"), (100 * (1 - candidate.p95 / base.p95)).toFixed(2)].join(" ");
  });
}

const summary = [1, 2, 3].flatMap(compare);
process.stdout.write(["trial rows samples p50 p95 p99 cpuMs p95ReductionPct", ...summary, ""].join("\n"));

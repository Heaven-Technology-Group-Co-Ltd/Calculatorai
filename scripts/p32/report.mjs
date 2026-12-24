import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { regions, interval, week } from "../../src/p32/regions.ts";

const root = fileURLToPath(new URL("../../.wrangler/p32/", import.meta.url));
const read = path => JSON.parse(readFileSync(root + path, "utf8"));
const start = Date.parse("2026-12-20T16:00:00Z");
const slots = week / interval;
function stats(values) {
  const ordered = values.filter(Number.isFinite).sort((a,b) => a-b);
  const percentile = rank => ordered[Math.ceil(ordered.length * rank) - 1] ?? null;
  return { n: ordered.length, p50: percentile(.5), p95: percentile(.95), max: ordered.at(-1) ?? null };
}

function fresh(sample) {
  return sample.code === 200 && sample.stale === false && Number.isFinite(sample.age)
    && sample.age >= -5000 && sample.age <= 120000;
}

function summary(samples) {
  const cold = samples.filter(s => s.mode === "miss" && s.code === 200);
  return {
    latency: stats(samples.map(s => s.ms)), cold: stats(cold.map(s => s.ms)),
    handler: stats(cold.map(s => s.handler)), replica: stats(cold.map(s => s.replica)),
    rpc: stats(cold.map(s => s.rpc)), shield: stats(cold.map(s => s.shield)),
    failures: samples.filter(s => s.code !== 200).length,
    notFresh: samples.filter(s => !fresh(s)).length,
    degraded: samples.filter(s => s.status === "degraded").length,
    falseGreen: samples.filter(s => s.status === "operational" && !fresh(s)).length,
  };
}

function matched(row) {
  return row.p31?.mode === "miss" && row.p32?.mode === "miss"
    && row.p31.edge && row.p31.edge === row.p32.edge;
}

function comparison(rows) {
  const pairs = rows.filter(matched);
  return {
    received: rows.length,
    drift: stats(rows.map(r => Math.abs(r.utc - r.due))),
    delayed: rows.filter(r => Math.abs(r.utc - r.due) > 15000).length,
    p31: summary(rows.map(r => r.p31 ?? { code: 0 })),
    p32: summary(rows.map(r => r.p32 ?? { code: 0 })),
    pairedCold: { p31: stats(pairs.map(r => r.p31.ms)), p32: stats(pairs.map(r => r.p32.ms)) },
  };
}

function group(rows) {
  const edges = Object.groupBy(rows, row => row.p32?.colo ?? row.p32?.edge ?? "unknown");
  return Object.fromEntries(Object.entries(edges).map(([edge, subset]) => [edge, comparison(subset)]));
}

function evaluate(measurement) {
  if (measurement.p32.notFresh || measurement.delayed) return "HOLD";
  if (Date.now() < start + week) return "PENDING";
  if (measurement.received !== slots) return "HOLD";
  if (measurement.pairedCold.p32.n < 1000 || measurement.p32.cold.p95 >= 500) return "HOLD";
  return measurement.pairedCold.p32.p95 < 500 ? "PASS" : "HOLD";
}

function gaps(rows, first) {
  const seen = new Set(rows.map(row => row.due));
  const last = Date.now() >= start + week ? first + week - interval : Math.max(...seen);
  const missing = [];
  for (let due = first; due <= last; due += interval) {
    if (!seen.has(due)) missing.push(new Date(due).toISOString());
  }
  return missing;
}

const stations = {};
const cloud = [];
for (const region of regions) {
  const history = read(region + ".json");
  const rows = Object.values(history.slots);
  const metrics = comparison(rows);
  const missing = gaps(rows, start + regions.indexOf(region) * 33000);
  stations[region] = { ...metrics, missing, next: history.next, verdict: evaluate(metrics), edges: Object.keys(group(rows)) };
  cloud.push(...rows);
}
if (existsSync(root + "bangkok")) {
  const external = readdirSync(root + "bangkok").filter(path => /^\d+\.json$/.test(path)).map(path => read("bangkok/" + path));
  const metrics = comparison(external);
  const missing = gaps(external, start + 270000);
  stations.local = { ...metrics, missing, verdict: evaluate(metrics), edges: Object.keys(group(external)) };
}
const writes = Object.values(read("publisher.json").slots);
const report = {
  started: new Date(start), end: new Date(start + week), generated: new Date(),
  publisher: { count: writes.length, failed: writes.filter(w => w.failed).length, rpc: stats(writes.map(w => w.rpc)) },
  stations, cloudEdges: group(cloud),
};
writeFileSync(root + "summary.json", JSON.stringify(report, null, 2));
const overview = Object.entries(stations).map(([name, s]) => ({
  name, edges: s.edges.join(","), n: s.received, gaps: s.missing.length, paired: s.pairedCold.p32.n,
  p31: s.p31.cold.p95, p32: s.p32.cold.p95, errors: s.p32.failures,
  notFresh: s.p32.notFresh, verdict: s.verdict,
}));
process.stdout.write(overview.map(row => JSON.stringify(row)).join("\n") + "\n");

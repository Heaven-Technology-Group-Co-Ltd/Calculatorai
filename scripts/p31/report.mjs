import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const geo = z.object({ country: z.enum(["US", "CA", "MX", "TH"]), colo: z.string().regex(/^[A-Z]{3}$/) });
const plans = {
  edge: { probes: 12, rounds: 510 },
  shared: { probes: 20, rounds: 510 },
  coverage: { probes: 24 },
  bkk: { probes: 1, rounds: 1020 },
};
const duration = z.number().nonnegative();
const row = z.object({
  arm: z.enum(["p3", "p31"]), round: z.number().int().nonnegative(), utc: z.iso.datetime(),
  code: z.number().int(), edge: z.string().regex(/^[A-Z]{3}$/).optional(), ms: duration,
  cache: z.enum(["hit", "miss", "refresh", "unknown"]).optional(),
  age: z.number().nullable().optional(), stale: z.boolean().optional(), status: z.string().optional(),
  handler: duration.nullish(), rpc: duration.nullish(), storedRpc: duration.nullish(),
  lookup: duration.nullish(), shield: duration.nullish(), sampleId: z.uuid().optional(),
});
const batch = z.object({ start: geo, end: geo, samples: z.array(row) });

function expectedRounds(mode, edge) {
  if (mode !== "coverage") return plans[mode].rounds;
  if (edge === "ORD") return 510;
  return ["MSP", "ATL"].includes(edge) ? 1020 : 0;
}

function parseRunner(root, probe, mode) {
  const raw = JSON.parse(readFileSync(join(root, probe, "na-samples.json"), "utf8"));
  const { start, end, samples } = batch.parse(raw);
  if ((start.country === "TH") !== (mode === "bkk")) throw new Error("Unexpected geography");
  if (samples.length !== 2 * expectedRounds(mode, raw.preflightEdge)) throw new Error("Incomplete runner");
  if (start.country !== end.country) throw new Error("Location changed");
  return samples.map((s, i) => {
    const expected = i % 2 ? "p31" : "p3";
    if (s.round !== Math.floor(i / 2) || s.arm !== expected) throw new Error("Misaligned pair");
    return { ...s, probe };
  });
}

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n };
  return {
    n, p50: sorted[Math.ceil(n / 2) - 1], p95: sorted[Math.ceil(n * .95) - 1],
    max: sorted.at(-1), mean: Number((sorted.reduce((sum, ms) => sum + ms, 0) / n).toFixed(3)),
  };
}

function fresh(s) {
  return s.stale === false && Number.isFinite(s.age) && s.age >= -5000 && s.age <= 120000;
}

function summarize(samples) {
  const foreground = samples.filter(s => Number.isFinite(s.rpc));
  const slow = samples.filter(s => s.ms >= 500);
  return {
    ...stats(samples.map(s => s.ms)), slow: slow.length,
    failures: samples.filter(s => s.code !== 200).length,
    stale: samples.filter(s => !fresh(s)).length,
    falseGreen: samples.filter(s => s.status === "operational" && !fresh(s)).length,
    degraded: samples.filter(s => s.status === "degraded").length,
    cacheMiss: samples.filter(s => s.cache === "miss").length,
    lookup: stats(samples.map(s => s.lookup)), shield: stats(samples.map(s => s.shield)),
    handler: stats(samples.map(s => s.handler)), rpc: stats(foreground.map(s => s.rpc)),
    rpcHandler: stats(foreground.map(s => s.handler)),
    slowRpc: slow.filter(s => Number.isFinite(s.rpc)).length,
  };
}

function sharing(samples) {
  const ids = new Map();
  const shared = new Set();
  for (const s of samples) {
    if (!s.sampleId) continue;
    const previous = ids.get(s.sampleId);
    if (previous && previous.edge !== s.edge) shared.add(s.sampleId);
    ids.set(s.sampleId, s);
  }
  return { crossEdgeSamples: shared.size,
    uniqueObservedRpc: stats([...ids.values()].map(s => s.rpc ?? s.storedRpc)) };
}

function compare(samples) {
  const control = samples.filter(s => s.arm === "p3");
  const candidate = samples.filter(s => s.arm === "p31");
  return { p3: summarize(control), p31: summarize(candidate) };
}

function records(mode) {
  const root = join(".wrangler/p31", mode);
  const probes = readdirSync(root).filter(name => /^staging-na-\d+$/.test(name));
  if (probes.length !== plans[mode].probes) throw new Error("Missing runner");
  return probes.flatMap(name => parseRunner(root, name, mode));
}

function analyze(mode) {
  const samples = mode === "combined" ? [...records("shared"), ...records("coverage")] : records(mode);
  const first = samples.map(s => s.utc).sort();
  const mismatched = samples.filter((s, i) => i % 2 && s.edge !== samples[i - 1].edge);
  const groups = Object.groupBy(samples, s => s.edge ?? "unknown");
  return {
    start: first[0], end: first.at(-1), differentEdges: mismatched.length,
    ...sharing(samples), all: compare(samples),
    regions: Object.fromEntries(Object.entries(groups).map(([name, subset]) => [name, compare(subset)])),
  };
}

const mode = z.enum(["edge", "shared", "bkk", "coverage", "combined"]).parse(process.argv[2]);
process.stdout.write(JSON.stringify(analyze(mode), null, 2) + "\n");

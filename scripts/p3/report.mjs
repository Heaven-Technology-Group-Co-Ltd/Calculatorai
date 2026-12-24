import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const root = ".wrangler/p3";
const load = path => JSON.parse(readFileSync(join(root, path), "utf8").replace(/^\uFEFF/, ""));
const location = z.object({ country: z.enum(["US", "CA", "MX"]), colo: z.string().regex(/^[A-Z]{3}$/) });
const sample = z.object({
  utc: z.iso.datetime(), code: z.number().int(), ms: z.number().nonnegative(),
  edge: z.string().regex(/^[A-Z]{3}$/).optional(), cache: z.enum(["hit", "miss", "unknown"]).optional(),
  age: z.number().nullable().optional(), stale: z.boolean().optional(), status: z.string().optional(),
});
const run = z.object({ start: location, end: location, samples: z.array(sample).length(360) });

function readRunner(probe) {
  const { start, end, samples } = run.parse(load(`runs/staging-na-${probe}/na-samples.json`));
  if (start.country !== end.country) throw new Error("Runner geography changed");
  return samples.map(s => ({ ...s, probe, country: start.country }));
}

function distribution(durations) {
  if (!durations.length) return { n: 0 };
  const ordered = durations.toSorted((a, b) => a - b);
  const percentile = rank => ordered[Math.ceil(rank * ordered.length) - 1];
  return {
    n: ordered.length,
    mean: Number((ordered.reduce((sum, ms) => sum + ms, 0) / ordered.length).toFixed(3)),
    p50: percentile(0.5), p95: percentile(0.95), max: ordered.at(-1),
    over500: ordered.filter(ms => ms > 500).length,
  };
}

function fresh(s) {
  return s.stale === false && Number.isFinite(s.age) && s.age >= -5000 && s.age <= 120000;
}

function summarize(samples) {
  const success = samples.filter(s => s.code === 200);
  return {
    ...distribution(samples.map(s => s.ms)),
    failed: samples.length - success.length,
    fresh: success.filter(fresh).length,
    operational: success.filter(s => s.status === "operational").length,
    falseGreen: success.filter(s => s.status === "operational" && !fresh(s)).length,
    maxAge: Math.max(...success.filter(fresh).map(s => s.age)),
  };
}

function grouped(samples, field) {
  const groups = Object.groupBy(samples, s => s[field] ?? "unknown");
  return Object.fromEntries(Object.entries(groups).map(([key, subset]) => [key, summarize(subset)]));
}

function monitor(id, start, end) {
  const { region, timezone, name, stats, points } = load(id + ".json");
  if (timezone !== "+00:00" || !region.includes("na")) throw new Error("Monitor geography or UTC changed");
  const aligned = points.filter(point => {
    const utc = Date.parse(point.datetime + " UTC");
    if (!Number.isFinite(utc)) throw new Error("Invalid UTC");
    return utc >= start && utc <= end;
  });
  const mean = aligned.reduce((sum, point) => sum + point.value, 0) / aligned.length;
  return { name, stats, points: points.length, aligned, mean: aligned.length ? Number(mean.toFixed(2)) : null };
}

const samples = [1, 2, 3, 4].flatMap(readRunner).sort((a, b) => a.utc.localeCompare(b.utc));
const start = samples[0].utc;
const end = samples.at(-1).utc;
const monitors = [804885438, 804885448].map(id => monitor(id, Date.parse(start), Date.parse(end)));
process.stdout.write(JSON.stringify({
  start, end, all: summarize(samples), country: grouped(samples, "country"),
  edge: grouped(samples, "edge"), cache: grouped(samples, "cache"),
  runner: grouped(samples, "probe"), monitors,
}, null, 2) + "\n");

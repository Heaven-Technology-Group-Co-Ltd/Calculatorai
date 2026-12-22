import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { regions } from "../../src/p32/regions.ts";

const root = fileURLToPath(new URL("../../.wrangler/p32/", import.meta.url));
const read = path => JSON.parse(readFileSync(root + path, "utf8"));
const report = read("summary.json");
const columns = ["edge", "colo", "region", "code", "ms", "mode", "handler", "rpc",
  "replica", "shield", "status", "stale", "age", "observedAt"];
const records = [["station", "due_utc", "actual_utc", "arm", ...columns]];
const iso = value => Number.isFinite(value) ? new Date(value).toISOString() : "";

function append(name, rows) {
  for (const row of rows) {
    for (const arm of ["p31", "p32"]) {
      records.push([name, iso(row.due), iso(row.utc), arm, ...columns.map(key => row[arm]?.[key])]);
    }
  }
}

function quote(field) {
  const text = String(field ?? "");
  const safe = /^[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

for (const region of regions) append(region, Object.values(read(region + ".json").slots));
if (existsSync(root + "bangkok")) {
  append("local", readdirSync(root + "bangkok").filter(name => /^\d+\.json$/.test(name))
    .map(name => read("bangkok/" + name)).sort((a,b) => a.due - b.due));
}
writeFileSync(root + "pairs.csv", records.map(row => row.map(quote).join(",")).join("\r\n") + "\r\n");

const lines = [
  "# P3.2 · Cold cache benchmark",
  "",
  "Updated " + report.generated + " · QA only · Target P95 < 500 ms",
  "",
  "| Station | Observed edge | Slots / 2016 | Missing | Paired cold | P3.1 P95 ms | P3.2 P95 ms | P3.2 errors | Freshness failures | Gate |",
  "|---|---|---:|---:|---:|---:|---:|---:|---:|---|",
];
for (const [name, s] of Object.entries(report.stations)) {
  const paired = s.pairedCold;
  const cells = [name, s.edges.join(", "), s.received, s.missing.length, paired.p32.n,
    paired.p31.p95, paired.p32.p95, s.p32.failures, s.p32.notFresh, s.verdict];
  lines.push("| " + cells.map(cell => cell ?? "—").join(" | ") + " |");
}
lines.push("", "Below 1,000 matched misses, percentiles are exploratory. A small sample can make P95 equal the maximum.",
  "Missing counts gaps through the last recorded slot until the seven-day window closes. No missed request is replayed.",
  "Cloud probes measure Worker fetch time. The local station uses new HTTPS connections.",
  "A region hint is not evidence of physical placement. See the observed edge and raw pairs.",
  "A successful benchmark does not authorize a production deployment.", "");
writeFileSync(root + "benchmark.md", lines.join("\n"));

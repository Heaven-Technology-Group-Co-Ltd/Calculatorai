import { get } from "node:https";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";

const host = "calculatorai-staging.fzaza555gg.workers.dev";
const samples = [];

function request(hostname, path) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(12_000);
    const call = get({ hostname, path, agent: false, family: 4, signal }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("error", reject);
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolve({
        body, headers: response.headers, code: response.statusCode,
        ms: Math.round((performance.now() - start) * 1000) / 1000,
      }));
    });
    call.on("error", reject);
  });
}

async function location() {
  const { body } = await request("www.cloudflare.com", "/cdn-cgi/trace");
  const country = /^loc=([A-Z]{2})$/m.exec(body)?.[1];
  const colo = /^colo=([A-Z]{3})$/m.exec(body)?.[1];
  if (!country || !colo) throw new Error("Missing runner geography");
  return { country, colo };
}

async function verifyIsolation() {
  const { code, body } = await request(host, "/__staging/isolation");
  const gate = JSON.parse(body);
  if (code !== 200 || gate.isolated !== true || gate.mode !== "restricted" || gate.stripe !== "test") {
    throw new Error("Staging isolation failed");
  }
}

function cacheStatus(header = "") {
  if (header.includes("snapshot_miss")) return "miss";
  if (header.includes("snapshot_hit")) return "hit";
  return "unknown";
}

async function measure() {
  const utc = new Date().toISOString();
  const start = performance.now();
  try {
    const { body, code, ms, headers } = await request(host, "/api/status");
    const edge = headers["cf-ray"]?.split("-").at(-1);
    const cache = cacheStatus(headers["server-timing"]);
    if (code !== 200) return { utc, code, ms, edge, cache };
    const report = JSON.parse(body).data;
    const age = Date.parse(report.timestamp) - Date.parse(report.observedAt);
    return { utc, code, ms, edge, cache, age, stale: report.stale,
      status: report.status, handler: report.totalLatencyMs };
  } catch (error) {
    return { utc, code: 0, ms: Math.round(performance.now() - start), error: error.name };
  }
}

function unsafe(sample) {
  if (sample.status !== "operational") return false;
  return sample.stale !== false || !Number.isFinite(sample.age) || sample.age > 120_000 || sample.age < -5000;
}

async function run() {
  const start = await location();
  process.stdout.write(JSON.stringify(start) + "\n");
  const record = { start, samples };
  const save = () => writeFileSync("na-samples.json", JSON.stringify(record));
  save();
  if (!["US", "CA", "MX"].includes(start.country)) return;
  await verifyIsolation();
  for (let round = 0; round < 360; round++) {
    if (round) await sleep(2500);
    const sample = await measure();
    samples.push(sample);
    save();
    if (unsafe(sample) || sample.code === 429) throw new Error("Stop gate triggered");
    if (samples.slice(-5).filter(s => s.code !== 200).length >= 3) throw new Error("Repeated failures");
  }
  record.end = await location();
  save();
  if (record.end.country !== start.country) throw new Error("Runner geography changed");
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

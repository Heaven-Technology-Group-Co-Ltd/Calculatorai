import { get } from "node:https";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";

const candidate = "calculatorai-staging-p31-shared.fzaza555gg.workers.dev";
const control = "calculatorai-staging.fzaza555gg.workers.dev";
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

async function verifyIsolation(host) {
  const { code, body, headers } = await request(host, "/__staging/isolation");
  const gate = JSON.parse(body);
  const allowed = host === candidate ? gate.mode === "qa-reader" :
    gate.mode === "restricted" && gate.stripe === "test";
  if (code !== 200 || gate.isolated !== true || !allowed) {
    throw new Error("Staging isolation failed");
  }
  return headers["cf-ray"]?.split("-").at(-1);
}

function cacheStatus(header = "") {
  if (header.includes("snapshot_miss")) return "miss";
  if (header.includes("snapshot_hit")) return "hit";
  return /edge_(hit|miss|refresh)/.exec(header)?.[1] ?? "unknown";
}

function duration(timing, key) {
  const metric = timing.split(",").map(part => part.trim()).find(part => part.startsWith(key + ";dur="));
  return metric ? Number(metric.split("=")[1]) : null;
}

async function measure(host) {
  const utc = new Date().toISOString();
  const start = performance.now();
  try {
    const { body, code, ms, headers } = await request(host, "/api/status");
    const edge = headers["cf-ray"]?.split("-").at(-1);
    const timing = headers["server-timing"] ?? "";
    const cache = cacheStatus(timing);
    if (code !== 200) return { utc, code, ms, edge, cache };
    const report = JSON.parse(body).data;
    const age = Date.parse(report.timestamp) - Date.parse(report.observedAt);
    return { utc, code, ms, edge, cache, age, stale: report.stale,
      status: report.status, observedAt: report.observedAt,
      handler: duration(timing, "handler"), rpc: duration(timing, "snapshot_read"),
      lookup: duration(timing, "edge_lookup"), shield: duration(timing, "shield"), storedRpc: duration(timing, "stored_rpc"),
      sampleId: headers["x-qa-sample"] };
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
  const bangkok = process.argv.includes("--bkk");
  const allowed = bangkok ? ["TH"] : ["US", "CA", "MX"];
  if (!allowed.includes(start.country)) throw new Error("Probe outside requested region");
  const [, edge] = await Promise.all([verifyIsolation(control), verifyIsolation(candidate)]);
  const rounds = bangkok ? 1020 : plannedRounds(edge);
  record.preflightEdge = edge;
  save();
  await collect(rounds, save);
  record.end = await location();
  save();
  if (record.end.country !== start.country) throw new Error("Runner geography changed");
}

function plannedRounds(edge) {
  if (process.env.P31_COVERAGE !== "1") return 510;
  if (edge === "ORD") return 510;
  return ["MSP", "ATL"].includes(edge) ? 1020 : 0;
}

async function collect(rounds, save) {
  let next = performance.now();
  for (let round = 0; round < rounds; round++) {
    if (round) await sleep(Math.max(0, next - performance.now()));
    next = performance.now() + 2300;
    const pair = await Promise.all([measure(control), measure(candidate)]);
    samples.push(...pair.map((sample, index) => ({ ...sample, round, arm: index ? "p31" : "p3" })));
    save();
    if (pair.some(sample => unsafe(sample) || sample.code === 429)) throw new Error("Stop gate triggered");
    if (samples.slice(-10).filter(s => s.code !== 200).length >= 3) throw new Error("Repeated failures");
  }
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

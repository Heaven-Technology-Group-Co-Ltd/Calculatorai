import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { Agent, get } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const binary = root + "target/release/calculatorai-status" + (process.platform === "win32" ? ".exe" : "");
const agent = new Agent({ keepAlive: true, maxSockets: 32 });
const offline = process.argv.includes("--offline");
const container = process.argv.includes("--container");
const iterations = Number(process.env.P41_SAMPLES ?? 10000);
const concurrency = Number(process.env.P41_CONCURRENCY ?? 8);
const rounds = Number(process.env.P41_ROUNDS ?? 3);

function checkBounds(number, min, max) {
  if (!Number.isInteger(number) || number < min || number > max) throw new Error("Invalid benchmark configuration");
}

function request(path) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const call = get({ hostname: "127.0.0.1", port: 18041, path, agent, signal: AbortSignal.timeout(3000) }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("error", reject);
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolve({
        ms: performance.now() - start, code: response.statusCode, body,
        timing: response.headers["server-timing"],
      }));
    });
    call.on("error", reject);
  });
}

async function waitForService(child) {
  const start = performance.now();
  while (performance.now() - start < 8000) {
    if (child?.exitCode != null) throw new Error("Service stopped before benchmark");
    const reading = await request(offline ? "/api/health" : "/readyz").catch(() => null);
    if (reading?.code === 200) return performance.now() - start;
    await sleep(100);
  }
  throw new Error("No healthy local reader within eight seconds");
}

async function sample() {
  const start = performance.now();
  try {
    const response = await request("/api/status");
    const report = JSON.parse(response.body).data;
    const ok = response.code === 200 && report.stale === offline && Boolean(response.timing);
    return { ms: response.ms, code: response.code, ok, status: report.status, timing: response.timing };
  } catch (failure) {
    return { ms: performance.now() - start, code: 0, ok: false, reason: failure.name };
  }
}

async function round(n) {
  const samples = [];
  let next = 0;
  const start = performance.now();
  async function lane() {
    while (next++ < n) samples.push(await sample());
  }
  await Promise.all(Array.from({ length: concurrency }, lane));
  const seconds = (performance.now() - start) / 1000;
  const ordered = samples.map(s => s.ms).sort((a, b) => a - b);
  const percentile = p => Number(ordered[Math.ceil(n * p) - 1].toFixed(3));
  return { samples, summary: {
    n, seconds, rps: Math.round(n / seconds), failures: samples.filter(s => !s.ok).length,
    degraded: samples.filter(s => s.status === "degraded").length,
    p50: percentile(.50), p95: percentile(.95), p99: percentile(.99), max: percentile(1),
  } };
}

async function run() {
  checkBounds(iterations, 100, 100000);
  checkBounds(concurrency, 1, 32);
  checkBounds(rounds, 1, 10);
  if (!container && await request("/api/health").catch(() => null)) throw new Error("Local port already in use");
  const folder = root + "evidence/" + Date.now();
  mkdirSync(folder, { recursive: true });
  const child = container ? null : spawn(binary, offline ? ["--offline"] : [], {
    windowsHide: true, stdio: ["ignore", "ignore", "inherit"], env: {
      SystemRoot: process.env.SystemRoot, P41_QA_PUBLISHABLE_KEY: process.env.P41_QA_PUBLISHABLE_KEY,
    },
  });
  child?.on("error", failure => { console.error(failure.code); });
  try {
    const startupMs = await waitForService(child);
    const warmup = await round(100);
    if (warmup.summary.failures) throw new Error("Invalid status during warmup");
    const runs = [];
    for (let index = 1; index <= rounds; index++) {
      const batch = await round(iterations);
      runs.push(batch.summary);
      writeFileSync(folder + "/round-" + index + ".json", JSON.stringify(batch.samples));
      if (batch.summary.failures) process.exitCode = 1;
    }
    const counters = (await request("/metrics")).body;
    const refreshes = Number(/^status_refresh_total (\d+)$/m.exec(counters)?.[1]);
    if (!Number.isInteger(refreshes)) throw new Error("Refresh counter unavailable");
    writeFileSync(folder + "/metrics.txt", counters);
    const report = JSON.stringify({ offline, container, startupMs, concurrency, refreshes, runs }, null, 2);
    writeFileSync(folder + "/summary.json", report);
    process.stdout.write(report + "\n");
  } finally {
    agent.destroy();
    child?.kill();
  }
}

run().catch(failure => {
  console.error(failure.message);
  process.exitCode = 1;
});

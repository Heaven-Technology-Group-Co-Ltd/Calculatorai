import { get } from "node:https";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const control = "calculatorai-staging-p31-shared.fzaza555gg.workers.dev";
const candidate = "calculatorai-staging-p32.fzaza555gg.workers.dev";
const first = Date.parse("2026-12-20T16:04:30Z");
const root = ".wrangler/p32/bangkok";

function request(hostname) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const call = get({ hostname, path: "/api/status", family: 4, agent: false,
      signal: AbortSignal.timeout(10000) }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("error", reject);
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolve({
        ms: performance.now() - start, code: response.statusCode, headers: response.headers, body,
      }));
    });
    call.on("error", reject);
  });
}

async function sample(hostname) {
  const start = performance.now();
  try {
    const { ms, code, headers, body } = await request(hostname);
    const edge = headers["cf-ray"]?.split("-").at(-1);
    if (code !== 200) return { ms, code, edge };
    const report = JSON.parse(body).data;
    const timing = headers["server-timing"] ?? "";
    return {
      ms, code, edge, mode: /edge_(hit|miss|refresh)/.exec(timing)?.[1],
      status: report.status, stale: report.stale, observedAt: report.observedAt,
      age: Date.parse(report.timestamp) - Date.parse(report.observedAt),
      handler: report.totalLatencyMs, timing,
    };
  } catch (failure) {
    return { code: 0, ms: performance.now() - start, reason: failure.name };
  }
}

async function run() {
  const utc = Date.now();
  const index = Math.round((utc - first) / 300000);
  const due = first + index * 300000;
  if (index < 0 || index >= 2016 || Math.abs(utc - due) > 14000) return;
  const path = root + "/" + index + ".json";
  if (existsSync(path)) return;
  mkdirSync(root, { recursive: true });
  const [p31, p32] = await Promise.all([sample(control), sample(candidate)]);
  writeFileSync(path, JSON.stringify({ utc, due, p31, p32 }), { flag: "wx" });
}

run().catch(failure => {
  console.error(failure.name);
  process.exitCode = 1;
});

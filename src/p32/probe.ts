import { baseline, candidate } from "./regions";

function duration(header: string, metric: string) {
  const field = header.split(",").map(part => part.trim()).find(part => part.startsWith(metric + ";dur="));
  return field ? Number(field.split("=")[1]) : null;
}

function cacheMode(timing: string) {
  return /edge_(hit|miss|refresh)/.exec(timing)?.[1] ?? "unknown";
}

export async function measure(host: typeof baseline | typeof candidate) {
  const start = performance.now();
  try {
    const response = await fetch(host + "/api/status", {
      signal: AbortSignal.timeout(10000), redirect: "manual",
    });
    const raw = await response.text();
    const ms = performance.now() - start;
    const edge = response.headers.get("cf-ray")?.split("-").at(-1);
    const timing = response.headers.get("server-timing") ?? "";
    const reading = { ms, edge, code: response.status, mode: cacheMode(timing) };
    if (!response.ok) return reading;
    const report = JSON.parse(raw).data;
    return {
      ...reading, handler: duration(timing, "handler"), rpc: duration(timing, "snapshot_read"),
      replica: duration(timing, "replica"), shield: duration(timing, "shield"),
      region: response.headers.get("x-qa-region"), colo: response.headers.get("x-qa-colo"),
      age: Date.parse(report.timestamp) - Date.parse(report.observedAt),
      observedAt: report.observedAt, stale: report.stale, status: report.status,
    };
  } catch (failure) {
    return { code: 0, ms: performance.now() - start, reason: failure instanceof Error ? failure.name : "failure" };
  }
}

export async function pair() {
  const utc = Date.now();
  const [p31, p32] = await Promise.all([measure(baseline), measure(candidate)]);
  return { utc, p31, p32 };
}

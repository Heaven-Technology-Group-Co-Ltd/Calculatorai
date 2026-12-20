import { createBurstLimiter } from "../lib/burst-limiter";
import { publicReport, snapshot, type Snapshot } from "../lib/status/snapshot-contract";
import { candidate, nearest, qa, station, stations, type Bindings, type Region } from "./regions";
export { ColdLab } from "./lab";

const take = createBurstLimiter({ max: 30, windowMs: 60000, maxClients: 5000 });
type Context = { waitUntil(job: Promise<void>): void };
const key = candidate + "/__internal/qa/snapshot/v1";

async function local(cache: Cache) {
  try {
    const response = await cache.match(key);
    if (response) return snapshot.parse(await response.json());
  } catch {
    console.warn("QA cache lookup failed");
  }
  return null;
}

async function remember(cache: Cache, report: Snapshot) {
  try {
    await cache.put(key, Response.json(report, { headers: { "Cache-Control": "public, max-age=10" } }));
  } catch {
    console.warn("QA cache insert failed");
  }
}

async function replica(env: Bindings, region: Region) {
  const response = await station(env, region, true).fetch("https://private/read");
  if (!response.ok) throw new Error("Replica unavailable");
  return snapshot.nullable().parse(await response.json());
}

async function status(request: Request, env: Bindings, ctx: Context) {
  const started = Date.now();
  const cf = (request as Request & { cf?: { colo?: string; continent?: string } }).cf;
  const colo = cf?.colo ?? "unknown";
  const region = nearest(colo, cf?.continent ?? "");
  const cache = (caches as CacheStorage & { default: Cache }).default;
  const hit = await local(cache);
  const readAt = Date.now();
  const report = hit ?? await replica(env, region);
  const now = Date.now();
  const body = publicReport(report, now, started);
  if (report && !hit && !body.stale) ctx.waitUntil(remember(cache, report));
  const path = hit ? "edge_hit" : "edge_miss, replica;dur=" + (now - readAt);
  return Response.json({ success: true, data: body }, { headers: {
    "Cache-Control": "no-store", "X-QA-Colo": colo, "X-QA-Region": region,
    "Server-Timing": path + ", edge_lookup;dur=" + (readAt - started) + ", handler;dur=" + (Date.now() - started),
  } });
}

async function control(request: Request, env: Bindings, url: URL) {
  if (!env.LAB_TOKEN || request.headers.get("authorization") !== "Bearer " + env.LAB_TOKEN.trim()) {
    return new Response(null, { status: 403 });
  }
  const name = stations.find(label => label === url.searchParams.get("station"));
  if (!name) return new Response(null, { status: 400 });
  const stub = station(env, name);
  if (request.method === "GET") return stub.fetch("https://private/rows" + url.search);
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (url.searchParams.has("stop")) return stub.fetch("https://private/stop", { method: "POST" });
  const start = Number(url.searchParams.get("start"));
  if (!Number.isSafeInteger(start) || start % 300000 !== 0) return new Response(null, { status: 400 });
  return stub.fetch("https://private/arm", { method: "POST", body: JSON.stringify({ start, name }) });
}

async function route(request: Request, env: Bindings, ctx: Context) {
  if (env.QA_ORIGIN !== qa || !env.QA_PUBLISHABLE_KEY?.startsWith("sb_publishable_")) {
    return new Response(null, { status: 503 });
  }
  const url = new URL(request.url);
  if (url.pathname === "/__lab") return control(request, env, url);
  if (request.method !== "GET" || url.pathname !== "/api/status") return new Response(null, { status: 404 });
  if (!take(request.headers.get("cf-connecting-ip") ?? "unknown").allowed) return new Response(null, { status: 429 });
  return status(request, env, ctx);
}

const worker = {
  async fetch(request: Request, env: Bindings, ctx: Context) {
    try {
      return await route(request, env, ctx);
    } catch {
      return Response.json({ success: false, error: "QA lab unavailable" }, { status: 503 });
    }
  },
};
export default worker;

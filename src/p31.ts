import { createBurstLimiter } from "./lib/burst-limiter";
import { edgeSnapshot, type EdgeScope } from "./lib/status/edge-snapshot";
import { publicReport } from "./lib/status/snapshot-contract";

type Bindings = { QA_ORIGIN: string; QA_PUBLISHABLE_KEY: string };
type Context = Pick<EdgeScope, "waitUntil">;
const qa = "https://bbsqdzlzusljoglencmn.supabase.co";
const takeSlot = createBurstLimiter({ max: 30, windowMs: 60_000, maxClients: 5000 });

function reader(key: string) {
  return async () => {
    const response = await fetch(qa + "/rest/v1/rpc/status_p2_read", {
      method: "POST", headers: { apikey: key.trim(), "Content-Type": "application/json" },
      body: "{}", redirect: "manual", signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error("RPC " + response.status);
    return response.json();
  };
}

async function serve(scope: EdgeScope, start: number) {
  const record = await edgeSnapshot(scope);
  const report = publicReport(record.report, Date.now(), start);
  const response = Response.json({ success: true, data: report });
  const metric = record.mode === "miss" ? "snapshot_read" : "stored_rpc";
  response.headers.set("Server-Timing", [
    "edge_" + record.mode, "edge_lookup;dur=" + record.lookupMs.toFixed(2),
    metric + ";dur=" + record.rpcMs.toFixed(2), "handler;dur=" + (Date.now() - start),
  ].join(", "));
  response.headers.set("X-QA-Sample", record.sampleId);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function isolated(env: Bindings) {
  return env.QA_ORIGIN === qa && env.QA_PUBLISHABLE_KEY?.startsWith("sb_publishable_");
}

async function status(request: Request, env: Bindings, ctx: Context) {
  const start = Date.now();
  const slot = takeSlot(request.headers.get("cf-connecting-ip") ?? "unknown", start);
  if (!slot.allowed) return new Response(null, { status: 429, headers: { "Retry-After": String(slot.retryAfter) } });
  try {
    return await serve({
      cache: (caches as CacheStorage & { default: Cache }).default,
      read: reader(env.QA_PUBLISHABLE_KEY),
      waitUntil: work => ctx.waitUntil(work),
    }, start);
  } catch (failure) {
    const reason = failure instanceof Error ? failure : new Error();
    const code = /^RPC [0-9]{3}$/.test(reason.message) ? reason.message : reason.name;
    return Response.json({ success: false, error: "QA snapshot unavailable", code }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}

export default {
  fetch(request: Request, env: Bindings, ctx: Context) {
    if (!isolated(env)) return new Response(null, { status: 503 });
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const path = new URL(request.url).pathname;
    if (path === "/__staging/isolation") return Response.json({ isolated: true, mode: "qa-reader" });
    if (path !== "/api/status") return new Response(null, { status: 404 });
    return status(request, env, ctx);
  },
};

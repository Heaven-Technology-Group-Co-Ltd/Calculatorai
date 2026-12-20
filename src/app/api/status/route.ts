/**
 * GET /api/status
 *
 * Public. Checks every service, persists each result to `health_checks`,
 * and returns current status plus uptime stats for 24h / 7d / 30d.
 */
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { readMaintenanceState } from "@/lib/admin/state";
import { successResponse, serverErrorResponse } from "@/lib/api-response";
import { getClientIpFromHeaders } from "@/lib/client-ip";
import { createBurstLimiter } from "@/lib/burst-limiter";
import { getRuntimeHealth } from "@/lib/runtime-health";
import { StatusTiming } from "@/lib/status/status-timing";
import { SERVICES, type ServiceKey as Service, type ServiceCheck, type ServiceRangeStats, type RangeStats } from "@/lib/status/status-model";

export const dynamic = "force-dynamic";

const RANGE_MS = {
  "24h": 24 * 3_600_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
} as const;

const round1 = (n: number) => Math.round(n * 10) / 10;

// Static, service-specific messages only — upstream error text (PostgREST,
// Stripe SDK, socket errors) must not reach the public status page; details stay in server logs.
function fail(start: number, err: unknown, message: string): ServiceCheck {
  console.error("[Status] Check failed:", err);
  return {
    status: "error",
    latencyMs: Date.now() - start,
    message,
  };
}

function withTimeout<T>(promise: Promise<T> | PromiseLike<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

let emailProbeCache: { check: ServiceCheck; at: number } | null = null;
const EMAIL_PROBE_TTL = 60_000;
let stripeCache: { result: ServiceCheck; at: number } | null = null;
const STRIPE_TTL = 60_000;

async function checkSupabase(db: SupabaseClient): Promise<ServiceCheck> {
  const start = Date.now();
  try {
    const { error } = await withTimeout(
      db.from("health_checks").select("id").limit(1),
      3_000,
      "Supabase timeout",
    );
    if (error) throw error;
    return { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    return fail(start, err, "Database connection failed");
  }
}

async function checkStripe(timing: StatusTiming): Promise<ServiceCheck> {
  if (stripeCache && Date.now() - stripeCache.at < STRIPE_TTL) {
    timing.mark("stripe_hit");
    return stripeCache.result;
  }
  const start = Date.now();
  let result: ServiceCheck;
  try {
    const { getStripe } = await import("@/lib/stripe");
    await withTimeout(getStripe().balance.retrieve(), 3_000, "Stripe timeout");
    result = { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    result = fail(start, err, "Stripe API unreachable");
  }
  stripeCache = { result, at: Date.now() };
  return result;
}

async function checkEmail(timing: StatusTiming): Promise<ServiceCheck> {
  if (emailProbeCache && Date.now() - emailProbeCache.at < EMAIL_PROBE_TTL) {
    timing.mark("email_hit");
    return emailProbeCache.check;
  }
  const start = Date.now();
  let check: ServiceCheck;
  try {
    if (!process.env.EMAIL_API_KEY?.trim()) return { status: "error", latencyMs: 0, message: "Email API not configured" };
    const response = await fetch("https://api.resend.com", { signal: AbortSignal.timeout(3_000) });
    if (!response.ok) throw new Error(`Email API returned ${response.status}`);
    check = { status: "ok", latencyMs: Date.now() - start, message: "API reachable; email delivery not verified" };
  } catch (err) {
    check = fail(start, err, "Email API unreachable");
  }
  emailProbeCache = { check, at: Date.now() };
  return check;
}

// In-process runtime probe. A serverless function must not call its own HTTP
// endpoint: the nested invocation added a cold-start hop and read a stale env
// name (NEXT_PUBLIC_URL), so the check reported "unreachable" on a healthy app.
function checkNextjs(): ServiceCheck {
  const start = Date.now();
  const { ok } = getRuntimeHealth();
  return ok
    ? { status: "ok", latencyMs: Date.now() - start }
    : { status: "error", latencyMs: Date.now() - start, message: "Runtime uptime unavailable" };
}

function summarize(
  rows: { service: string; status: string; latency_ms: number }[],
): RangeStats {
  const activeRows = rows.filter((r) => (SERVICES as readonly string[]).includes(r.service));
  const services: Record<string, ServiceRangeStats> = {};
  for (const s of SERVICES) {
    const rs = activeRows.filter((r) => r.service === s);
    const ok = rs.filter((r) => r.status === "ok").length;
    services[s] = {
      // health_checks rows are written only when the status page is polled;
      // null means no samples in range, not 100% uptime.
      uptimePct: rs.length ? round1((ok / rs.length) * 100) : null,
      avgLatencyMs: rs.length
        ? Math.round(rs.reduce((sum, r) => sum + (r.latency_ms ?? 0), 0) / rs.length)
        : 0,
      checks: rs.length,
      incidents: rs.length - ok,
    };
  }
  const allOk = activeRows.filter((r) => r.status === "ok").length;
  return {
    uptimePct: activeRows.length ? round1((allOk / activeRows.length) * 100) : null,
    avgLatencyMs: activeRows.length
      ? Math.round(activeRows.reduce((sum, r) => sum + (r.latency_ms ?? 0), 0) / activeRows.length)
      : 0,
    checks: activeRows.length,
    incidents: activeRows.length - allOk,
    services,
  };
}

async function buildStats(
  timing: StatusTiming,
  db: SupabaseClient,
): Promise<Record<keyof typeof RANGE_MS, RangeStats>> {
  let rows: { service: string; status: string; latency_ms: number; created_at: string }[] = [];
  try {
    const { data: history, error } = await timing.measure("stats_read", () => db
      .from("health_checks")
      .select("service,status,latency_ms,created_at")
      .gte("created_at", new Date(Date.now() - RANGE_MS["30d"]).toISOString())
      .order("created_at", { ascending: false })
      // ponytail: capped scan fine at status-page traffic; move to SQL rpc when volume grows.
      .limit(10_000));
    if (error) timing.mark("stats_error");
    rows = history ?? [];
  } catch (err) {
    timing.mark("stats_error");
    console.error("[Status] Stats query failed:", err);
  }

  const stopCompute = timing.start("stats_compute");
  const out = {} as Record<keyof typeof RANGE_MS, RangeStats>;
  for (const [range, ms] of Object.entries(RANGE_MS) as [keyof typeof RANGE_MS, number][]) {
    const cutoff = Date.now() - ms;
    out[range] = summarize(rows.filter((r) => new Date(r.created_at).getTime() >= cutoff));
  }
  stopCompute();
  return out;
}

// Stats cache — 60s TTL to avoid 10k-row scan on every request
let statsCache: { data: Record<keyof typeof RANGE_MS, RangeStats>; at: number } | null = null;
const STATS_TTL = 60_000;

// Whole-payload cache. proxy.ts forces `Cache-Control: no-store`, so in-process
// reuse is the only way to keep burst traffic off Supabase/Stripe/SMTP.
let probesCache: {
  checks: Record<Service, ServiceCheck>;
  stats: Record<keyof typeof RANGE_MS, RangeStats>;
  at: number;
} | null = null;
const STATUS_TTL = 30_000;

// Per-IP burst guard. In-process on purpose: src/lib/rate-limiter.ts is
// Supabase-backed and fail-open, so it cannot short-circuit before the probes
// it exists to protect, and it would add the round trip it is meant to save.
const takeStatusSlot = createBurstLimiter({ max: 30, windowMs: 60_000, maxClients: 5_000 });

async function collectChecks(db: SupabaseClient, timing: StatusTiming): Promise<Record<Service, ServiceCheck>> {
  const [supabaseCheck, stripeCheck, smtpCheck] = await Promise.all([
    timing.measure("db", () => checkSupabase(db)),
    timing.measure("stripe", () => checkStripe(timing)),
    timing.measure("email", () => checkEmail(timing)),
  ]);
  const stopRuntime = timing.start("runtime");
  const nextjs = checkNextjs();
  stopRuntime();
  return {
    supabase: supabaseCheck,
    stripe: stripeCheck,
    smtp: smtpCheck,
    nextjs,
  };
}

let lastPruneAt = 0;

async function pruneIfDue(db: SupabaseClient, timing: StatusTiming, start: number) {
  if (start - lastPruneAt < 3_600_000) return;
  lastPruneAt = start;
  const { error } = await timing.measure("prune", () => db.rpc("prune_old_health_checks"));
  if (!error) return;
  timing.mark("prune_error");
  if (error.code !== "PGRST202" && error.code !== "42883") console.error("[Status] Prune failed:", error);
}

async function readSnapshot(db: SupabaseClient, timing: StatusTiming, start: number) {
  if (probesCache && start - probesCache.at < STATUS_TTL) {
    timing.mark("snapshot_hit");
    return probesCache;
  }
  timing.mark("snapshot_miss");
  await pruneIfDue(db, timing, start);
  const checks = await timing.measure("probes", () => collectChecks(db, timing));
  const { error } = await timing.measure("insert", () => db.from("health_checks").insert(
    (Object.entries(checks) as [Service, ServiceCheck][]).map(([service, check]) => ({
      service,
      status: check.status,
      latency_ms: check.latencyMs,
      details: check.message ? { message: check.message } : {},
    })),
  ));
  if (error) {
    timing.mark("insert_error");
    console.error("[Status] Persist failed:", error);
  }

  const statsAt = Date.now();
  if (!statsCache || statsAt - statsCache.at > STATS_TTL) {
    statsCache = { data: await buildStats(timing, db), at: statsAt };
  } else {
    timing.mark("stats_hit");
  }
  probesCache = { checks, stats: statsCache.data, at: statsAt };
  return probesCache;
}

export async function GET(request: Request) {
  const start = Date.now();
  const timing = new StatusTiming();
  const stopGuard = timing.start("guard");
  const slot = takeStatusSlot(getClientIpFromHeaders(request.headers), start);
  stopGuard();
  if (!slot.allowed) {
    return timing.finish(NextResponse.json(
      { success: false, error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(slot.retryAfter) } },
    ));
  }

  try {
    const stopClient = timing.start("client");
    const db = getSupabaseAdmin();
    stopClient();
    const state = await timing.measure("maintenance", () =>
      readMaintenanceState((marker) => timing.mark(marker)));
    const snapshot = await readSnapshot(db, timing, start);

    const allOk =
      SERVICES.every((s) => snapshot.checks[s].status === "ok") && !state.maintenanceMode;

    const statusReport = {
      status: allOk ? ("operational" as const) : ("degraded" as const),
      maintenanceMode: state.maintenanceMode,
      maintenanceMessage: state.maintenanceMessage,
      checks: snapshot.checks,
      stats: snapshot.stats,
      totalLatencyMs: Date.now() - start,
      timestamp: new Date().toISOString(),
    };

    // Always 200: data.status distinguishes operational/degraded. A 503 here
    // reads as whole-endpoint outage to external monitors and skews the stats.
    const stopJson = timing.start("json");
    const response = successResponse(statusReport);
    stopJson();
    return timing.finish(response);
  } catch (err) {
    console.error("[Status] Error:", err);
    return timing.finish(serverErrorResponse());
  }
}

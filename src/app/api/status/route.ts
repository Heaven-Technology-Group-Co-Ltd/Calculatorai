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
import { SERVICES, type ServiceKey as Service, type ServiceCheck } from "@/lib/status/status-model";
import { HISTORY_WINDOW, summarizeHistory } from "./history-summary";

export const dynamic = "force-dynamic";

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

async function withTimeout<T>(probe: (signal: AbortSignal) => PromiseLike<T>, message: string): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(message));
    }, 3_000);
  });
  try {
    return await Promise.race([probe(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function newer(generation: number, cached: { generation: number } | null) {
  return !cached || generation > cached.generation;
}

type CachedCheck = { check: ServiceCheck; at: number; generation: number };
let emailProbeCache: CachedCheck | null = null;
const EMAIL_PROBE_TTL = 60_000;
let stripeCache: CachedCheck | null = null;
const STRIPE_TTL = 60_000;

async function checkSupabase(db: SupabaseClient): Promise<ServiceCheck> {
  const start = Date.now();
  try {
    const { error } = await withTimeout(
      signal => db.from("health_checks").select("id").abortSignal(signal).limit(1),
      "Supabase timeout",
    );
    if (error) throw error;
    return { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    return fail(start, err, "Database connection failed");
  }
}

async function checkStripe(generation: number): Promise<ServiceCheck> {
  if (stripeCache && Date.now() - stripeCache.at < STRIPE_TTL) return stripeCache.check;
  const start = Date.now();
  let check: ServiceCheck;
  try {
    const { getStripe } = await import("@/lib/stripe");
    await withTimeout(() => getStripe().balance.retrieve({}, { timeout: 3_000, maxNetworkRetries: 0 }), "Stripe timeout");
    check = { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    check = fail(start, err, "Stripe API unreachable");
  }
  if (newer(generation, stripeCache)) stripeCache = { check, generation, at: Date.now() };
  return check;
}

async function fetchEmailStatus(signal: AbortSignal) {
  const response = await fetch("https://api.resend.com", { signal });
  if (!response.ok) throw new Error(`Email API returned ${response.status}`);
}

async function checkEmail(generation: number): Promise<ServiceCheck> {
  if (emailProbeCache && Date.now() - emailProbeCache.at < EMAIL_PROBE_TTL) return emailProbeCache.check;
  const start = Date.now();
  let check: ServiceCheck;
  try {
    if (!process.env.EMAIL_API_KEY?.trim()) return { status: "error", latencyMs: 0, message: "Email API not configured" };
    await withTimeout(fetchEmailStatus, "Email timeout");
    check = { status: "ok", latencyMs: Date.now() - start, message: "API reachable; email delivery not verified" };
  } catch (err) {
    check = fail(start, err, "Email API unreachable");
  }
  if (newer(generation, emailProbeCache)) emailProbeCache = { check, generation, at: Date.now() };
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

type HistorySummary = ReturnType<typeof summarizeHistory>;
type Snapshot = { checks: Record<Service, ServiceCheck>; stats: HistorySummary; at: number; generation: number };
let statsCache: { stats: HistorySummary; at: number; generation: number } | null = null;
const STATS_TTL = 60_000;
let probesCache: Snapshot | null = null;
let sequence = 0;
const STATUS_TTL = 30_000;

// Per-IP burst guard. In-process on purpose: src/lib/rate-limiter.ts is
// Supabase-backed and fail-open, so it cannot short-circuit before the probes
// it exists to protect, and it would add the round trip it is meant to save.
const takeStatusSlot = createBurstLimiter({ max: 30, windowMs: 60_000, maxClients: 5_000 });

async function collectChecks(db: SupabaseClient, generation: number): Promise<Record<Service, ServiceCheck>> {
  const [supabaseCheck, stripeCheck, smtpCheck] = await Promise.all([
    checkSupabase(db),
    checkStripe(generation),
    checkEmail(generation),
  ]);
  return {
    supabase: supabaseCheck,
    stripe: stripeCheck,
    smtp: smtpCheck,
    nextjs: checkNextjs(),
  };
}

let lastPruneAt = 0;

async function readStats(db: SupabaseClient, at: number, generation: number) {
  if (statsCache && at - statsCache.at <= STATS_TTL) return statsCache.stats;
  try {
    const { data: history, error } = await db.from("health_checks")
      .select("service,status,latency_ms,created_at")
      .gte("created_at", new Date(at - HISTORY_WINDOW).toISOString())
      .order("created_at", { ascending: false })
      .limit(10_000);
    if (error) throw error;
    const stats = summarizeHistory(history ?? [], Date.now());
    if (newer(generation, statsCache)) statsCache = { stats, at, generation };
    return stats;
  } catch (error) {
    console.error("[Status] Stats query failed:", error);
    return summarizeHistory([], at);
  }
}

async function pruneIfDue(db: SupabaseClient, start: number) {
  if (start - lastPruneAt < 3_600_000) return;
  lastPruneAt = start;
  const { error } = await db.rpc("prune_old_health_checks");
  if (error && error.code !== "PGRST202" && error.code !== "42883") console.error("[Status] Prune failed:", error);
}

async function readSnapshot(db: SupabaseClient, start: number): Promise<Snapshot> {
  if (probesCache && start - probesCache.at < STATUS_TTL) return probesCache;
  const generation = ++sequence;
  const [checks] = await Promise.all([collectChecks(db, generation), pruneIfDue(db, start)]);
  const { error } = await db.from("health_checks").insert(
    SERVICES.map(service => ({
      service,
      status: checks[service].status,
      latency_ms: checks[service].latencyMs,
      details: checks[service].message ? { message: checks[service].message } : {},
    })),
  );
  if (error) console.error("[Status] Persist failed:", error);
  const at = Date.now();
  const stats = await readStats(db, at, generation);
  const snapshot = { checks, stats, at, generation };
  if (newer(generation, probesCache)) probesCache = snapshot;
  return snapshot;
}

export async function GET(request: Request) {
  const start = Date.now();
  const slot = takeStatusSlot(getClientIpFromHeaders(request.headers), start);
  if (!slot.allowed) {
    return NextResponse.json(
      { success: false, error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(slot.retryAfter) } },
    );
  }

  try {
    const db = getSupabaseAdmin();
    const state = await readMaintenanceState();
    const snapshot = await readSnapshot(db, start);

    const allOk =
      SERVICES.every((s) => snapshot.checks[s].status === "ok") && !state.maintenanceMode;

    const data = {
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
    return successResponse(data);
  } catch (err) {
    console.error("[Status] Error:", err);
    return serverErrorResponse();
  }
}

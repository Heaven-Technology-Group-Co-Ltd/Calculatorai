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
import { collectChecks } from "@/lib/status/probes";
import { snapshotResponse } from "@/lib/status/snapshot-reader";
import { StatusTiming } from "@/lib/status/status-timing";
import { SERVICES, type ServiceKey as Service, type ServiceCheck } from "@/lib/status/status-model";
import { HISTORY_WINDOW, summarizeHistory } from "./history-summary";

export const dynamic = "force-dynamic";

function newer(generation: number, cached: { generation: number } | null) {
  return !cached || generation > cached.generation;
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

async function readStats(db: SupabaseClient, at: number, generation: number, timing: StatusTiming) {
  if (statsCache && at - statsCache.at <= STATS_TTL) {
    timing.mark("stats_hit");
    return statsCache.stats;
  }
  try {
    const { data: history, error } = await timing.measure("stats_read", () => db.from("health_checks")
      .select("service,status,latency_ms,created_at")
      .gte("created_at", new Date(at - HISTORY_WINDOW).toISOString())
      .order("created_at", { ascending: false })
      .limit(10_000));
    if (error) throw error;
    const stopCompute = timing.start("stats_compute");
    const stats = summarizeHistory(history ?? [], Date.now());
    stopCompute();
    if (newer(generation, statsCache)) statsCache = { stats, at, generation };
    return stats;
  } catch (error) {
    timing.mark("stats_error");
    console.error("[Status] Stats query failed:", error);
    return summarizeHistory([], at);
  }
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
  const generation = ++sequence;
  const [checks] = await Promise.all([
    timing.measure("probes", () => collectChecks(db, timing)),
    pruneIfDue(db, timing, start),
  ]);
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

  const at = Date.now();
  const stats = await readStats(db, at, generation, timing);
  const snapshot = { checks, stats, at, generation };
  if (newer(generation, probesCache)) probesCache = snapshot;
  return snapshot;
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
    if (process.env.STATUS_SOURCE === "scheduled") return await snapshotResponse(db, timing, start);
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

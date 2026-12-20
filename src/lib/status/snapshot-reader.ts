import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { successResponse } from "@/lib/api-response";
import { SERVICES, type StatusData } from "./status-model";
import type { StatusTiming } from "./status-timing";

const metrics = z.object({
  checks: z.number().int().nonnegative(),
  incidents: z.number().int().nonnegative(),
  avgLatencyMs: z.number().nonnegative(),
  uptimePct: z.number().min(0).max(100).nullable(),
});
const service = z.enum(SERVICES);
const check = z.object({
  status: z.enum(["ok", "error"]),
  latencyMs: z.number().nonnegative(),
  message: z.string().optional(),
});
const snapshot = z.object({
  observedAt: z.iso.datetime({ offset: true }),
  maintenanceMode: z.boolean(),
  checks: z.record(service, check),
  stats: z.record(z.enum(["24h", "7d", "30d"]), metrics.extend({ services: z.record(service, metrics) })),
});

type Snapshot = z.infer<typeof snapshot>;
let cached: { report: Snapshot; at: number } | undefined;

async function readOrigin(db: SupabaseClient, timing: StatusTiming) {
  timing.mark("snapshot_miss");
  const { data: report, error } = await timing.measure("snapshot_read", () =>
    db.rpc("status_p2_read").abortSignal(AbortSignal.timeout(3000)));
  if (error) throw new Error("Status snapshot unavailable");
  return report === null ? null : snapshot.parse(report);
}

async function loadSnapshot(db: SupabaseClient, timing: StatusTiming, start: number) {
  if (cached && start - cached.at >= 0 && start - cached.at < 10_000) {
    timing.mark("snapshot_hit");
    return cached.report;
  }
  const parsed = await readOrigin(db, timing);
  if (parsed && (!cached || start >= cached.at)) cached = { report: parsed, at: start };
  return parsed;
}

function unknownChecks() {
  return Object.fromEntries(SERVICES.map(key => [key, { status: "unknown" as const, latencyMs: 0 }]));
}

function emptyStats() {
  const empty = { checks: 0, incidents: 0, avgLatencyMs: 0, uptimePct: null };
  const range = { ...empty, services: Object.fromEntries(SERVICES.map(key => [key, empty])) };
  return { "24h": range, "7d": range, "30d": range };
}

function publicReport(report: Snapshot | null, now: number, start: number): StatusData {
  const age = report ? now - Date.parse(report.observedAt) : Infinity;
  const stale = age > 120_000 || age < -5000;
  const checks = !report || stale ? unknownChecks() : report.checks;
  const maintenanceMode = report?.maintenanceMode ?? false;
  const healthy = SERVICES.every(key => checks[key].status === "ok");
  return {
    status: healthy && !maintenanceMode ? "operational" : "degraded",
    checks, maintenanceMode, maintenanceMessage: null, stale,
    observedAt: report?.observedAt ?? null,
    stats: report?.stats ?? emptyStats(),
    timestamp: new Date(now).toISOString(),
    totalLatencyMs: now - start,
  };
}

export async function snapshotResponse(
  db: SupabaseClient, timing: StatusTiming, start: number, reader: "origin" | "cached" = "cached",
) {
  const latest = reader === "origin" ? await readOrigin(db, timing) : await loadSnapshot(db, timing, start);
  const report = publicReport(latest, Date.now(), start);
  const stopJson = timing.start("json");
  const response = successResponse(report);
  stopJson();
  response.headers.set("Cache-Control", "no-store");
  return timing.finish(response);
}

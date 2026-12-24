import { z } from "zod";
import { SERVICES, type StatusData } from "./status-model";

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
export const snapshot = z.object({
  observedAt: z.iso.datetime({ offset: true }),
  maintenanceMode: z.boolean(),
  checks: z.record(service, check),
  stats: z.record(z.enum(["24h", "7d", "30d"]), metrics.extend({ services: z.record(service, metrics) })),
});

export type Snapshot = z.infer<typeof snapshot>;
function unknownChecks() {
  return Object.fromEntries(SERVICES.map(key => [key, { status: "unknown" as const, latencyMs: 0 }]));
}

function emptyStats() {
  const empty = { checks: 0, incidents: 0, avgLatencyMs: 0, uptimePct: null };
  const range = { ...empty, services: Object.fromEntries(SERVICES.map(key => [key, empty])) };
  return { "24h": range, "7d": range, "30d": range };
}

export function publicReport(report: Snapshot | null, now: number, start: number): StatusData {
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

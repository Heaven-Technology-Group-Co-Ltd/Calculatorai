import type { SupabaseClient } from "@supabase/supabase-js";
import { successResponse } from "@/lib/api-response";
import { publicReport, snapshot, type Snapshot } from "./snapshot-contract";
import type { StatusTiming } from "./status-timing";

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

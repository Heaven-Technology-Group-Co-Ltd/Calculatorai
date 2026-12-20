import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { recommend, selectReader } from "../canary";
import { StatusTiming } from "../status-timing";
import type { StatusData } from "../status-model";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function drill(db: SupabaseClient) {
  vi.stubEnv("STATUS_TIMING", "1");
  const { snapshotResponse } = await import("../snapshot-reader");
  const read = async (stage: 0 | 1 | 5 | 25 | 100) => {
    const reader = selectReader(stage, 0);
    const response = await snapshotResponse(db, new StatusTiming(), Date.now(), reader);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { data: report }: { data: StatusData } = await response.json();
    expect(report.stale).toBe(false);
    expect(report.observedAt).toBeTruthy();
    const { checks, maintenanceMode, stats, status, observedAt } = report;
    return { snapshot: { checks, maintenanceMode, stats, status, observedAt },
      timing: response.headers.get("server-timing") };
  };
  const baseline = await read(0);
  expect(baseline.timing).toContain("snapshot_miss");
  for (const stage of [1, 5, 25, 100] as const) {
    const candidate = await read(stage);
    expect(candidate.snapshot).toEqual(baseline.snapshot);
    expect(candidate.timing).toContain(stage === 1 ? "snapshot_miss" : "snapshot_hit");
  }
  const start = performance.now();
  const decision = recommend({ singleWriter: true, parity: false, falseGreen: false,
    accessViolation: false, duplicateCharge: false }, null);
  if (decision.action !== "rollback") throw new Error("Failed to revert");
  const restored = await read(decision.next);
  const elapsed = performance.now() - start;
  expect(restored.timing).toContain("snapshot_miss");
  expect(restored.snapshot).toEqual(baseline.snapshot);
  return elapsed;
}

it("does not reuse cached green after rollback, even on origin failure", async () => {
  const { snapshotResponse } = await import("../snapshot-reader");
  const keys = ["supabase", "stripe", "smtp", "nextjs"];
  const metrics = { checks: 1, incidents: 0, avgLatencyMs: 20, uptimePct: 100 };
  const services = Object.fromEntries(keys.map(key => [key, metrics]));
  const summary = { ...metrics, checks: 4, services };
  const snapshot = {
    observedAt: new Date().toISOString(), maintenanceMode: false,
    checks: Object.fromEntries(keys.map(key => [key, { status: "ok", latencyMs: 20 }])),
    stats: { "24h": summary, "7d": summary, "30d": summary },
  };
  const abortSignal = vi.fn()
    .mockResolvedValueOnce({ data: snapshot })
    .mockResolvedValueOnce({ data: { ...snapshot, maintenanceMode: true } })
    .mockResolvedValueOnce({ error: new Error("timeout") })
    .mockResolvedValueOnce({ data: null });
  const rpc = vi.fn(() => ({ abortSignal }));
  const db = { rpc } as unknown as SupabaseClient;
  const read = (stage: 0 | 1) => snapshotResponse(db, new StatusTiming(), Date.now(), selectReader(stage, 0));
  expect((await (await read(1)).json()).data.status).toBe("operational");
  expect((await (await read(0)).json()).data.status).toBe("degraded");
  await expect(read(0)).rejects.toThrow("Status snapshot unavailable");
  expect((await (await read(0)).json()).data).toMatchObject({ stale: true, status: "degraded" });
  expect(rpc.mock.calls).toEqual(Array(4).fill(["status_p2_read"]));
});

it.runIf(process.env.P3_QA_DRILL === "1")("rehearses read-only rollback against isolated QA", async () => {
  const key = process.env.P3_QA_PUBLISHABLE_KEY;
  if (!key?.startsWith("sb_publishable_")) throw new Error("QA publishable key required");
  const origin = "https://bbsqdzlzusljoglencmn.supabase.co";
  const db = createClient(origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (url, init) => {
        if (String(url) !== origin + "/rest/v1/rpc/status_p2_read") throw new Error("Unexpected QA path");
        return fetch(url, { ...init, redirect: "error" });
      },
    },
  });
  const elapsed = await drill(db);
  process.stdout.write(`Local rollback through first fresh QA read (ms) ${elapsed.toFixed(2)}\n`);
}, 15_000);

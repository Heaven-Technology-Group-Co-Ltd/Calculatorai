import { describe, expect, it } from "vitest";
import { publicReport, type Snapshot } from "../snapshot-contract";

const keys = ["supabase", "stripe", "smtp", "nextjs"] as const;
const metrics = { checks: 1, incidents: 0, avgLatencyMs: 20, uptimePct: 100 };
const services = Object.fromEntries(keys.map(key => [key, metrics]));
const summary = { ...metrics, checks: 4, services };

function snapshot(age: number, now: number): Snapshot {
  return {
    observedAt: new Date(now - age).toISOString(),
    maintenanceMode: false,
    checks: Object.fromEntries(keys.map(key => [key, { status: "ok" as const, latencyMs: 20 }])) as Snapshot["checks"],
    stats: { "24h": summary, "7d": summary, "30d": summary } as Snapshot["stats"],
  };
}

describe("publicReport stale threshold (180s = 3 cron cycles)", () => {
  const now = Date.parse("2026-12-25T15:10:00Z");

  it("keeps a 121s snapshot fresh", () => {
    expect(publicReport(snapshot(121_000, now), now, now)).toMatchObject({ stale: false, status: "operational" });
  });

  it("marks a 180s snapshot fresh and a 181s snapshot stale", () => {
    expect(publicReport(snapshot(180_000, now), now, now)).toMatchObject({ stale: false, status: "operational" });
    expect(publicReport(snapshot(181_000, now), now, now)).toMatchObject({ stale: true, status: "degraded" });
  });

  it("marks a future-dated snapshot beyond 5s stale", () => {
    expect(publicReport(snapshot(-6000, now), now, now).stale).toBe(true);
  });
});

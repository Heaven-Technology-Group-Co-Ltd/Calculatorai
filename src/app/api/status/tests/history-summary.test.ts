import { describe, expect, it } from "vitest";
import { summarizeHistory } from "../history-summary";

const now = Date.parse("2026-01-01T00:00:00Z");
const day = 86_400_000;

function sample(age: number, service = "stripe", status = "ok", latency: number | null = 10) {
  return { service, status, latency_ms: latency, created_at: new Date(now - age).toISOString() };
}

describe("status history windows", () => {
  it("counts inclusive cutoffs once per service, including null latencies and non-ok statuses", () => {
    const stats = summarizeHistory([
      sample(day), sample(day + 1, "stripe", "error", null),
      sample(7 * day, "smtp", "degraded", 21), sample(7 * day + 1, "nextjs"),
      sample(30 * day, "supabase"), sample(30 * day + 1),
      sample(0, "discord", "error"), sample(0, "__proto__"),
    ], now);
    expect(stats["24h"]).toMatchObject({ checks: 1, incidents: 0, uptimePct: 100, avgLatencyMs: 10 });
    expect(stats["7d"]).toMatchObject({ checks: 3, incidents: 2, uptimePct: 33.3, avgLatencyMs: 10 });
    expect(stats["30d"]).toMatchObject({ checks: 5, incidents: 2, uptimePct: 60, avgLatencyMs: 10 });
    expect(stats["7d"].services.stripe).toEqual({ checks: 2, incidents: 1, uptimePct: 50, avgLatencyMs: 5 });
    expect(stats["30d"].services.smtp).toEqual({ checks: 1, incidents: 1, uptimePct: 0, avgLatencyMs: 21 });
    expect(Object.keys(stats["30d"].services)).toEqual(["supabase", "stripe", "smtp", "nextjs"]);
  });

  it("does not infer availability from missing samples", () => {
    const empty = { checks: 0, incidents: 0, uptimePct: null, avgLatencyMs: 0 };
    for (const window of Object.values(summarizeHistory([], now))) {
      expect(window).toMatchObject(empty);
      for (const service of Object.values(window.services)) expect(service).toEqual(empty);
    }
  });
});

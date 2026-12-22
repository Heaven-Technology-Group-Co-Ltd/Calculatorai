import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ rpc }) }));
vi.mock("@/lib/admin/state", () => ({ readMaintenanceState: vi.fn() }));

function sample() {
  const keys = ["supabase", "stripe", "smtp", "nextjs"];
  const metrics = { checks: 1, incidents: 0, avgLatencyMs: 21, uptimePct: 100 };
  const services = Object.fromEntries(keys.map(key => [key, metrics]));
  const summary = { ...metrics, checks: 4, services };
  return {
    observedAt: new Date().toISOString(),
    maintenanceMode: false,
    checks: Object.fromEntries(keys.map(key => [key, { status: "ok", latencyMs: 21 }])),
    stats: { "24h": summary, "7d": summary, "30d": summary },
  };
}

function respond(report: unknown, error: unknown = null) {
  rpc.mockReturnValue({ abortSignal: async () => ({ data: report, error }) });
}

async function reader() {
  const { GET } = await import("./route");
  return () => GET(new Request("https://example.test/api/status"));
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv("STATUS_SOURCE", "scheduled");
  vi.stubEnv("STATUS_TIMING", "1");
  vi.stubGlobal("fetch", vi.fn());
  rpc.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("scheduled status GET", () => {
  it("reads once without running any probes and refreshes maintenance after ten seconds", async () => {
    const read = await reader();
    const snapshot = sample();
    respond(snapshot);
    const response = await read();
    expect(response.headers.get("server-timing")).toContain("snapshot_read");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).data).toMatchObject({ status: "operational", stale: false });
    expect((await read()).headers.get("server-timing")).toContain("snapshot_hit");
    expect(rpc.mock.calls).toEqual([["status_p2_read"]]);
    vi.advanceTimersByTime(10_000);
    respond({ ...snapshot, maintenanceMode: true });
    expect((await (await read()).json()).data.status).toBe("degraded");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("expires a green snapshot even inside the local cache lifetime", async () => {
    const read = await reader();
    const snapshot = sample();
    snapshot.observedAt = new Date(Date.now() - 119_000).toISOString();
    respond(snapshot);
    await read();
    vi.advanceTimersByTime(2000);
    const report = (await (await read()).json()).data;
    expect(report).toMatchObject({ stale: true, status: "degraded", observedAt: snapshot.observedAt });
    expect(report.checks.stripe.status).toBe("unknown");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("keeps the response shape when no snapshot exists", async () => {
    const read = await reader();
    respond(null);
    const response = await read();
    expect(response.status).toBe(200);
    const report = (await response.json()).data;
    expect(report.stale).toBe(true);
    expect(report.stats["7d"].services.smtp.uptimePct).toBeNull();
    expect(report.status).toBe("degraded");
  });

  it("reports probe errors and rejects invalid snapshots without returning cached success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const read = await reader();
    const snapshot = sample();
    snapshot.checks.stripe.status = "error";
    respond(snapshot);
    expect((await (await read()).json()).data.status).toBe("degraded");
    vi.advanceTimersByTime(11_000);
    respond({ ...snapshot, checks: {} });
    expect((await read()).status).toBe(500);
    respond(null, new Error("private"));
    const response = await read();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private");
  });
});

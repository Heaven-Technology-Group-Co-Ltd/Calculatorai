import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const from = vi.fn();
  const retrieve = vi.fn();
  const getState = vi.fn();
  const rpc = vi.fn();
  return { from, retrieve, getState, rpc };
});

vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({ balance: { retrieve: mocks.retrieve } }) }));
vi.mock("@/lib/admin/state", () => ({ getState: mocks.getState, readMaintenanceState: mocks.getState }));

let historyRows: { service: string; status: string; latency_ms: number; created_at: string }[] = [];

function chain(delays?: { read: number; write: number }) {
  const node: Record<string, unknown> = {};
  node.select = () => node;
  node.abortSignal = () => node;
  node.eq = () => node;
  node.gte = () => node;
  node.order = () => node;
  node.limit = async (count: number) => {
    if (delays && count > 1) await new Promise(resolve => setTimeout(resolve, delays.read));
    return { data: historyRows, error: null };
  };
  node.insert = async () => {
    if (delays) await new Promise(resolve => setTimeout(resolve, delays.write));
    return { error: null };
  };
  return node;
}

function request(ip = "10.0.0.1"): Request {
  return new Request("https://app.example/api/status", {
    headers: { "x-forwarded-for": ip },
  });
}

async function loadRoute() {
  vi.resetModules();
  return await import("./route");
}

beforeEach(() => {
  vi.clearAllMocks();
  historyRows = [];
  vi.stubEnv("EMAIL_API_KEY", "test-email-key");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
  delete process.env.DISCORD_BOT_TOKEN;
  delete process.env.NEXT_PUBLIC_URL;
  mocks.from.mockImplementation(() => chain());
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.retrieve.mockResolvedValue({ available: [] });
  mocks.getState.mockReturnValue({
    maintenanceMode: false,
    maintenanceMessage: null,
    uptimeStart: new Date().toISOString(),
    lastCommand: null,
    lastCommandBy: null,
    lastCommandAt: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /api/status", () => {
  it("keeps timings off by default even if the caller requests them", async () => {
    vi.stubEnv("STATUS_TIMING", undefined);
    const { GET } = await loadRoute();
    const incoming = request();
    incoming.headers.set("Status-Timing", "1");
    expect((await GET(incoming)).headers.has("Server-Timing")).toBe(false);
  });

  it("measures parallel wall time once and distinguishes both cache layers", async () => {
    vi.stubEnv("STATUS_TIMING", "1");
    const { GET } = await loadRoute();
    vi.useFakeTimers();
    mocks.retrieve.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 400));
    });
    vi.stubGlobal("fetch", async () => {
      await new Promise(resolve => setTimeout(resolve, 250));
      return new Response();
    });
    const pending = GET(request());
    await vi.advanceTimersByTimeAsync(500);
    const first = await pending;
    const header = first.headers.get("Server-Timing");
    for (const stage of ["guard", "client", "maintenance", "prune", "db", "runtime", "insert", "stats_read", "stats_compute", "json", "handler"]) {
      expect(header).toContain(stage + ";dur=");
    }
    expect(header).toContain("stripe;dur=400.00");
    expect(header).toContain("email;dur=250.00");
    expect(header).toContain("probes;dur=400.00");
    expect(header).toContain("first_request");
    expect(header).toContain("snapshot_miss");
    expect((await first.json()).data).not.toHaveProperty("timing");

    const hit = (await GET(request())).headers.get("Server-Timing");
    expect(hit).toContain("snapshot_hit");
    expect(hit).not.toMatch(/first_request|probes|insert|stats_read/);
    await vi.advanceTimersByTimeAsync(31_000);
    const partial = (await GET(request())).headers.get("Server-Timing");
    for (const marker of ["snapshot_miss", "stats_hit", "stripe_hit", "email_hit"]) {
      expect(partial).toContain(marker);
    }
    expect(partial).not.toMatch(/prune|stats_read/);
  });

  it("uses abortable snapshot reads and bypasses warm probe caches on scheduled refresh", async () => {
    const { GET } = await loadRoute();
    await GET(request());
    const { collectChecks } = await import("@/lib/status/probes");
    const { StatusTiming } = await import("@/lib/status/status-timing");
    const { getSupabaseAdmin } = await import("@/lib/supabase-client");
    const abortSignal = vi.fn().mockResolvedValue({ error: null });
    mocks.rpc.mockReturnValueOnce({ abortSignal });
    const checks = await collectChecks(getSupabaseAdmin(), new StatusTiming(), true);
    expect(checks.supabase.status).toBe("ok");
    expect(mocks.rpc).toHaveBeenLastCalledWith("status_p2_read");
    expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(mocks.retrieve).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("attributes overlapping prune and probes to the correct serial and parallel phases", async () => {
    vi.stubEnv("STATUS_TIMING", "1");
    const { GET } = await loadRoute();
    vi.useFakeTimers();
    const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    mocks.getState.mockImplementationOnce(async () => {
      await wait(600);
      return { maintenanceMode: false, maintenanceMessage: null };
    });
    mocks.rpc.mockImplementationOnce(async () => {
      await wait(700);
      return { error: null };
    });
    mocks.from.mockImplementation(() => chain({ read: 900, write: 800 }));
    mocks.retrieve.mockImplementationOnce(() => wait(1000));
    const pending = GET(request());
    await vi.advanceTimersByTimeAsync(4100);
    const response = await pending;
    const header = response.headers.get("Server-Timing");
    for (const [stage, ms] of Object.entries({
      maintenance: 600, prune: 700, probes: 1000, insert: 800, stats_read: 900, handler: 3300,
    })) {
      expect(header).toContain(`${stage};dur=${ms}.00`);
    }
    expect((await response.json()).data.totalLatencyMs).toBe(3300);
  });

  it("isolates overlapping requests and reports failed stages without private details", async () => {
    vi.stubEnv("STATUS_TIMING", "1");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { GET } = await loadRoute();
    mocks.getState.mockRejectedValueOnce(new Error("private detail"));
    const [failure, healthy] = await Promise.all([GET(request()), GET(request())]);
    expect(failure.status).toBe(500);
    expect(failure.headers.get("Server-Timing")).toContain("maintenance;dur=");
    expect(failure.headers.get("Server-Timing")).not.toMatch(/private|probes|insert/);
    expect(healthy.headers.get("Server-Timing")).toContain("probes;dur=");
    expect(healthy.headers.get("Server-Timing")).not.toContain("first_request");
  });

  it("reports a running worker with zero uptime and checks only the email API", async () => {
    vi.spyOn(process, "uptime").mockReturnValue(0);
    const { GET } = await loadRoute();

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.checks.nextjs.status).toBe("ok");
    expect(body.data.checks.smtp).toMatchObject({ status: "ok", message: "API reachable; email delivery not verified" });
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toHaveBeenCalledWith("https://api.resend.com", expect.any(Object));
  });

  it("reports email unconfigured when its API key is absent", async () => {
    vi.stubEnv("EMAIL_API_KEY", "");
    const { GET } = await loadRoute();
    const body = await (await GET(request())).json();
    expect(body.data.checks.smtp).toMatchObject({ status: "error", message: "Email API not configured" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("reports an unreachable email API without exposing upstream details", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("upstream failure"));
    const { GET } = await loadRoute();
    const body = await (await GET(request())).json();
    expect(body.data.checks.smtp).toMatchObject({ status: "error", message: "Email API unreachable" });
  });

  it("checks only the 4 active services (no discord), never queries bot_heartbeats, and returns operational", async () => {
    const { GET } = await loadRoute();

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.status).toBe("operational");
    expect("discord" in body.data.checks).toBe(false);
    expect(Object.keys(body.data.checks).sort()).toEqual(["nextjs", "smtp", "stripe", "supabase"]);
    expect(mocks.from).not.toHaveBeenCalledWith("bot_heartbeats");
  });

  it("ignores historical discord error rows in health_checks when computing uptime stats", async () => {
    const nowIso = new Date().toISOString();
    historyRows = [
      { service: "supabase", status: "ok", latency_ms: 10, created_at: nowIso },
      { service: "stripe", status: "ok", latency_ms: 20, created_at: nowIso },
      { service: "smtp", status: "ok", latency_ms: 15, created_at: nowIso },
      { service: "nextjs", status: "ok", latency_ms: 5, created_at: nowIso },
      { service: "discord", status: "error", latency_ms: 0, created_at: nowIso },
    ];
    const { GET } = await loadRoute();

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.stats["24h"].uptimePct).toBe(100);
    expect(body.data.stats["24h"].incidents).toBe(0);
    expect(body.data.stats["24h"].checks).toBe(4);
    expect("discord" in body.data.stats["24h"].services).toBe(false);
  });

  it("serves a second request inside the TTL from cache without touching any upstream", async () => {
    const { GET } = await loadRoute();

    const first = await GET(request("10.0.0.2"));
    const callsAfterFirst = mocks.from.mock.calls.length;

    const second = await GET(request("10.0.0.3"));
    const secondBody = await second.json();

    expect(first.status).toBe(200);
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(mocks.from.mock.calls.length).toBe(callsAfterFirst);
    expect(secondBody.data.checks.nextjs.status).toBe("ok");
  });

  it("returns 429 with Retry-After once the per-IP burst limit is exceeded, before any probe runs", async () => {
    vi.stubEnv("STATUS_TIMING", "1");
    const { GET } = await loadRoute();

    for (let i = 0; i < 30; i += 1) {
      expect((await GET(request("10.0.0.9"))).status).toBe(200);
    }
    const callsBeforeLimit = mocks.from.mock.calls.length;

    const limited = await GET(request("10.0.0.9"));
    const body = await limited.json();

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Server-Timing")).toMatch(/^guard;dur=[\d.]+, handler;dur=[\d.]+$/);
    expect(body.error).toBe("Too many requests");
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(mocks.from.mock.calls.length).toBe(callsBeforeLimit);
  });
});

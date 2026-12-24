import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  maintenance: vi.fn(), prune: vi.fn(), probe: vi.fn(), insert: vi.fn(),
  history: vi.fn(), stripe: vi.fn(), email: vi.fn(),
}));

vi.mock("@/lib/stripe", () => ({ getStripe: () => ({ balance: { retrieve: calls.stripe } }) }));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({
    rpc: calls.prune,
    from: (table: string) => ({
      insert: calls.insert,
      select: (columns: string) => table === "site_settings"
        ? { eq: () => ({ maybeSingle: calls.maintenance }) }
        : columns === "id"
          ? { limit: calls.probe, abortSignal: (signal: AbortSignal) => ({ limit: () => calls.probe(signal) }) }
          : { gte: () => ({ order: () => ({ limit: calls.history }) }) },
    }),
  }),
}));

const rows = Array.from({ length: 10_000 }, (_, index) => ({
  service: ["supabase", "stripe", "smtp", "nextjs", "discord"][index % 5],
  status: index % 3 ? "ok" : "error",
  latency_ms: index % 101,
  created_at: new Date(Date.now() - index * 240_000).toISOString(),
}));

function delay<T>(reply: T) {
  return () => new Promise<T>(resolve => setTimeout(() => resolve(reply), 3));
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("EMAIL_API_KEY", "fixture-only");
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  vi.stubGlobal("fetch", calls.email);
  calls.maintenance.mockImplementation(delay({ data: { value: "false" } }));
  calls.history.mockImplementation(delay({ data: rows }));
  calls.email.mockImplementation(delay({ ok: true }));
  for (const call of [calls.probe, calls.insert, calls.prune, calls.stripe]) {
    call.mockImplementation(delay({ error: null }));
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function request(index: number) {
  return new Request("https://example.invalid/api/status", { headers: { "cf-connecting-ip": "10.0.0." + index } });
}

type Handler = typeof import("../route").GET;

async function sample(get: Handler, index: number) {
  const inbound = request(index);
  const start = performance.now();
  const response = await get(inbound);
  const report = await response.json();
  const duration = performance.now() - start;
  expect(response.status).toBe(200);
  expect(report.data.stats["30d"].checks).toBe(8000);
  expect(report.data.status).toBe("operational");
  return duration;
}

describe.runIf(process.env.OPT05_BENCH === "1")("isolated status benchmark", () => {
  it.each(["hit", "expired", "miss", "burst"])("%s", async scenario => {
    const durations: number[] = [];
    const width = scenario === "burst" ? 8 : 1;
    for (let round = -3; round < 30; round++) {
      vi.resetModules();
      const { GET } = await import("../route");
      if (scenario === "hit" || scenario === "expired") await sample(GET, 99);
      if (scenario === "expired") {
        const expired = Date.now() + 61_000;
        vi.spyOn(Date, "now").mockReturnValue(expired);
      }
      vi.clearAllMocks();
      const batch = await Promise.all(Array.from({ length: width }, (_, i) => sample(GET, i + 1)));
      vi.restoreAllMocks();
      if (round >= 0) durations.push(...batch);
    }
    durations.sort((a, b) => a - b);
    const percentile = (fraction: number) => durations[Math.ceil(fraction * durations.length) - 1].toFixed(3);
    const counts = Object.fromEntries(Object.entries(calls).map(([key, call]) => [key, call.mock.calls.length]));
    process.stdout.write(["OPT05", scenario, durations.length, percentile(.5), percentile(.95), JSON.stringify(counts)].join(" ") + "\n");
  }, 60_000);
});

describe("legacy status cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.maintenance.mockResolvedValue({ data: { value: "false" } });
    calls.history.mockResolvedValue({ data: [] });
    calls.email.mockResolvedValue({ ok: true });
    for (const call of [calls.probe, calls.insert, calls.prune, calls.stripe]) {
      call.mockResolvedValue({ error: null });
    }
  });

  it("clears completed probe deadlines and runs prune beside probes", async () => {
    const { GET } = await import("../route");
    const pending = Promise.withResolvers<void>();
    calls.prune.mockImplementationOnce(async () => {
      await pending.promise;
      return { error: null };
    });
    const first = GET(request(1));
    await vi.advanceTimersByTimeAsync(1);
    const probeCount = calls.probe.mock.calls.length;
    pending.resolve();
    expect((await first).status).toBe(200);
    expect(probeCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refreshes maintenance independently and respects the probe, stats and prune windows", async () => {
    const { GET } = await import("../route");
    await GET(request(1));
    calls.maintenance.mockResolvedValue({ data: { value: "true" } });
    vi.advanceTimersByTime(15_000);
    expect((await (await GET(request(2))).json()).data.status).toBe("degraded");
    expect(calls.insert).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(15_000);
    await GET(request(3));
    expect(calls.insert).toHaveBeenCalledTimes(2);
    expect(calls.history).toHaveBeenCalledTimes(1);
    expect(calls.stripe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_001);
    await GET(request(4));
    expect(calls.history).toHaveBeenCalledTimes(2);
    expect(calls.email).toHaveBeenCalledTimes(2);
    expect(calls.prune).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3_600_000);
    await GET(request(5));
    expect(calls.prune).toHaveBeenCalledTimes(2);
  });

  it("does not let an earlier slow success overwrite a newer failure", async () => {
    const { GET } = await import("../route");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pending = Promise.withResolvers<void>();
    calls.stripe.mockImplementationOnce(() => pending.promise).mockRejectedValueOnce(new Error("private"));
    const older = GET(request(1));
    await vi.waitFor(() => expect(calls.stripe).toHaveBeenCalledTimes(1));
    const newer = await GET(request(2));
    expect((await newer.json()).data.status).toBe("degraded");
    pending.resolve();
    await older;
    expect((await (await GET(request(3))).json()).data.status).toBe("degraded");
    vi.advanceTimersByTime(30_001);
    expect((await (await GET(request(4))).json()).data.status).toBe("degraded");
    expect(calls.stripe).toHaveBeenCalledTimes(2);
  });

  it("keeps network work request-local during concurrent misses and caches only completed reports", async () => {
    const { GET } = await import("../route");
    const pending = Promise.withResolvers<void>();
    calls.stripe.mockImplementation(() => pending.promise);
    calls.probe.mockImplementation(async () => {
      await pending.promise;
      return { error: null };
    });
    const batch = [];
    for (let i = 1; i <= 8; i++) {
      batch.push(GET(request(i)));
      await vi.waitFor(() => expect(calls.stripe).toHaveBeenCalledTimes(i), { interval: 1 });
    }
    expect(new Set(calls.probe.mock.calls.map(([signal]) => signal)).size).toBe(8);
    expect(calls.insert).not.toHaveBeenCalled();
    pending.resolve();
    const responses = await Promise.all(batch);
    expect(responses.every(response => response.status === 200)).toBe(true);
    expect(calls.stripe).toHaveBeenCalledTimes(8);
    for (const response of responses) expect((await response.json()).data.status).toBe("operational");
    await GET(request(9));
    expect(calls.prune).toHaveBeenCalledTimes(1);
    expect(calls.insert).toHaveBeenCalledTimes(8);
    for (const [checks] of calls.insert.mock.calls) expect(checks).toHaveLength(4);
  });

  it("does not cache a failed history read for the next refresh or retry a failed insert", async () => {
    const { GET } = await import("../route");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    calls.history.mockResolvedValueOnce({ data: rows, error: { message: "private" } });
    calls.insert.mockResolvedValueOnce({ error: { message: "private" } });
    const first = await (await GET(request(1))).json();
    expect(first.data.stats["24h"].uptimePct).toBeNull();
    expect(JSON.stringify(first)).not.toContain("private");
    expect(calls.insert).toHaveBeenCalledTimes(1);
    calls.history.mockResolvedValue({ data: rows });
    vi.advanceTimersByTime(30_001);
    const second = await (await GET(request(2))).json();
    expect(second.data.stats["30d"].checks).toBe(8000);
    expect(calls.history).toHaveBeenCalledTimes(2);
  });

  it("bounds hung probes, keeps HTTP 200 and omits private errors", async () => {
    const { GET } = await import("../route");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    calls.probe.mockReturnValue(new Promise(() => undefined));
    calls.stripe.mockRejectedValue(new Error("private"));
    const pending = GET(request(1));
    await vi.advanceTimersByTimeAsync(3001);
    const response = await pending;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.status).toBe("degraded");
    expect(body.data.checks.supabase.status).toBe("error");
    expect(calls.probe.mock.calls[0][0].aborted).toBe(true);
    expect(calls.stripe).toHaveBeenCalledWith({}, { timeout: 3000, maxNetworkRetries: 0 });
    expect(JSON.stringify(body)).not.toContain("private");
  });
});

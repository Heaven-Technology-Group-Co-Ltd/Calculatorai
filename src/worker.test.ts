import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  probe: vi.fn(),
  rpc: vi.fn(),
  header: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("vinext/server/fetch-handler", () => ({ default: { fetch: mocks.fetch } }));
vi.mock("@/lib/status/probes", () => ({ collectChecks: mocks.probe }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ rpc: mocks.rpc }) }));
import worker from "./worker";

const env = { STATUS_WRITER_TOKEN: "raw-token" };
const publish = { scheduledTime: Date.parse("2026-12-20T12:01:21Z"), cron: "* * * * *" };
const dailyPrune = { scheduledTime: Date.parse("2026-12-20T03:17:00Z"), cron: "* * * * *" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockReturnValue({ setHeader: mocks.header });
  mocks.header.mockReturnValue({ abortSignal: mocks.limit });
  mocks.limit.mockResolvedValue({ data: true, error: null });
  mocks.probe.mockResolvedValue({ supabase: { status: "ok", latencyMs: 1 } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("production status worker", () => {
  it("delegates fetch to the vinext handler unchanged", () => {
    const request = new Request("https://calculatorai.click/api/status");
    const response = { ok: true };
    mocks.fetch.mockReturnValue(response);
    expect(worker.fetch(request, env, {})).toBe(response);
    expect(mocks.fetch).toHaveBeenCalledWith(request, env, {});
  });

  it("publishes the scheduled snapshot with the raw writer token", async () => {
    await worker.scheduled(publish, env);
    expect(mocks.probe).toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
    expect(mocks.rpc).toHaveBeenCalledWith("status_p2_publish", expect.objectContaining({
      p_slot: "2026-12-20T12:01:00.000Z",
    }));
    expect(mocks.header).toHaveBeenCalledWith("x-status-writer", "raw-token");
  });

  it("captures observed after probes finish so observed_at reflects check completion", async () => {
    vi.useFakeTimers();
    const start = Date.parse("2026-12-20T12:01:21Z");
    vi.setSystemTime(start);
    mocks.probe.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      return { supabase: { status: "ok", latencyMs: 1 } };
    });
    const pending = worker.scheduled(publish, env);
    await vi.advanceTimersByTimeAsync(5000);
    await pending;
    const [, params] = mocks.rpc.mock.calls[0];
    expect(params.p_observed).toBe(new Date(start + 5000).toISOString());
  });

  it("prunes on the daily 03:17 UTC tick, rejects the removed prune cron, and reports publish failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await worker.scheduled(dailyPrune, env);
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["status_p2_publish", "status_p2_prune"]);
    await expect(worker.scheduled({ ...publish, cron: "17 3 * * *" }, env)).rejects.toThrow("Unknown status schedule");
    mocks.rpc.mockClear();
    mocks.limit.mockResolvedValueOnce({ data: null, error: new Error("Invalid publish window: stale") });
    await expect(worker.scheduled(publish, env)).rejects.toThrow("Status snapshot publication failed");
    expect(console.error).toHaveBeenCalledWith(
      "[Status]", "Snapshot publish rejected by publish window:", "Invalid publish window: stale",
    );
  });

  it("rejects a missing writer token or unknown schedule", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(worker.scheduled(publish, {})).rejects.toThrow("Missing status writer token");
    await expect(worker.scheduled({ ...publish, cron: "*/5 * * * *" }, env)).rejects.toThrow("Unknown status schedule");
  });
});

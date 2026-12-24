import { beforeEach, describe, expect, it, vi } from "vitest";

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
import staging from "./staging";

const qa = "https://abcdefghijklmnopqrst.supabase.co";
const env = {
  SUPABASE_URL: qa,
  STAGING_SUPABASE_ORIGIN: qa,
  SUPABASE_ANON_KEY: "sb_publishable_test",
  SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_test",
  STRIPE_SECRET_KEY: "sk_test_example",
  STATUS_WRITER_TOKEN: "test-only",
  STATUS_SOURCE: "scheduled",
};
const schedule = { scheduledTime: Date.parse("2026-12-20T12:01:21Z"), cron: "* * * * *" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockReturnValue({ setHeader: mocks.header });
  mocks.header.mockReturnValue({ abortSignal: mocks.limit, error: null });
  mocks.limit.mockResolvedValue({ error: null });
  mocks.probe.mockResolvedValue({});
});

describe("staging isolation", () => {
  it.each([
    { STAGING_SUPABASE_ORIGIN: undefined },
    { SUPABASE_URL: "https://different.example" },
    { SUPABASE_SERVICE_ROLE_KEY: "privileged" },
    { STRIPE_SECRET_KEY: "not-test" },
    { STATUS_SOURCE: undefined },
  ])("blocks reads and writes when bindings drift", async override => {
    const bindings = { ...env, ...override };
    const response = await staging.fetch(new Request("https://staging.example/api/status"), bindings, {});
    expect(response.status).toBe(503);
    await expect(staging.scheduled(schedule, bindings)).rejects.toThrow("Unsafe staging");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.probe).not.toHaveBeenCalled();
  });

  it("publishes fresh probes for one UTC slot and propagates failures", async () => {
    await staging.scheduled(schedule, env);
    expect(mocks.probe).toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
    expect(mocks.rpc).toHaveBeenCalledWith("status_p2_publish", expect.objectContaining({
      p_slot: "2026-12-20T12:01:00.000Z",
    }));
    expect(mocks.header).toHaveBeenCalledWith("x-status-writer", env.STATUS_WRITER_TOKEN);
    mocks.limit.mockResolvedValueOnce({ error: new Error("private") });
    await expect(staging.scheduled(schedule, env)).rejects.toThrow("QA snapshot publication failed");
  });

  it("runs retention separately and refuses a missing writer credential", async () => {
    await expect(staging.scheduled(schedule, { ...env, STATUS_WRITER_TOKEN: "" })).rejects.toThrow();
    await staging.scheduled({ ...schedule, cron: "17 3 * * *" }, env);
    expect(mocks.rpc).toHaveBeenCalledWith("status_p2_prune");
    expect(mocks.probe).not.toHaveBeenCalled();
  });
});

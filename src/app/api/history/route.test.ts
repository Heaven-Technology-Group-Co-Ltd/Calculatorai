import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ session: vi.fn(), quota: vi.fn(), maintenance: vi.fn() }));
const insert = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-session", () => ({ getSessionFromRequest: mocks.session }));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimitStrict: mocks.quota }));
vi.mock("@/lib/admin/state", () => ({ readMaintenanceState: mocks.maintenance }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: () => ({ insert: (row: unknown) => ({ select: () => ({ single: () => insert(row) }) }) }) }) }));
import { POST } from "./route";
function request(body: unknown) { return new NextRequest("https://example.com/api/history", { method: "POST", body: JSON.stringify(body) }); }
const valid = { calcId: "1", calcTitle: "test", inputs: {}, result: "1", unit: "" };
describe("history security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: "u", isAdmin: false, isBanned: false } });
    mocks.quota.mockResolvedValue({ allowed: true });
    mocks.maintenance.mockResolvedValue({ maintenanceMode: false });
    insert.mockResolvedValue({ data: { id: "h1" }, error: null });
  });
  it("returns 429 and Retry-After when the quota is exhausted", async () => {
    mocks.quota.mockResolvedValue({ allowed: false, retryAfter: 42 });
    const response = await POST(request(valid));
    expect(response.status).toBe(429); expect(response.headers.get("Retry-After")).toBe("42");
  });
  it("rejects oversized result and inputs", async () => {
    expect((await POST(request({ ...valid, result: "a".repeat(4097) }))).status).toBe(400);
    expect((await POST(request({ ...valid, inputs: Object.fromEntries(Array.from({ length: 33 }, (_, index) => [String(index), "a"])) }))).status).toBe(400);
  });
  it("validates multi-result entries: accepts a small list and rejects malformed or oversized ones", async () => {
    const results = [{ key: "sin", label: "sin θ", value: "0.5", unit: "" }];
    const badEntry = await POST(request({ ...valid, results: [{ key: "sin" }] }));
    expect(badEntry.status).toBe(400);
    const tooMany = Array.from({ length: 17 }, (_, index) => ({ ...results[0], key: `k${index}` }));
    expect((await POST(request({ ...valid, results: tooMany }))).status).toBe(400);
    const empty = await POST(request({ ...valid, results: [] }));
    expect(empty.status).toBe(400);
    expect(results).toHaveLength(1);
  });
  it("accepts a valid POST with multi-result entries and rejects duplicate keys", async () => {
    const results = [{ key: "sin", label: "sin θ", value: "0.5", unit: "" }, { key: "cos", label: "cos θ", value: "0.866", unit: "" }];
    const accepted = await POST(request({ ...valid, calcId: "trig_sin", results }));
    expect(accepted.status).toBe(201);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0].expression).toContain('"key":"sin"');
    expect(insert.mock.calls[0][0].expression).toContain('"key":"cos"');
    const duplicate = await POST(request({ ...valid, results: [results[0], { ...results[0], value: "1" }] }));
    expect(duplicate.status).toBe(400);
    expect(insert).toHaveBeenCalledTimes(1);
  });
  it("returns 503 during maintenance", async () => {
    mocks.maintenance.mockResolvedValue({ maintenanceMode: true });
    expect((await POST(request(valid))).status).toBe(503);
  });
  it("returns 503 when the strict limiter is unavailable", async () => {
    mocks.quota.mockRejectedValueOnce(new Error("offline"));
    const response = await POST(request(valid));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });
});

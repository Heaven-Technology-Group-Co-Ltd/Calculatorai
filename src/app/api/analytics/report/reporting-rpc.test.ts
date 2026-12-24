import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ gate: vi.fn(), from: vi.fn(), rpc: vi.fn(), deliver: vi.fn() }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: mocks.gate }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
import { POST } from "./route";
import { GET as stats } from "../../stats/route";
import { GET as revenue } from "../../finance/revenue/route";

beforeEach(() => {
  vi.stubEnv("P52_REPORTING_RPC", "true");
  vi.stubGlobal("fetch", mocks.deliver);
  mocks.gate.mockResolvedValue({ ok: true, user: { id: "admin" } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ["report", POST], ["stats", stats], ["finance", revenue],
] as const)("checks the admin gate before reading %s", async (name, handler) => {
  mocks.gate.mockResolvedValue({ ok: false, failure: { status: 403, message: "Forbidden" } });
  const reply = await handler(new NextRequest("https://example.invalid/api/" + name, {
    method: name === "report" ? "POST" : "GET",
  }));
  expect(reply.status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it.each([
  { data: null, error: { code: "PGRST202" } },
  { data: { totalUsers: 0, newUsers: 0, pvThisWeek: 0, pvLastWeek: null }, error: null },
])("does not audit or deliver an incomplete report when counts fail %#", async (replyCounts) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2028-03-05T12:34:56.789Z"));
  mocks.rpc.mockResolvedValue(replyCounts);
  const chain = {
    select: () => chain, eq: () => chain, gte: () => chain, order: () => chain,
    limit: () => chain, not: () => chain,
    maybeSingle: async () => ({ data: { url: "https://discord.com/api/webhooks/123/fixture" } }),
  };
  mocks.from.mockReturnValue(chain);
  const reply = await POST(new NextRequest("https://example.invalid/api/analytics/report", {
    method: "POST", body: "{}",
  }));
  expect(reply.status).toBe(500);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledWith("p52_weekly_counts", {
    p_start: "2028-02-27T12:34:56.789Z",
    p_previous: "2028-02-20T12:34:56.789Z",
    p_cutoff: "2028-03-05T12:34:56.789Z",
  });
  expect(mocks.from).not.toHaveBeenCalledWith("admin_audit_log");
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it("treats incomplete finance counts as a server error without a raw payment fallback", async () => {
  mocks.rpc.mockResolvedValue({ data: { users: null, refunds: 0, months: [] }, error: null });
  const reply = await revenue(new NextRequest("https://example.invalid/api/finance/revenue"));
  expect(reply.status).toBe(500);
  expect(mocks.from).not.toHaveBeenCalled();
});

it("returns null ARPU for zero accounts without reading raw payments", async () => {
  mocks.rpc.mockResolvedValue({ data: { users: 0, refunds: 0, months: [] }, error: null });
  const reply = await revenue(new NextRequest("https://example.invalid/api/finance/revenue"));
  expect(await reply.json()).toEqual({ success: true, data: { revenue: 0, arpu: null, refunds: 0, monthlyRevenue: [] } });
  expect(mocks.from).not.toHaveBeenCalled();
});

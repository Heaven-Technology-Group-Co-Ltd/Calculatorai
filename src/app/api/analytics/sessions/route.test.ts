import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ from: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: vi.fn().mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } }) }));
import { GET } from "./route";

const now = Date.parse("2026-12-23T10:00:00.000Z");
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();

describe("session analytics", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.from.mockReset();
    mocks.limit.mockReset();
    mocks.limit
      .mockResolvedValueOnce({ data: [
        { session_id: "one", created_at: ago(0) },
        { session_id: "one", created_at: ago(60) },
        { session_id: "two", created_at: ago(0) },
        { session_id: null, created_at: ago(0) },
        { session_id: null, created_at: ago(0) },
      ], error: null })
      .mockResolvedValueOnce({ data: [
        { session_id: "one", formula_id: "circle" },
        { session_id: "one", formula_id: "circle" },
        { session_id: "two", formula_id: "square" },
        { session_id: null, formula_id: "circle" },
      ], error: null });
    mocks.from.mockImplementation((table: string) => {
      expect(["page_views", "formula_usage", "users"]).toContain(table);
      if (table === "users") {
        return { select: async () => ({ data: [{ plan: "free" }, { plan: "pro" }, { plan: "free" }, { plan: null }], error: null }) };
      }
      const chain = { select: () => chain, gte: () => chain, order: () => chain, limit: mocks.limit };
      return chain;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("derives exact synthetic session, formula, and plan figures for the widgets", async () => {
    const response = await GET(new NextRequest("https://example.com/api/analytics/sessions"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: {
      totalCalculations: 4, activeSessions: 4, bounceRate: 75, conversionRate: 50, avgSessionDuration: 15,
      formulas: [{ name: "circle", count: 3 }, { name: "square", count: 1 }],
      plans: [{ name: "free", value: 3 }, { name: "pro", value: 1 }],
    } });
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(["page_views", "formula_usage", "users"]);
    expect(mocks.limit).toHaveBeenCalledWith(10000);
    expect(mocks.limit).toHaveBeenCalledTimes(2);
  });
});

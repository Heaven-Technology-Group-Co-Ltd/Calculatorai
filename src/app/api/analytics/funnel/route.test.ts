import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: vi.fn().mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } }) }));
import { GET } from "./route";

function mockQueries(results: Array<{ data?: unknown; count?: number | null; error?: unknown }>) {
  let index = 0;
  mocks.from.mockImplementation(() => {
    const result = results[index++] ?? { data: [], count: 0, error: null };
    const chain = {
      select: () => chain, gte: () => chain, not: () => chain,
      then: (resolve: (value: unknown) => void) => resolve(result),
    };
    return chain;
  });
}

describe("GET /api/analytics/funnel", () => {
  afterEach(() => { vi.restoreAllMocks(); mocks.from.mockReset(); });

  it("returns real funnel counts when data exists", async () => {
    mockQueries([
      { count: 4, error: null },
      { data: [{ session_id: "a" }, { session_id: "a" }, { session_id: "b" }], error: null },
      { data: [{ session_id: "a" }], error: null },
    ]);
    const response = await GET(new NextRequest("https://example.com/api/analytics/funnel"));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual([
      { stage: "Visit", count: 4, percentage: 100 },
      { stage: "Engaged", count: 2, percentage: 50 },
      { stage: "Calculated", count: 1, percentage: 25 },
      { stage: "Returned", count: 1, percentage: 25 },
    ]);
  });

  it("returns zero stages for an empty but successful dataset", async () => {
    mockQueries([{ count: 0, error: null }, { data: [], error: null }, { data: [], error: null }]);
    const response = await GET(new NextRequest("https://example.com/api/analytics/funnel"));
    expect(response.status).toBe(200);
    expect((await response.json()).data.map((stage: { count: number }) => stage.count)).toEqual([0, 0, 0, 0]);
  });

  it.each([0, 1, 2])("surfaces a real query error (query %i) as HTTP 500 instead of empty data", async (query) => {
    const results: Array<{ data?: unknown; count?: number | null; error?: unknown }> = [
      { count: 4, error: null },
      { data: [{ session_id: "a" }], error: null },
      { data: [{ session_id: "a" }], error: null },
    ];
    results[query] = { ...results[query], error: { message: "column missing" } };
    mockQueries(results);
    const response = await GET(new NextRequest("https://example.com/api/analytics/funnel"));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.success).toBe(false);
  });
});

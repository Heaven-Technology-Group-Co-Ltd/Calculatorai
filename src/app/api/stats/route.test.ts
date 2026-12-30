import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ from: vi.fn(), calls: [] as string[] }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: vi.fn().mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } }) }));
import { GET } from "./route";

describe("GET /api/stats", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses one page view range for live visitors and daily devices", async () => {
    mocks.calls.length = 0;
    const now = new Date().toISOString();
    mocks.from.mockImplementation((table: string) => {
      mocks.calls.push(table);
      let columns = "";
      const chain = {
        select: (selection: string) => { columns = selection; return chain; },
        gte: () => chain, eq: () => chain, in: () => chain, order: () => chain, limit: () => chain, range: () => chain,
        then: (resolve: (value: unknown) => void) => resolve({
          data: table === "page_views" && columns.includes("session_id") ? [
            { session_id: "one", user_agent: "iPhone", created_at: now },
            { session_id: "one", user_agent: "iPhone", created_at: now },
          ] : [], count: table === "page_views" ? 2 : 0, error: null,
        }),
      };
      return chain;
    });
    const response = await GET(new NextRequest("https://example.com/api/stats"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.activeSessions).toBe(1);
    expect(body.data.visitorChart.at(-1)).toMatchObject({ visitors: 1, pageViews: 2 });
    expect(body.data.deviceData[1]).toMatchObject({ count: 1, value: 100 });
    expect(mocks.calls.filter((table) => table === "page_views")).toHaveLength(2);
    expect(mocks.calls).not.toContain("sessions");
  });

  it("counts devices by numeric instant across raw offsets and ±1s of the rolling 7-day cutoff", async () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    const views = [
      { session_id: "west-in", user_agent: "Windows Chrome desktop", created_at: "2026-12-16T07:00:01.000-05:00" },
      { session_id: "east-in", user_agent: "iPhone Mobile Safari", created_at: "2026-12-16T19:00:02.000+07:00" },
      { session_id: "east-out", user_agent: "iPad tablet", created_at: "2026-12-16T18:59:59.000+07:00" },
      { session_id: "west-out", user_agent: "Android mobile", created_at: "2026-12-16T06:59:58.000-05:00" },
    ];
    mocks.from.mockImplementation((table: string) => {
      let columns = "";
      const chain = {
        select: (selection: string) => { columns = selection; return chain; },
        gte: () => chain, eq: () => chain, in: () => chain, order: () => chain, limit: () => chain, range: () => chain,
        then: (resolve: (value: unknown) => void) => resolve({
          data: table === "page_views" && columns.includes("session_id") ? views : [], count: table === "page_views" ? views.length : 0, error: null,
        }),
      };
      return chain;
    });
    const response = await GET(new NextRequest("https://example.com/api/stats?days=30"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.deviceData.map(({ device, count, value }: { device: string; count: number; value: number }) => ({ device, count, value })))
      .toEqual([{ device: "Desktop", count: 1, value: 50 }, { device: "Mobile", count: 1, value: 50 }, { device: "Tablet", count: 0, value: 0 }]);
  });

  it.each([
    ["signup", "users signup query"],
    ["latest", "latest users query"],
    ["page_views", "page views query"],
    ["counts", "count query"],
  ])("returns a generic 500 without SQL details when the %s query fails", async (label) => {
    const failing = { message: 'relation "private_table" does not exist at line 42' };
    let userReads = 0;
    let viewReads = 0;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.from.mockImplementation((table: string) => {
      const chain = {
        select: () => chain, gte: () => chain, eq: () => chain, in: () => chain, order: () => chain, limit: () => chain, range: () => chain,
        then: (resolve: (value: unknown) => void) => {
          if (table === "users") {
            const read = userReads++;
            const fails = (label === "signup" && read === 3) || (label === "latest" && read === 4) || (label === "counts" && read === 1);
            return resolve({ data: [], count: 0, error: fails ? failing : null });
          }
          const read = viewReads++;
          const fails = label === "page_views" ? read === 1 : (label === "counts" && read === 1);
          return resolve({ data: [], count: 0, error: fails ? failing : null });
        },
      };
      return chain;
    });
    const response = await GET(new NextRequest("https://example.com/api/stats"));
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(body).toEqual({ success: false, error: "Internal server error", code: "INTERNAL_ERROR" });
    expect(JSON.stringify(body)).not.toContain("private_table");
    expect(console.error).toHaveBeenCalled();
  });
});

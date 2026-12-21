import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ gate: vi.fn(), from: vi.fn(), select: vi.fn(), gte: vi.fn() }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: db.gate }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: db.from }) }));
import { GET } from "./route";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const empty = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0, Sun: 0 };
const now = Date.parse("2026-11-15T00:00:00Z");
const request = () => new NextRequest("https://example.invalid/api/analytics/formulas");
const usage = (formula_id: string, created_at: string) => ({ formula_id, created_at });

async function read(rows: ReturnType<typeof usage>[] | null) {
  db.gte.mockResolvedValueOnce({ data: rows });
  const response = await GET(request());
  expect(response.status).toBe(200);
  return response.json();
}

describe("formula analytics", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    db.gate.mockResolvedValue({ ok: true, user: { id: "admin" } });
    db.from.mockReturnValue({ select: db.select });
    db.select.mockReturnValue({ gte: db.gte });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it.each([401, 403, 429, 503])("keeps gate response %i without reading usage", async status => {
    db.gate.mockResolvedValueOnce({ ok: false, failure: { status, message: "Denied" } });
    expect((await GET(request())).status).toBe(status);
    expect(db.from).not.toHaveBeenCalled();
  });

  it("preserves the 30-day window, projection and empty response", async () => {
    const expected = { success: true, data: { days, heatmap: [], topFormulas: [] } };
    expect(await read([])).toEqual(expected);
    expect(db.from).toHaveBeenCalledExactlyOnceWith("formula_usage");
    expect(db.select).toHaveBeenCalledExactlyOnceWith("formula_id, created_at");
    expect(db.gte).toHaveBeenCalledExactlyOnceWith("created_at", new Date(now - 30 * 86400000).toISOString());
    expect(await read(null)).toEqual(expected);
  });

  it("counts all local weekdays including the Sunday to Monday wrap", async () => {
    const week = days.map((_, index) => usage("a", new Date(2026, 9, 19 + index, 12).toISOString()));
    const monday = usage("b", new Date(2026, 9, 26, 0).toISOString());
    const sunday = usage("b", new Date(2026, 9, 25, 23, 59, 59, 999).toISOString());
    expect(await read([...week, monday, sunday, monday])).toEqual({ success: true, data: {
      days, heatmap: [
        { formula_id: "a", Mon: 1, Tue: 1, Wed: 1, Thu: 1, Fri: 1, Sat: 1, Sun: 1 },
        { formula_id: "b", ...empty, Mon: 2, Sun: 1 },
      ], topFormulas: [{ id: "a", total: 7 }, { id: "b", total: 3 }],
    } });
  });

  it.each([
    "2026-11-01T01:30:00-04:00", "2026-11-01T01:30:00-05:00",
    "2026-10-25T17:00:00Z", "2026-10-26T00:30:00+07:00", "invalid",
  ])("matches legacy weekday semantics for %s", async stamp => {
    const day = new Date(stamp).toLocaleDateString("en-US", { weekday: "short" });
    const counts = days.includes(day) ? { ...empty, [day]: 1 } : empty;
    expect((await read([usage("a", stamp)])).data).toEqual({
      days, heatmap: [{ formula_id: "a", ...counts }], topFormulas: [{ id: "a", total: 1 }],
    });
  });

  it("keeps the first ten on ties and never carries counts between requests", async () => {
    const rows = Array.from({ length: 12 }, (_, index) => usage("id-" + index, "2026-11-01T12:00:00Z"));
    const report = (await read(rows)).data;
    expect(report.heatmap).toHaveLength(12);
    expect(report.topFormulas).toEqual(rows.slice(0, 10).map(row => ({ id: row.formula_id, total: 1 })));
    expect((await read([])).data.heatmap).toEqual([]);
  });
});

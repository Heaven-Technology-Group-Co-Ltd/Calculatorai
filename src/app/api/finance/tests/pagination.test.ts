import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FinanceFixture, ledger } from "./finance-fixture";
import { loadPaymentRevenue } from "@/lib/finance/payment-revenue";

const mocks = vi.hoisted(() => ({ client: vi.fn(), gate: vi.fn() }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: mocks.client }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: mocks.gate }));
import { GET as invoices } from "../invoices/route";
import { GET as subscriptions } from "../subscriptions/route";
import { GET as refunds } from "../refunds/route";
import { GET as revenue } from "../revenue/route";

const lists = { invoices, subscriptions, refunds };
type List = keyof typeof lists;

function request(name: List, query = "") {
  return lists[name](new NextRequest("https://example.invalid/api/finance/" + name + query));
}

function install(size: number) {
  const fixture = new FinanceFixture(ledger(size));
  mocks.client.mockReturnValue(fixture.client());
  return fixture;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-02T00:00:00Z"));
  mocks.gate.mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(Object.keys(lists) as List[])("%s", name => {
  it("keeps the old array envelope and avoids a count by default", async () => {
    const fixture = install(101);
    expect(await (await request(name)).json()).toEqual({ success: true, data: fixture.rows.slice(0, 100) });
    expect(fixture.requests).toHaveLength(1);
  });

  it.each([0, 99, 100, 101, 201])("provides every row exactly once at size %i", async size => {
    const fixture = install(size);
    const collected = [];
    for (let page = 1; page <= Math.max(1, Math.ceil(size / 100)); page++) {
      const response = await request(name, "?page=" + page);
      const body = await response.json();
      expect(body).toMatchObject({ success: true, total: size, page, per_page: 100 });
      collected.push(...body.data);
    }
    expect(collected).toEqual(fixture.rows);
    for (const url of fixture.requests) {
      expect(url.pathname).toBe("/rest/v1/" + name);
      expect(url.searchParams.get("order")).toBe("created_at.desc,id.asc");
      expect(url.searchParams.get("select")).not.toContain("*");
    }
  });

  it("handles custom sizes and out-of-range pages", async () => {
    const fixture = install(11);
    expect(await (await request(name, "?per_page=10")).json()).toMatchObject({ total: 11, page: 1, per_page: 10 });
    expect(await (await request(name, "?page=3&per_page=10")).json()).toEqual({
      success: true, total: 11, page: 3, per_page: 10, data: [],
    });
    expect(fixture.requests).toHaveLength(3);
  });

  it("rejects malformed bounds before querying", async () => {
    const fixture = install(5);
    for (const query of ["?page=0", "?page=-1", "?per_page=101", "?page=1.5", "?page=1&page=2", "?page=9007199254740992"]) {
      expect((await request(name, query)).status).toBe(400);
    }
    expect(fixture.requests).toHaveLength(0);
  });

  it("fails closed on missing counts and truncated results", async () => {
    const fixture = install(101);
    fixture.omitCount = true;
    expect((await request(name, "?page=1")).status).toBe(503);
    fixture.omitCount = false;
    fixture.cap = 50;
    expect((await request(name, "?page=1")).status).toBe(503);
  });

  it("requires admin before list access", async () => {
    mocks.gate.mockResolvedValue({ ok: false, failure: { status: 403, message: "Forbidden" } });
    expect((await request(name, "?page=2")).status).toBe(403);
    expect(mocks.client).not.toHaveBeenCalled();
  });
});

describe("gross USD payments", () => {
  it("reconciles the dashboard cards and UTC chart across short pages", async () => {
    const fixture = install(2000);
    fixture.cap = 250;
    const response = await revenue(new NextRequest("https://example.invalid/api/finance/revenue?days=30"));
    const report = (await response.json()).data;
    expect(report.revenue).toBe(2079.95);
    expect(report.arpu).toBe(2079.95 / 2000);
    expect(report.refunds).toBe(2000);
    const refundQuery = fixture.requests.find(url => url.pathname.endsWith("/refunds"));
    expect(refundQuery?.searchParams.get("status")).toBe("eq.processed");
    expect(refundQuery?.searchParams.get("created_at")).toBe("gte.2026-01-03T00:00:00.000Z");
    expect(report.monthlyRevenue).toEqual(["2026-01", "2026-02"].map(month => ({
      month,
      revenue: fixture.rows.filter(row => row.created_at.startsWith(month)).reduce((sum, row) => sum + row.amount_cents, 0) / 100,
    })));
  });

  it("stops at the page budget without returning a partial total", async () => {
    const fixture = install(129);
    fixture.cap = 1;
    await expect(loadPaymentRevenue(fixture.client(), 30)).rejects.toThrow("page budget");
    expect(fixture.requests).toHaveLength(128);
  });

  it.each([0, 1000, 1001, 2501])("reconciles %i payments at a server cap of 250", async size => {
    const fixture = install(size);
    fixture.cap = 250;
    const report = await loadPaymentRevenue(fixture.client(), 30);
    const cents = fixture.rows.reduce((sum, row) => sum + row.amount_cents, 0);
    expect(report.total).toBe(cents / 100);
    expect(report.months.reduce((sum, month) => sum + Math.round(month.revenue * 100), 0)).toBe(cents);
    expect(fixture.requests).toHaveLength(Math.max(1, Math.ceil(size / 250)));
    for (const url of fixture.requests) {
      expect(url.searchParams.get("status")).toBe("in.(succeeded,partially_refunded,refunded)");
      expect(url.searchParams.get("created_at")).toBe("gte.2026-01-03T00:00:00.000Z");
    }
  });

  it("groups by UTC month", async () => {
    const fixture = install(1);
    fixture.rows[0].created_at = "2026-02-01T01:00:00+07:00";
    expect((await loadPaymentRevenue(fixture.client(), 30)).months).toEqual([{ month: "2026-01", revenue: 1.01 }]);
  });

  it.each(["mixed", "failed", "drift", "repeat", "missing", "unsafe"])("rejects %s instead of a partial total", async mode => {
    const fixture = install(101);
    fixture.cap = 100;
    if (mode === "mixed") fixture.rows[100].currency = "eur";
    if (mode === "failed") fixture.failAt = 2;
    if (mode === "unsafe") fixture.rows[100].amount_cents = Number.MAX_SAFE_INTEGER;
    fixture.drift = mode === "drift";
    fixture.repeat = mode === "repeat";
    fixture.omitCount = mode === "missing";
    await expect(loadPaymentRevenue(fixture.client(), 30)).rejects.toThrow();
  });
});

describe.runIf(process.env.OPT06_BENCH === "1")("finance benchmark", () => {
  it.each(["list", "cap250", "cap1000"])("%s", async scenario => {
    const durations: number[] = [];
    for (let trial = -5; trial < 50; trial++) {
      const fixture = install(scenario === "list" ? 101 : 2000);
      fixture.cap = scenario === "cap250" ? 250 : 1000;
      const client = fixture.client();
      const start = performance.now();
      const measured = scenario === "list"
        ? (await (await request("invoices", "?page=2")).json()).data.length
        : (await loadPaymentRevenue(client, 30)).total;
      if (trial >= 0) durations.push(performance.now() - start);
      if (trial === 49) {
        durations.sort((a, b) => a - b);
        process.stdout.write(["OPT06", scenario, measured, fixture.requests.length, fixture.bytes, durations[24], durations[47]].join(" ") + "\n");
      }
    }
  });
});

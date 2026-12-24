import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dashboardCounts, financeMetrics, paymentMonths, reportingEnabled } from "./reporting-rpc";

const since = "2026-03-01T00:00:00.000Z";
const march = { month: "2026-03", cents: 201, usd: true };

function database(reply: unknown, error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ data: reply, error });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

afterEach(() => vi.unstubAllEnvs());

describe("admin reporting RPC", () => {
  it.each([undefined, "0", "false", "TRUE", "1"])("keeps RPC off for %s", flag => {
    vi.stubEnv("P52_REPORTING_RPC", flag);
    expect(reportingEnabled()).toBe(false);
  });

  it("uses an explicit opt-in", () => {
    vi.stubEnv("P52_REPORTING_RPC", "true");
    expect(reportingEnabled()).toBe(true);
  });

  it("preserves exact cents across months", async () => {
    const { client, rpc } = database([{ ...march, month: "2026-02", cents: 99 }, march]);
    expect(await paymentMonths(client, since)).toEqual({
      total: 3, months: [{ month: "2026-02", revenue: 0.99 }, { month: "2026-03", revenue: 2.01 }],
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("p52_payment_months", { p_since: since });
  });

  it("returns empty metrics without inventing revenue", async () => {
    const { client } = database({ months: [], users: 0, refunds: 0 });
    expect(await financeMetrics(client, since)).toEqual({ revenue: { total: 0, months: [] }, users: 0, refunds: 0 });
  });

  it.each([{ usd: false }, { cents: 1.1 }, { cents: null }, { month: "2026-13" }])(
    "rejects invalid payment buckets %j", async patch => {
      const months = [{ ...march, ...patch }];
      await expect(paymentMonths(database(months).client, since)).rejects.toThrow();
      await expect(financeMetrics(database({ months, users: 2, refunds: 1 }).client, since)).rejects.toThrow();
    });

  it("rejects a total above safe integer precision", async () => {
    const { client } = database([{ ...march, month: "2026-02", cents: Number.MAX_SAFE_INTEGER }, march]);
    await expect(paymentMonths(client, since)).rejects.toThrow("safe integer");
  });

  it("does not silently substitute zeros on RPC failure", async () => {
    const { client } = database(null, { code: "PGRST202" });
    await expect(paymentMonths(client, since)).rejects.toThrow("payment months");
    await expect(financeMetrics(client, since)).rejects.toThrow("finance metrics");
    await expect(dashboardCounts(client, { users: since, views: since })).rejects.toThrow("dashboard counts");
  });

  it("requires all counts before sending a report", async () => {
    const { client } = database({ views: 2, totalUsers: 3 });
    await expect(dashboardCounts(client, { users: since, views: since })).rejects.toThrow();
  });
});

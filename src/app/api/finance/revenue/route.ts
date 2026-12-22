import { financeMetrics, reportingEnabled } from "@/lib/admin/reporting-rpc";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withAdmin } from "@/lib/admin/with-admin";
/**
 * GET /api/finance/revenue
 *
 * Returns gross payment totals, average revenue per account, processed refund
 * count and a monthly breakdown for the selected reporting period.
 * Requires admin authentication.
 */
import { NextRequest } from "next/server";
import { loadPaymentRevenue, selectedRevenueDays } from "@/lib/finance/payment-revenue";
import { successResponse } from "@/lib/api-response";

function exactCount(source: { count: number | null; error: unknown }) {
  if (source.error || source.count === null || !Number.isSafeInteger(source.count) || source.count < 0) {
    throw new Error("Failed to load finance metrics");
  }
  return source.count;
}

async function readMetrics(supabase: SupabaseClient, since: string, days: number) {
  if (reportingEnabled()) return financeMetrics(supabase, since);
  const [revenue, users, refunds] = await Promise.all([
    loadPaymentRevenue(supabase, days, since),
    supabase.from("users").select("id", { count: "exact", head: true }),
    supabase.from("refunds").select("id", { count: "exact", head: true }).eq("status", "processed").gte("created_at", since),
  ]);
  return { revenue, users: exactCount(users), refunds: exactCount(refunds) };
}

export async function GET(request: NextRequest) {
  return withAdmin(request, async ({ supabase }) => {

    const days = selectedRevenueDays(new URL(request.url).searchParams);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const { revenue, users, refunds } = await readMetrics(supabase, since, days);
    return successResponse({
      revenue: revenue.total,
      arpu: users ? revenue.total / users : null,
      refunds,
      monthlyRevenue: revenue.months,
    });
  });
}

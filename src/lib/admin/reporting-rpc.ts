import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const count = z.int().nonnegative();
const dashboard = z.object({
  totalUsers: count, recentUsers: count, activeUsers: count, views: count, previousViews: count,
});
const months = z.array(z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), cents: z.int(), usd: z.literal(true),
}));
const finance = z.object({ months, users: count, refunds: count });

export function reportingEnabled(): boolean {
  return process.env.P52_REPORTING_RPC === "true";
}

export async function dashboardCounts(client: SupabaseClient, since: {
  users: string; views: string; previous?: string; active?: string;
}) {
  const { data: counts, error } = await client.rpc("p52_dashboard_counts", {
    p_users_since: since.users, p_views_since: since.views,
    p_previous_since: since.previous ?? null, p_active_since: since.active ?? null,
  });
  if (error) throw new Error("Failed to load dashboard counts");
  return dashboard.parse(counts);
}

function revenueSummary(buckets: z.infer<typeof months>) {
  const cents = buckets.reduce((sum, bucket) => sum + bucket.cents, 0);
  if (!Number.isSafeInteger(cents)) throw new Error("Revenue exceeds safe integer range");
  return {
    total: cents / 100,
    months: buckets.map(bucket => ({ month: bucket.month, revenue: bucket.cents / 100 })),
  };
}

export async function paymentMonths(client: SupabaseClient, since: string) {
  const { data: buckets, error } = await client.rpc("p52_payment_months", { p_since: since });
  if (error) throw new Error("Failed to load payment months");
  return revenueSummary(months.parse(buckets));
}

export async function financeMetrics(client: SupabaseClient, since: string) {
  const { data: summary, error } = await client.rpc("p52_finance", { p_since: since });
  if (error) throw new Error("Failed to load finance metrics");
  const parsed = finance.parse(summary);
  return { revenue: revenueSummary(parsed.months), users: parsed.users, refunds: parsed.refunds };
}

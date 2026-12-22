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

const weekly = z.object({ newUsers: count, totalUsers: count, pvThisWeek: count, pvLastWeek: count });

export async function weeklyCounts(client: SupabaseClient, period: {
  start: string; previous: string; cutoff: string;
}) {
  const { data: counts, error } = await client.rpc("p52_weekly_counts", {
    p_start: period.start, p_previous: period.previous, p_cutoff: period.cutoff,
  });
  const checked = weekly.safeParse(counts);
  if (error || !checked.success) throw new Error("Failed to load weekly counts");
  return checked.data;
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
  const checked = finance.safeParse(summary);
  if (error || !checked.success) throw new Error("Failed to load finance metrics");
  const { months: buckets, users, refunds } = checked.data;
  return { revenue: revenueSummary(buckets), users, refunds };
}

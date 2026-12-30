import { dashboardCounts, paymentMonths, reportingEnabled } from "@/lib/admin/reporting-rpc";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withAdmin } from "@/lib/admin/with-admin";
import { loadPaymentRevenue, selectedRevenueDays } from "@/lib/finance/payment-revenue";
import { computePercentages } from "./percentages";
import { visitorChartFor } from "./visitor-chart";
/**
 * Stats API — serves real data to the dashboard Overview page.
 *
 * GET /api/stats
 *
 * Admin-only endpoint. Returns aggregated statistics with no PII.
 */

import { NextRequest } from "next/server";
import { successResponse } from "@/lib/api-response";

/** Parse User-Agent string into device type */
function parseDeviceType(ua: string | null): "desktop" | "mobile" | "tablet" {
  if (!ua) return "desktop";
  const lower = ua.toLowerCase();
  if (/tablet|ipad/.test(lower)) return "tablet";
  if (/mobile|android|iphone|ipod/.test(lower)) return "mobile";
  return "desktop";
}

async function readCounts(client: SupabaseClient, users: string, views: string, active: string) {
  if (reportingEnabled()) return dashboardCounts(client, { users, views, active });
  const [total, recent, viewsTotal, activeUsers] = await Promise.all([
    client.from("users").select("id", { count: "exact", head: true }),
    client.from("users").select("id", { count: "exact", head: true }).gte("created_at", users),
    client.from("page_views").select("id", { count: "exact", head: true }).gte("created_at", views),
    client.from("users").select("id", { count: "exact", head: true }).gte("last_active_at", active),
  ]);
  if (total.error) {
    console.error("[Stats] users total failed:", total.error.message);
    throw new Error("Failed to load stats");
  }
  if (recent.error) {
    console.error("[Stats] users recent failed:", recent.error.message);
    throw new Error("Failed to load stats");
  }
  if (viewsTotal.error) {
    console.error("[Stats] page views failed:", viewsTotal.error.message);
    throw new Error("Failed to load stats");
  }
  if (activeUsers.error) {
    console.error("[Stats] active users failed:", activeUsers.error.message);
    throw new Error("Failed to load stats");
  }
  return { totalUsers: total.count, recentUsers: recent.count, views: viewsTotal.count, activeUsers: activeUsers.count };
}

export async function GET(request: NextRequest) {
  return withAdmin(request, async ({ supabase }) => {

    const nowMs = Date.now();
    const yesterday = new Date(nowMs - 86_400_000).toISOString();
    const sevenDaysMs = nowMs - 7 * 86_400_000;
    const sevenDaysAgo = new Date(sevenDaysMs).toISOString();
    const chartStart = new Date();
    chartStart.setDate(chartStart.getDate() - 6);
    chartStart.setHours(0, 0, 0, 0);
    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);
    const days = selectedRevenueDays(new URL(request.url).searchParams);
    const since = new Date(nowMs - days * 86_400_000).toISOString();
    const [counts, viewRows, revenue, signupRows, latest] = await Promise.all([
      readCounts(supabase, yesterday, sevenDaysAgo, since),
      supabase.from("page_views").select("session_id, user_agent, created_at").gte("created_at", sevenDaysAgo < chartStart.toISOString() ? sevenDaysAgo : chartStart.toISOString()).order("created_at", { ascending: false }).limit(10000),
      reportingEnabled() ? paymentMonths(supabase, since) : loadPaymentRevenue(supabase, days),
      supabase.from("users").select("created_at").gte("created_at", twelveMonthsAgo.toISOString()).order("created_at", { ascending: true }),
      supabase.from("users").select("name, created_at").order("created_at", { ascending: false }).limit(8),
    ]);
    if (viewRows.error) {
      console.error("[Stats] page views range failed:", viewRows.error.message);
      throw new Error("Failed to load stats");
    }
    if (signupRows.error) {
      console.error("[Stats] user signups failed:", signupRows.error.message);
      throw new Error("Failed to load stats");
    }
    if (latest.error) {
      console.error("[Stats] latest users failed:", latest.error.message);
      throw new Error("Failed to load stats");
    }
    const { totalUsers, recentUsers, views: totalPageViews7d, activeUsers } = counts;
    const signups = signupRows.data;
    const latestUsers = latest.data;
    const monthlyRevenue = revenue.total;
    const views = viewRows.data ?? [];
    const activeRows = views.filter((view) => new Date(view.created_at).getTime() >= nowMs - 300_000);
    const activeSessions = new Set(activeRows.filter((view) => view.session_id).map((view) => view.session_id)).size
      + activeRows.filter((view) => !view.session_id).length;
    const seenDevices = new Set<string>();
    const deviceCounts = { desktop: 0, mobile: 0, tablet: 0 };
    for (const view of views) {
      const timestamp = Date.parse(view.created_at);
      if (!Number.isFinite(timestamp) || timestamp < sevenDaysMs || (view.session_id && seenDevices.has(view.session_id))) continue;
      if (view.session_id) seenDevices.add(view.session_id);
      deviceCounts[parseDeviceType(view.user_agent)]++;
    }
    const percentages = computePercentages(deviceCounts);
    const deviceData = (["desktop", "mobile", "tablet"] as const).map((device) => ({
      device: device[0].toUpperCase() + device.slice(1), name: device[0].toUpperCase() + device.slice(1),
      count: deviceCounts[device], value: percentages[device],
    }));

    const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlySignups: Record<string, number> = {};
    if (signups) {
      for (const row of signups) {
        const d = new Date(row.created_at);
        const key = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, "0")}`;
        monthlySignups[key] = (monthlySignups[key] || 0) + 1;
      }
    }

    const userGrowth: { month: string; value: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date();
      const targetMonth = d.getMonth() - i;
      d.setMonth(targetMonth);
      const key = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, "0")}`;
      userGrowth.push({ month: monthLabels[d.getMonth()], value: monthlySignups[key] || 0 });
    }

    const recentActivity = (latestUsers || []).map((u) => {
      return {
        user: u.name || "User",
        action: "New user registered",
        time: u.created_at,
        icon: "fa-user-plus",
        color: "#60a5fa",
      };
    });

    const visitorChart = visitorChartFor(views, chartStart);

    return successResponse({
      totalUsers: totalUsers || 0,
      activeUsers: activeUsers ?? 0,
      recentUsers: recentUsers || 0,
      activeSessions: activeSessions || 0,
      userGrowth,
      recentActivity,
      visitorChart,
      deviceData,
      monthlyRevenue,
      totalPageViews7d: totalPageViews7d || 0,
      serverTime: new Date().toISOString(),
    });
  });
}

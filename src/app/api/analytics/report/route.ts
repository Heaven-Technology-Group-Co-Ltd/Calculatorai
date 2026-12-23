import { reportingEnabled, weeklyCounts } from "@/lib/admin/reporting-rpc";
import { isAllowedWebhookUrl } from "@/lib/admin/schemas";
/**
 * GET /api/analytics/report
 *
 * Returns the timestamp of the last weekly report sent.
 * Requires admin authentication.
 */
/**
 * POST /api/analytics/report
 *
 * Generates and sends a weekly analytics report to the Discord webhook.
 * Requires admin authentication.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { withAdmin } from "@/lib/admin/with-admin";
import { successResponse, badRequestResponse } from "@/lib/api-response";
import { TriggerReportSchema, type TriggerReport } from "@/lib/admin/schemas";

function reportWindow(end: Date) {
  const before = (ms: number) => new Date(end.getTime() - ms).toISOString();
  const week = 7 * 86_400_000;
  const start = before(week);
  const cutoff = end.toISOString();
  const label = (iso: string) => iso.slice(0, 16).replace("T", " ");
  return {
    start, cutoff, previous: before(2 * week), onlineSince: before(300_000),
    range: `${label(start)} – ${label(cutoff)} UTC`,
  };
}

async function readPair<A, B>(first: PromiseLike<A>, second: PromiseLike<B>) {
  const [left, right] = await Promise.allSettled([first, second] as const);
  if (left.status === "rejected") throw left.reason;
  if (right.status === "rejected") throw right.reason;
  return [left.value, right.value] as const;
}

function exactCount(reply: { error: unknown; count: number | null }) {
  const { count } = reply;
  if (reply.error || count === null || !Number.isSafeInteger(count) || count < 0) {
    throw new Error("Weekly report count unavailable");
  }
  return count;
}

function reportRows<T>(reply: { error: unknown; data: T[] | null }) {
  if (reply.error || !Array.isArray(reply.data)) throw new Error("Weekly report rows unavailable");
  return reply.data;
}

async function userCounts(supabase: ReturnType<typeof getSupabaseAdmin>, { start, cutoff }: ReturnType<typeof reportWindow>) {
  const [recent, accounts] = await readPair(
    supabase.from("users").select("id", { count: "exact", head: true }).gte("created_at", start).lt("created_at", cutoff),
    supabase.from("users").select("id", { count: "exact", head: true }),
  );
  const newUsers = exactCount(recent);
  const totalUsers = exactCount(accounts);
  return { newUsers, totalUsers };
}

async function viewCounts(supabase: ReturnType<typeof getSupabaseAdmin>, { start, cutoff, previous }: ReturnType<typeof reportWindow>) {
  const [currentViews, previousViews] = await readPair(
    supabase.from("page_views").select("id", { count: "exact", head: true }).gte("created_at", start).lt("created_at", cutoff),
    supabase.from("page_views").select("id", { count: "exact", head: true }).gte("created_at", previous).lt("created_at", start),
  );
  const pvThisWeek = exactCount(currentViews);
  const pvLastWeek = exactCount(previousViews);
  return { pvThisWeek, pvLastWeek };
}

async function getReportData(supabase: ReturnType<typeof getSupabaseAdmin>, period: ReturnType<typeof reportWindow>) {
  const { start, cutoff, onlineSince } = period;
  const counts = reportingEnabled() ? await weeklyCounts(supabase, period) : null;
  const { newUsers, totalUsers } = counts ?? await userCounts(supabase, period);

  const [active, usage] = await readPair(
    supabase.from("page_views").select("session_id").gte("created_at", onlineSince).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(10000),
    supabase.from("formula_usage").select("formula_id").gte("created_at", start).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(10000),
  );
  const activeViews = reportRows(active);
  const formulaData = reportRows(usage);

  const { pvThisWeek, pvLastWeek } = counts ?? await viewCounts(supabase, period);

  const countryData = reportRows(await supabase.from("page_views").select("country")
    .gte("created_at", start).lt("created_at", cutoff).not("country", "is", null)
    .order("created_at", { ascending: false }).limit(10000));

  const onlineNow = new Set(activeViews.filter((view) => view.session_id).map((view) => view.session_id)).size
    + activeViews.filter((view) => !view.session_id).length;

  const topFormula = mostFrequent(formulaData.map(row => row.formula_id));

  const wow = pvLastWeek > 0 ? Math.round((pvThisWeek - pvLastWeek) / pvLastWeek * 100) : 0;
  const topCountry = mostFrequent(countryData.map(row => row.country));

  return {
    newUsers, totalUsers, onlineNow,
    topFormula: topFormula ? { name: topFormula[0], uses: topFormula[1] } : null,
    pvThisWeek, wowChange: wow,
    topCountry: topCountry ? { code: topCountry[0], pct: Math.round((topCountry[1] / countryData.length) * 100) } : null,
  };
}

function mostFrequent(keys: (string | null)[]) {
  const frequencies: Record<string, number> = Object.create(null);
  for (const key of keys) {
    if (key) frequencies[key] = (frequencies[key] ?? 0) + 1;
  }
  return Object.entries(frequencies).sort((a, b) => b[1] - a[1])[0];
}

async function reportDestination(supabase: ReturnType<typeof getSupabaseAdmin>, webhookId?: TriggerReport["webhook_id"]) {
  if (webhookId !== undefined) {
    const selected = await supabase.from("discord_webhooks").select("url").eq("id", webhookId).maybeSingle();
    if (selected.error) throw new Error("Weekly report webhook lookup failed");
    if (selected.data) return selected.data.url;
  }
  const fallback = await supabase.from("discord_webhooks").select("url")
    .eq("status", "active").eq("event_type", "analytics").limit(1).maybeSingle();
  if (fallback.error) throw new Error("Default report webhook lookup failed");
  return fallback.data?.url;
}

export async function GET(request: NextRequest) {
  return withAdmin(request, async ({ supabase }) => {
    const history = reportRows(await supabase.from("admin_audit_log").select("created_at")
      .eq("action", "weekly_report_sent").order("created_at", { ascending: false }).limit(1));
    return successResponse({ lastSent: history[0]?.created_at ?? null });
  });
}

export async function POST(request: NextRequest) {
  return withAdmin(request, async ({ supabase, audit }) => {

    const body = await request.json();
    const parsed = TriggerReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: `Validation failed: ${parsed.error.issues.map((i) => i.message).join("; ")}` },
        { status: 422 }
      );
    }

    const webhookUrl = await reportDestination(supabase, parsed.data.webhook_id);
    if (!webhookUrl || !isAllowedWebhookUrl(webhookUrl)) return badRequestResponse("No valid analytics webhook configured");

    const period = reportWindow(new Date());
    const d = await getReportData(supabase, period);
    const { range } = period;

    const weeklyMessage = {
      username: "Analytics Reporter",
      embeds: [{
        title: `📊 Weekly Analytics Report — ${range}`,
        color: 0x3498db,
        fields: [
          { name: "👥 Users", value: `+${d.newUsers} new · ${d.totalUsers} total · ${d.onlineNow} online`, inline: true },
          { name: "📐 Top Formula", value: d.topFormula ? `${d.topFormula.name} (${d.topFormula.uses} uses)` : "N/A", inline: true },
          { name: "📈 Page Views", value: `${d.pvThisWeek.toLocaleString()} (${d.wowChange >= 0 ? "+" : ""}${d.wowChange}% WoW)`, inline: true },
          { name: "🌍 Top Country", value: d.topCountry ? `:flag_${d.topCountry.code.toLowerCase()}: ${d.topCountry.code} (${d.topCountry.pct}%)` : "N/A", inline: true },
        ],
        footer: { text: "No PII included — aggregated statistics only" },
        timestamp: period.cutoff,
      }],
    };

    await audit({ action: "weekly_report_sent", metadata: { range } }, async () => {
      const response = await fetch(webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(weeklyMessage) });
      if (!response.ok) throw new Error(`Discord responded ${response.status}`);
    });
    return successResponse({ sent: true, range });
  });
}

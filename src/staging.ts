import app from "vinext/server/fetch-handler";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { collectChecks } from "@/lib/status/probes";
import { StatusTiming } from "@/lib/status/status-timing";

type Bindings = Record<string, string | undefined>;
type Schedule = { scheduledTime: number; cron: string };

function isolated(env: Bindings) {
  const expected = env.STAGING_SUPABASE_ORIGIN ?? "";
  return /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(expected)
    && env.SUPABASE_URL === expected
    && env.SUPABASE_ANON_KEY?.startsWith("sb_publishable_")
    && env.SUPABASE_SERVICE_ROLE_KEY === env.SUPABASE_ANON_KEY
    && /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? "")
    && env.STATUS_SOURCE === "scheduled";
}

async function runSchedule(event: Schedule, env: Bindings) {
  if (!isolated(env) || !env.STATUS_WRITER_TOKEN) throw new Error("Unsafe staging bindings");
  const db = getSupabaseAdmin();
  if (event.cron === "17 3 * * *") {
    const { error } = await db.rpc("status_p2_prune").setHeader("x-status-writer", env.STATUS_WRITER_TOKEN);
    if (error) throw new Error("QA status retention failed");
    return;
  }
  if (event.cron !== "* * * * *") throw new Error("Unknown status schedule");
  const observed = new Date();
  const checks = await collectChecks(db, new StatusTiming(), true);
  const { error } = await db.rpc("status_p2_publish", {
    p_slot: new Date(Math.floor(event.scheduledTime / 60_000) * 60_000).toISOString(),
    p_observed: observed.toISOString(),
    p_checks: checks,
  }).setHeader("x-status-writer", env.STATUS_WRITER_TOKEN).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("QA snapshot publication failed");
}

const stagingWorker = {
  fetch(request: Request, env: Bindings, ctx: unknown) {
    if (!isolated(env)) return new Response("Staging isolation check failed", { status: 503 });
    if (new URL(request.url).pathname === "/__staging/isolation") {
      return Response.json({ isolated: true, mode: "restricted", stripe: "test" });
    }
    return app.fetch(request, env, ctx);
  },
  scheduled: runSchedule,
};

export default stagingWorker;

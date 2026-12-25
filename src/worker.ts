import app from "vinext/server/fetch-handler";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { collectChecks } from "@/lib/status/probes";
import { StatusTiming } from "@/lib/status/status-timing";

type Bindings = Record<string, string | undefined>;
type Schedule = { scheduledTime: number; cron: string };

const PUBLISH_CRON = "* * * * *";
const PRUNE_CRON = "17 3 * * *";

function dailyPruneDue(scheduledTime: number) {
  const at = new Date(scheduledTime);
  return at.getUTCHours() === 3 && at.getUTCMinutes() === 17;
}

function requireToken(env: Bindings) {
  const token = env.STATUS_WRITER_TOKEN;
  if (!token) {
    console.error("[Status] STATUS_WRITER_TOKEN is not configured");
    throw new Error("Missing status writer token");
  }
  return token;
}

async function runPrune(db: ReturnType<typeof getSupabaseAdmin>, token: string) {
  const { error } = await db.rpc("status_p2_prune").setHeader("x-status-writer", token);
  if (error) {
    console.error("[Status] Prune failed:", error.message);
    throw new Error("Status retention failed");
  }
}

async function publishSnapshot(db: ReturnType<typeof getSupabaseAdmin>, token: string, event: Schedule) {
  const observed = new Date();
  const checks = await collectChecks(db, new StatusTiming(), true);
  const { data: published, error } = await db.rpc("status_p2_publish", {
    p_slot: new Date(Math.floor(event.scheduledTime / 60_000) * 60_000).toISOString(),
    p_observed: observed.toISOString(),
    p_checks: checks,
  }).setHeader("x-status-writer", token).abortSignal(AbortSignal.timeout(5000));
  if (error) {
    const label = error.message.includes("Invalid publish window")
      ? "Snapshot publish rejected by publish window:"
      : "Snapshot publish failed:";
    console.error("[Status]", label, error.message);
    throw new Error("Status snapshot publication failed");
  }
  if (published === false) console.warn("[Status] Snapshot slot already published");
}

async function runSchedule(event: Schedule, env: Bindings) {
  if (event.cron !== PUBLISH_CRON && event.cron !== PRUNE_CRON) {
    console.error("[Status] Unknown status schedule:", event.cron);
    throw new Error("Unknown status schedule");
  }
  const token = requireToken(env);
  const db = getSupabaseAdmin();
  if (event.cron === PRUNE_CRON) {
    await runPrune(db, token);
    return;
  }
  await publishSnapshot(db, token, event);
  if (dailyPruneDue(event.scheduledTime)) await runPrune(db, token);
}

const productionWorker = {
  fetch(request: Request, env: Bindings, ctx: unknown) {
    return app.fetch(request, env, ctx);
  },
  scheduled: runSchedule,
};

export default productionWorker;

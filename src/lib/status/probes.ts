import type { SupabaseClient } from "@supabase/supabase-js";
import { getRuntimeHealth } from "@/lib/runtime-health";
import type { StatusTiming } from "./status-timing";
import type { ServiceKey as Service, ServiceCheck } from "./status-model";

// Static, service-specific messages only — upstream error text (PostgREST,
// Stripe SDK, socket errors) must not reach the public status page; details stay in server logs.
function fail(start: number, err: unknown, message: string): ServiceCheck {
  console.error("[Status] Check failed:", err);
  return {
    status: "error",
    latencyMs: Date.now() - start,
    message,
  };
}

async function withTimeout<T>(probe: (signal: AbortSignal) => PromiseLike<T>, message: string): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(message));
    }, 3_000);
  });
  try {
    return await Promise.race([probe(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function newer(generation: number, cached: { generation: number } | null) {
  return !cached || generation > cached.generation;
}

type CachedCheck = { check: ServiceCheck; at: number; generation: number };
let emailProbeCache: CachedCheck | null = null;
const EMAIL_PROBE_TTL = 60_000;
let stripeCache: CachedCheck | null = null;
const STRIPE_TTL = 60_000;

async function checkSupabase(db: SupabaseClient, fresh: boolean): Promise<ServiceCheck> {
  const start = Date.now();
  try {
    const { error } = await withTimeout(
      signal => fresh ? db.rpc("status_p2_read").abortSignal(signal) : db.from("health_checks").select("id").abortSignal(signal).limit(1),
      "Supabase timeout",
    );
    if (error) throw error;
    return { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    return fail(start, err, "Database connection failed");
  }
}

async function checkStripe(timing: StatusTiming, fresh: boolean, generation: number): Promise<ServiceCheck> {
  if (!fresh && stripeCache && Date.now() - stripeCache.at < STRIPE_TTL) {
    timing.mark("stripe_hit");
    return stripeCache.check;
  }
  const start = Date.now();
  let check: ServiceCheck;
  try {
    const { getStripe } = await import("@/lib/stripe");
    await withTimeout(() => getStripe().balance.retrieve({}, { timeout: 3_000, maxNetworkRetries: 0 }), "Stripe timeout");
    check = { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    check = fail(start, err, "Stripe API unreachable");
  }
  if (newer(generation, stripeCache)) stripeCache = { check, generation, at: Date.now() };
  return check;
}

async function fetchEmailStatus(signal: AbortSignal) {
  const response = await fetch("https://api.resend.com", { signal });
  if (!response.ok) throw new Error(`Email API returned ${response.status}`);
}

async function checkEmail(timing: StatusTiming, fresh: boolean, generation: number): Promise<ServiceCheck> {
  if (!fresh && emailProbeCache && Date.now() - emailProbeCache.at < EMAIL_PROBE_TTL) {
    timing.mark("email_hit");
    return emailProbeCache.check;
  }
  const start = Date.now();
  let check: ServiceCheck;
  try {
    if (!process.env.EMAIL_API_KEY?.trim()) return { status: "error", latencyMs: 0, message: "Email API not configured" };
    await withTimeout(fetchEmailStatus, "Email timeout");
    check = { status: "ok", latencyMs: Date.now() - start, message: "API reachable; email delivery not verified" };
  } catch (err) {
    check = fail(start, err, "Email API unreachable");
  }
  if (newer(generation, emailProbeCache)) emailProbeCache = { check, generation, at: Date.now() };
  return check;
}

// In-process runtime probe. A serverless function must not call its own HTTP
// endpoint: the nested invocation added a cold-start hop and read a stale env
// name (NEXT_PUBLIC_URL), so the check reported "unreachable" on a healthy app.
function checkNextjs(): ServiceCheck {
  const start = Date.now();
  const { ok } = getRuntimeHealth();
  return ok
    ? { status: "ok", latencyMs: Date.now() - start }
    : { status: "error", latencyMs: Date.now() - start, message: "Runtime uptime unavailable" };
}

let probeSequence = 0;

export async function collectChecks(db: SupabaseClient, timing: StatusTiming, fresh = false): Promise<Record<Service, ServiceCheck>> {
  const generation = ++probeSequence;
  const [supabaseCheck, stripeCheck, smtpCheck] = await Promise.all([
    timing.measure("db", () => checkSupabase(db, fresh)),
    timing.measure("stripe", () => checkStripe(timing, fresh, generation)),
    timing.measure("email", () => checkEmail(timing, fresh, generation)),
  ]);
  const stopRuntime = timing.start("runtime");
  const nextjs = checkNextjs();
  stopRuntime();
  return {
    supabase: supabaseCheck,
    stripe: stripeCheck,
    smtp: smtpCheck,
    nextjs,
  };
}

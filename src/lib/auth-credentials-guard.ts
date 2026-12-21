import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { consumePolicy, RATE_LIMIT_POLICIES } from "@/lib/rate-limit-policies";
import { getClientIpFromHeaders } from "@/lib/client-ip";
import { getSupabaseAdmin } from "@/lib/supabase-client";

type SignInContext = {
  path?: string;
  body?: { email?: unknown; password?: unknown };
  headers?: Headers;
};

// bcrypt compare against a runtime-generated dummy hash runs when the email is
// unknown, so an early rejection cannot be timed to enumerate addresses (a real
// compare costs ~100ms at cost 12; skipping it is measurable).
let timingEqualizerHashPromise: Promise<string> | null = null;

function getTimingEqualizerHash(): Promise<string> {
  timingEqualizerHashPromise ??= bcrypt.hash(randomUUID(), 12).catch((error) => {
    timingEqualizerHashPromise = null;
    throw error;
  });
  return timingEqualizerHashPromise;
}

async function equalizeTiming(password: string): Promise<void> {
  await bcrypt.compare(password, await getTimingEqualizerHash());
}

function tooManyAttempts(): APIError {
  return new APIError("TOO_MANY_REQUESTS", { message: "Too many login attempts. Please try again later." });
}

export const credentialSignInMiddleware = createAuthMiddleware(async ({ path, body, headers }) => {
  const decision = await credentialSignInGuard({ path, body, headers });
  if (decision !== true) throw decision;
});

/**
 * Runs before better-auth processes [/sign-in/email]. Returns `true` to let the
 * request continue, or an APIError whose message is the app's existing
 * ban/unverified credential so the login UI keeps its exact copy.
 */
export async function credentialSignInGuard(context: SignInContext): Promise<true | APIError> {
  if (context.path !== "/sign-in/email") return true;
  const email = typeof context.body?.email === "string" ? context.body.email.trim().toLowerCase() : "";
  const password = typeof context.body?.password === "string" ? context.body.password : "";
  if (!email || !password) return true;

  const ip = getClientIpFromHeaders(context.headers ?? new Headers());
  const accountGate = await consumePolicy(RATE_LIMIT_POLICIES.LOGIN_IP_ACCOUNT, `${ip}:${email}`);
  const ipGate = ip === "unknown" ? null : await consumePolicy(RATE_LIMIT_POLICIES.LOGIN_IP, ip);
  if (!accountGate.allowed || (ipGate && !ipGate.allowed)) {
    await equalizeTiming(password);
    return tooManyAttempts();
  }

  const { data: user, error } = await getSupabaseAdmin().from("users")
    .select("email_verified, is_banned")
    .eq("email", email)
    .single();

  if (error?.code === "PGRST116") {
    await equalizeTiming(password);
    return true;
  }
  if (error) throw new APIError("SERVICE_UNAVAILABLE", { message: "Sign-in is temporarily unavailable" });
  if (!user) return true;

  // Ban wins over verification so a banned unverified account cannot probe state.
  if (user.is_banned === true) return new APIError("FORBIDDEN", { message: "USER_BANNED" });
  if (!user.email_verified) return new APIError("FORBIDDEN", { message: "EMAIL_UNVERIFIED" });
  return true;
}

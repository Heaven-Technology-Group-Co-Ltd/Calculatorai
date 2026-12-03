import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { RATE_LIMIT } from "@/lib/api-constants";
import { checkRateLimitStrict } from "@/lib/rate-limiter";
import { isSessionValid } from "@/lib/admin/session-store";
import { getSessionFromRequest } from "@/lib/auth-session";
import type { AdminUser } from "@/lib/admin/auth-middleware";

export type AdminGateFailure = (
  | { kind: "unauthenticated"; status: 401; message: string }
  | { kind: "forbidden"; status: 403; message: string }
  | { kind: "rate_limited"; status: 429; message: string }
  | { kind: "unavailable"; status: 503; message: string }
) & { headers?: Record<string, string> };

export type AdminGateResult =
  | { ok: true; user: AdminUser }
  | { ok: false; failure: AdminGateFailure };

const FAILURES = {
  unauthenticated: (message: string): AdminGateFailure => ({
    kind: "unauthenticated",
    status: 401,
    message,
  }),
  forbidden: (message: string): AdminGateFailure => ({
    kind: "forbidden",
    status: 403,
    message,
  }),
  rateLimited: (): AdminGateFailure => ({
    kind: "rate_limited",
    status: 429,
    message: "Too many requests. Please try again later.",
  }),
  unavailable: (): AdminGateFailure => ({
    kind: "unavailable",
    status: 503,
    message: "Service temporarily unavailable. Please try again shortly.",
  }),
} as const;

function failure(failure: AdminGateFailure): AdminGateResult {
  return { ok: false, failure };
}

export async function checkAdminGate(
  request: NextRequest,
  options: { rateLimitKey?: string } = {}
): Promise<AdminGateResult> {
  if (options.rateLimitKey) {
    try {
      const limit = await checkRateLimitStrict(
        options.rateLimitKey,
        RATE_LIMIT.ADMIN.limit,
        RATE_LIMIT.ADMIN.windowMs
      );
      if (!limit.allowed) return failure(FAILURES.rateLimited());
    } catch {
      return failure(FAILURES.unavailable());
    }
  }

  let session;
  try {
    session = await getSessionFromRequest(request);
  } catch {
    return failure(FAILURES.unauthenticated("Authentication required"));
  }

  if (!session?.user) {
    return failure(FAILURES.unauthenticated("Authentication required"));
  }

  if (session.user.impersonatedBy) {
    return failure(FAILURES.forbidden("Admin privileges disabled during impersonation"));
  }

  const userId = session.user.id;

  let sessionValid: boolean;
  let user: (AdminUser & { is_banned?: boolean }) | null;
  try {
    const supabase = getSupabaseAdmin();
    const [isValid, userResult] = await Promise.all([
      isSessionValid(userId, session.createdAt),
      supabase
        .from("users")
        .select("id, name, email, is_admin, is_banned")
        .eq("id", userId)
        .single(),
    ]);

    // PGRST116 = no row (deleted user); any other query error = dependency failure.
    if (userResult.error && userResult.error.code !== "PGRST116") {
      return failure(FAILURES.unavailable());
    }
    sessionValid = isValid;
    user = userResult.data;
  } catch {
    return failure(FAILURES.unavailable());
  }

  if (!sessionValid) {
    return failure(FAILURES.unauthenticated("Session has been revoked"));
  }
  if (!user) {
    return failure(FAILURES.unauthenticated("Authentication required"));
  }
  if (user.is_banned === true) {
    return failure(FAILURES.unauthenticated("Account has been banned"));
  }
  if (user.is_admin !== true) {
    return failure(FAILURES.forbidden("Admin privileges required"));
  }

  return {
    ok: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      is_admin: user.is_admin,
    },
  };
}

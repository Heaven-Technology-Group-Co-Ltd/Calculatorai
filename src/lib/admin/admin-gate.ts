import { NextRequest } from "next/server";
import { RATE_LIMIT } from "@/lib/api-constants";
import { checkRateLimitStrict } from "@/lib/rate-limiter";
import { readAdminState } from "./admin-state";
import { withAdminIdentity } from "./session-scope";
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

async function checkQuota(key: string): Promise<AdminGateFailure | null> {
  try {
    const limit = await checkRateLimitStrict(key, RATE_LIMIT.ADMIN.limit, RATE_LIMIT.ADMIN.windowMs);
    return limit.allowed ? null : FAILURES.rateLimited();
  } catch {
    return FAILURES.unavailable();
  }
}

function snapshotEnabled(key?: string) {
  return Boolean(key) && process.env.P53_ADMIN_STATE_RPC === "true";
}

export async function checkAdminGate(
  request: NextRequest,
  options: { rateLimitKey?: string } = {}
): Promise<AdminGateResult> {
  if (options.rateLimitKey) {
    const denied = await checkQuota(options.rateLimitKey);
    if (denied) return failure(denied);
  }

  const useSnapshot = snapshotEnabled(options.rateLimitKey);
  let session;
  try {
    const read = () => getSessionFromRequest(request);
    session = await (useSnapshot ? withAdminIdentity(read) : read());
  } catch {
    return failure(FAILURES.unauthenticated("Authentication required"));
  }

  if (!session?.user) {
    return failure(FAILURES.unauthenticated("Authentication required"));
  }

  if (session.user.impersonatedBy) {
    return failure(FAILURES.forbidden("Admin privileges disabled during impersonation"));
  }

  return authorize(session.user.id, session.createdAt, useSnapshot);
}

async function authorize(userId: string, createdAt: Date, useSnapshot: boolean): Promise<AdminGateResult> {
  let sessionValid: boolean;
  let user: (AdminUser & { is_banned?: boolean }) | null;
  try {
    ({ sessionValid, user } = await readAdminState(userId, createdAt, useSnapshot));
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

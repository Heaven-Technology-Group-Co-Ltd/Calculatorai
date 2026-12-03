/**
 * POST /api/users/[id]/impersonate
 * DELETE /api/users/[id]/impersonate
 *
 * POST: Creates a temporary impersonation session for the target user (admin only)
 * while stashing the original admin session token in an HttpOnly backup cookie
 * so the admin's own session is never irreversibly destroyed.
 *
 * DELETE: Restores the original admin session from the backup cookie and clears
 * the backup cookie.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { withAdmin } from "@/lib/admin/with-admin";
import { isSessionValid } from "@/lib/admin/session-store";
import { getAdminBackupCookieName, getSessionCookieName } from "@/lib/session-cookie";
import { auth } from "@/lib/auth";
import { APIError } from "better-auth/api";
import {
  successResponse,
  unauthorizedResponse,
  forbiddenResponse,
  serverErrorResponse,
} from "@/lib/api-response";

const IMPERSONATION_TTL_SECONDS = 15 * 60;
const ADMIN_SESSION_TTL_SECONDS = 60 * 60;

const EXPIRED_COOKIE = "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
const ALREADY_IMPERSONATING = "Admin privileges disabled during impersonation";

/** Rewrite every Set-Cookie better-auth emitted so the session cookie is pinned to the impersonation TTL. */
function pinSessionTtl(headers: Headers): void {
  const setCookies = headers.getSetCookie();
  if (setCookies.length === 0) return;
  headers.delete("set-cookie");
  for (const cookie of setCookies) {
    const rewritten = cookie.startsWith(`${getSessionCookieName()}=`)
      ? cookie.replace(/;\s*Max-Age=\d+/i, `; Max-Age=${IMPERSONATION_TTL_SECONDS}`)
      : cookie;
    headers.append("set-cookie", rewritten);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withAdmin(request, async ({ admin, supabase, audit }) => {
    const { id: targetUserId } = await params;
    const { data: targetUser, error: userError } = await supabase
      .from("users")
      .select("id, name, email")
      .eq("id", targetUserId)
      .single();

    if (userError || !targetUser) {
      return NextResponse.json(
        { success: false, error: "User not found" },
        { status: 404 }
      );
    }

    const originalAdminCookie = request.headers.get("cookie");

    return audit({
      action: "impersonate_user",
      targetType: "user",
      targetId: targetUserId,
      metadata: { targetEmail: targetUser.email },
    }, async () => {
      let impersonation: { headers: Headers | null; response: { session: { token: string } } };
      try {
        impersonation = (await auth.api.impersonateUser({
          body: { userId: targetUserId },
          headers: request.headers,
          returnHeaders: true,
        })) as unknown as { headers: Headers | null; response: { session: { token: string } } };
      } catch (failure) {
        if (failure instanceof APIError) {
          return NextResponse.json(
            { success: false, error: failure.body?.message ?? "Impersonation unavailable" },
            { status: failure.statusCode }
          );
        }
        return serverErrorResponse("Impersonation unavailable");
      }

      if (!impersonation.headers) {
        return serverErrorResponse("Impersonation unavailable");
      }
      pinSessionTtl(impersonation.headers);
      const isProd = process.env.NODE_ENV === "production";
      const response = NextResponse.json(
        successResponse({ message: "Impersonation session created", userId: targetUserId }),
        { status: 200, headers: impersonation.headers }
      );

      if (originalAdminCookie) {
        response.cookies.set(getAdminBackupCookieName(), originalAdminCookie, {
          httpOnly: true,
          secure: isProd,
          sameSite: "lax",
          path: "/",
          maxAge: ADMIN_SESSION_TTL_SECONDS,
        });
      }

      return response;
    });
  });
}

export async function DELETE(request: NextRequest) {
  const sessionCookieName = getSessionCookieName();
  const backupCookieName = getAdminBackupCookieName();
  const backupToken = request.cookies.get(backupCookieName)?.value;

  if (!backupToken) {
    return unauthorizedResponse("No admin backup session found");
  }

  const restored = await auth.api.getSession({ headers: new Headers({ cookie: backupToken }) });
  if (!restored?.user || (restored.session as { impersonatedBy?: string | null }).impersonatedBy) {
    return unauthorizedResponse("Invalid admin backup session");
  }

  const userId = restored.user.id;
  let sessionValid: boolean;
  try {
    sessionValid = await isSessionValid(userId, restored.session.createdAt);
  } catch {
    return NextResponse.json(
      { success: false, error: "Service temporarily unavailable. Please try again shortly." },
      { status: 503 }
    );
  }
  if (!sessionValid) {
    const revokedRes = unauthorizedResponse("Admin backup session has been revoked");
    revokedRes.cookies.delete(backupCookieName);
    return revokedRes;
  }

  const { data: adminUser, error } = await getSupabaseAdmin()
    .from("users")
    .select("id, is_admin, is_banned")
    .eq("id", userId)
    .single();

  if (error || !adminUser || adminUser.is_admin !== true || adminUser.is_banned === true) {
    return forbiddenResponse("Admin privileges required");
  }

  let stopResult: { headers: Headers | null };
  try {
    stopResult = (await auth.api.stopImpersonating({ headers: request.headers, returnHeaders: true })) as unknown as { headers: Headers | null };
  } catch (failure) {
    const message = failure instanceof APIError ? failure.body?.message : null;
    if (message === ALREADY_IMPERSONATING) {
      return forbiddenResponse(ALREADY_IMPERSONATING);
    }
    return unauthorizedResponse("Impersonation session is no longer active");
  }

  const response = NextResponse.json(
    successResponse({ message: "Admin session restored", adminId: adminUser.id }),
    { status: 200, headers: stopResult.headers ?? undefined }
  );

  // The backup cookie is the admin's own session cookie, verbatim; the row is
  // still live, so this restores the exact session held before impersonating.
  response.headers.append(
    "set-cookie",
    `${sessionCookieName}=${encodeURIComponent(backupToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ADMIN_SESSION_TTL_SECONDS}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`
  );
  response.headers.append(
    "set-cookie",
    `${backupCookieName}=; Path=/; HttpOnly; SameSite=Lax; ${EXPIRED_COOKIE}`
  );

  return response;
}

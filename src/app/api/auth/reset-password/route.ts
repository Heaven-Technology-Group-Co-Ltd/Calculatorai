import { enforceRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rate-limit-policies";
import { PASSWORD_POLICY, isWithinPasswordByteLimit } from "@/lib/validation/vocabulary";
/**
 * POST /api/auth/reset-password
 *
 * Resets a user's password using a valid reset token.
 *
 * Security:
 *  - Rate limited
 *  - Token consumed transactionally with credential updates and session revocation
 *  - Zod input validation
 *  - bcrypt password hashing
 */

import { NextRequest } from "next/server";
import { getClientIpFromHeaders } from "@/lib/client-ip";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { badRequestResponse, successResponse, serverErrorResponse } from "@/lib/api-response";
import { AUTH } from "@/lib/api-constants";

const ResetSchema = z.object({
  token: z.string().min(1, "Token is required"),
  email: z.string().email("Invalid email"),
  password: z
    .string()
    .min(PASSWORD_POLICY.minChars, `Password must be at least ${PASSWORD_POLICY.minChars} characters`)
    .refine(isWithinPasswordByteLimit, `Password must not exceed ${PASSWORD_POLICY.maxBytes} UTF-8 bytes`),
});

export async function POST(request: NextRequest) {
  try {
    // ── Rate limiting ──────────────────────────────────────────────────
    const ip = getClientIpFromHeaders(request.headers);
    const quota = await enforceRateLimit(RATE_LIMIT_POLICIES.RESET_PASSWORD_IP, ip);
    if (!quota.ok) return quota.response;

    // ── Parse body ─────────────────────────────────────────────────────
    const body = await request.json();
    const parsed = ResetSchema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => i.message).join("; ");
      return badRequestResponse(`Validation failed: ${issues}`);
    }

    const { token, email, password } = parsed.data;
    const normalizedEmail = email.toLowerCase();
    const supabase = getSupabaseAdmin();

    // Avoid hashing for invalid links. The RPC below rechecks and consumes
    // the token under a lock; this read does not authorize any mutation.
    const { data: verification, error: lookupError } = await supabase
      .from("verification_tokens")
      .select("expires")
      .eq("identifier", normalizedEmail)
      .eq("token", token)
      .eq("type", "password_reset")
      .maybeSingle();

    if (lookupError) {
      console.error("[ResetPassword] Token lookup failed:", lookupError.code);
      return serverErrorResponse("Failed to reset password");
    }
    if (!verification || new Date(verification.expires).getTime() <= Date.now()) {
      return badRequestResponse("Invalid or expired reset link");
    }

    const passwordHash = await bcrypt.hash(password, AUTH.BCRYPT_SALT_ROUNDS);
    const { data: reset, error: resetError } = await supabase.rpc("reset_password_and_revoke_sessions", {
      p_email: normalizedEmail,
      p_token: token,
      p_password_hash: passwordHash,
    });
    if (resetError || reset === null) {
      console.error("[ResetPassword] Transaction failed:", resetError?.code);
      return serverErrorResponse("Failed to reset password");
    }
    if (!reset) return badRequestResponse("Invalid or expired reset link");

    return successResponse({ message: "Password reset successfully" });
  } catch {
    console.error("[ResetPassword] Unexpected error");
    return serverErrorResponse("Internal server error");
  }
}

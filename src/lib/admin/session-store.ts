/**
 * Retains revocation cutoffs alongside live Better Auth session deletion.
 * Privileged requests compare the cutoff to the actual session creation time.
 */
import { getSupabaseAdmin } from "../supabase-client";
import { auth } from "../auth";
import type { TablesInsert } from "../database.types";

/**
 * Invalidate all sessions for a user.
 * Deletes the live better-auth session rows so the very next request fails,
 * then records the revocation instant for any legacy token checkers.
 */
export async function revokeAllUserSessions(userId: string, headers?: Headers): Promise<void> {
  await auth.api.revokeUserSessions({ body: { userId }, ...(headers ? { headers } : {}) });

  const payload: TablesInsert<"user_session_revocations"> = {
    user_id: userId,
    revoked_at: new Date().toISOString(),
  };

  const { error } = await getSupabaseAdmin()
    .from("user_session_revocations")
    .upsert(payload);

  if (error) {
    console.error("[SessionRevocation] Failed to record revocation:", error);
    throw new Error("Failed to revoke sessions");
  }
}

/**
 * Check the creation time of a live session against the revocation cutoff.
 */
export async function isSessionValid(
  userId: string,
  createdAt: unknown
): Promise<boolean> {
  const issuedAtMs = createdAt instanceof Date
    ? createdAt.getTime()
    : typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(issuedAtMs)) return false;

  const { data, error } = await getSupabaseAdmin()
    .from("user_session_revocations")
    .select("revoked_at")
    .eq("user_id", userId)
    .single();

  // PostgREST PGRST116: .single() with zero rows is the expected "no
  // revocation record" case, not a database failure.
  if (error && error.code !== "PGRST116") {
    throw error;
  }

  if (!data) return true; // No revocation record = valid

  const revokedAtMs = new Date(data.revoked_at).getTime();
  return issuedAtMs >= revokedAtMs;
}

/**
 * Clear the revocation record (restore access without requiring re-login).
 */
export async function restoreUserSessions(userId: string): Promise<void> {
  await getSupabaseAdmin()
    .from("user_session_revocations")
    .delete()
    .eq("user_id", userId);
}

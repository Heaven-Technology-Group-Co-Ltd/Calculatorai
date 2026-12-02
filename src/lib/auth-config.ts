import { getSupabaseAdmin } from "./supabase-client";

/** better-auth model field → Postgres column, shared by the auth config and tests. */
export const sessionFields = {
  userId: "user_id",
  expiresAt: "expires_at",
  ipAddress: "ip_address",
  userAgent: "user_agent",
  impersonatedBy: "impersonated_by",
};

type SessionInput = {
  user: { id: string } & Record<string, unknown>;
  session: Record<string, unknown>;
};

/**
 * Client-visible session payload. `isAdmin` derives from `users.is_admin`, the
 * app-facing source of truth the sync trigger mirrors into the plugin's role
 * column; `plan` is read from the same row.
 */
export async function customSessionPayload({ user, session }: SessionInput) {
  const { data: account } = await getSupabaseAdmin()
    .from("users")
    .select("is_admin, plan")
    .eq("id", user.id)
    .single();
  return {
    user: {
      ...user,
      isAdmin: account?.is_admin === true,
      plan: account?.plan ?? undefined,
      impersonatedBy: (session as { impersonatedBy?: string | null }).impersonatedBy ?? undefined,
    },
    session,
  };
}

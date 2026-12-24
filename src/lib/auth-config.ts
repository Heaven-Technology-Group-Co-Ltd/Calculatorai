import { effectivePlan, readBilling, recurringEnabled } from "./recurring-billing";
import { getSupabaseAdmin } from "./supabase-client";
import { isAdminIdentityRead } from "./admin/session-scope";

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
  const impersonatedBy = (session as { impersonatedBy?: string | null }).impersonatedBy ?? undefined;
  if (isAdminIdentityRead()) {
    return {
      user: { ...user, isAdmin: false, plan: undefined, billingManaged: false, impersonatedBy },
      session,
    };
  }
  const { data: account } = await getSupabaseAdmin()
    .from("users")
    .select("is_admin, plan")
    .eq("id", user.id)
    .single();
  const managedEnabled = recurringEnabled();
  const billing = managedEnabled ? await readBilling(user.id).catch(() => {
    console.error("[Auth] Billing lookup failed");
    return undefined;
  }) : undefined;
  return {
    user: {
      ...user,
      isAdmin: account?.is_admin === true,
      plan: managedEnabled ? effectivePlan(account?.plan, billing?.active_plan) : account?.plan ?? undefined,
      billingManaged: Boolean(billing),
      impersonatedBy,
    },
    session,
  };
}

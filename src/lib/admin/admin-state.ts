import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { isSessionValid } from "./session-store";

const adminState = z.strictObject({
  id: z.uuid(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  is_admin: z.boolean(),
  is_banned: z.boolean(),
  revoked_at: z.iso.datetime({ offset: true }).nullable(),
});

async function readSnapshot(userId: string, createdAt: Date) {
  const { data: snapshot, error } = await getSupabaseAdmin().rpc("p53_admin_state", { p_user_id: userId });
  if (error) throw new Error("Admin state unavailable");
  if (snapshot === null) return { sessionValid: true, user: null };

  const user = adminState.parse(snapshot);
  if (user.id !== userId) throw new Error("Unexpected admin identity");
  const cutoff = user.revoked_at === null ? -Infinity : Date.parse(user.revoked_at);
  return { sessionValid: createdAt.getTime() >= cutoff, user };
}

export async function readAdminState(userId: string, createdAt: Date, useSnapshot: boolean) {
  if (useSnapshot) {
    return readSnapshot(userId, createdAt);
  }
  const [sessionValid, account] = await Promise.all([
    isSessionValid(userId, createdAt),
    getSupabaseAdmin().from("users").select("id, name, email, is_admin, is_banned").eq("id", userId).single(),
  ]);
  if (account.error && account.error.code !== "PGRST116") throw new Error("Admin account unavailable");
  return { sessionValid, user: account.data };
}

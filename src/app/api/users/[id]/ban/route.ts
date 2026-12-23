import { assertAdminMutationAllowed } from "@/lib/admin/user-guard";
import { NextRequest, NextResponse } from "next/server";
import { withAdmin } from "@/lib/admin/with-admin";
import { BanUserSchema } from "@/lib/admin/schemas";
import { successResponse } from "@/lib/api-response";

/**
 * POST /api/users/[id]/ban
 * Ban a user account, revoke sessions, and record the audit entry atomically.
 * Admin only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withAdmin(request, async ({ admin, supabase }) => {
    const { id } = await params;
    const body = await request.json();
    const parsed = BanUserSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ success: false, error: `Validation failed: ${parsed.error.issues.map((i) => i.message).join("; ")}` }, { status: 422 });

    await assertAdminMutationAllowed(admin.id, id, { is_banned: true });

    const { data, error } = await supabase.rpc("admin_ban_user", {
      p_admin_id: admin.id,
      p_target: id,
      p_reason: parsed.data.reason ?? null,
    });
    if (error) throw new Error(error.message);

    return successResponse(data);
  });
}

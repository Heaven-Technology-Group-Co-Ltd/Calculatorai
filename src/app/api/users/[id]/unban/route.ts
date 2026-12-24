import { withAdmin } from "@/lib/admin/with-admin";
import { NextRequest } from "next/server";
import { successResponse } from "@/lib/api-response";

/**
 * POST /api/users/[id]/unban
 * Unban a user account and clear the revocation atomically.
 * Admin only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withAdmin(request, async ({ admin, supabase }) => {
    const { id } = await params;
    const { data, error } = await supabase.rpc("admin_unban_user", {
      p_admin_id: admin.id,
      p_target: id,
    });
    if (error) throw new Error(error.message);

    return successResponse(data);
  });
}

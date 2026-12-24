import { withAdmin } from "@/lib/admin/with-admin";
import { NextRequest, NextResponse } from "next/server";
import { ChangePlanSchema } from "@/lib/admin/schemas";
import { getAdminPlanPriceCents } from "@/lib/plans";
import { successResponse } from "@/lib/api-response";

/**
 * POST /api/users/[id]/plan
 * Change a user's subscription plan and active subscription atomically.
 * Admin only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withAdmin(request, async ({ admin, supabase }) => {
    const { id } = await params;
    const body = await request.json();
    const parsed = ChangePlanSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ success: false, error: `Validation failed: ${parsed.error.issues.map((i) => i.message).join("; ")}` }, { status: 422 });

    const newPlan = parsed.data.plan;
    const { data, error } = await supabase.rpc("admin_change_plan", {
      p_admin_id: admin.id,
      p_target: id,
      p_plan: newPlan,
      p_amount_monthly: getAdminPlanPriceCents(newPlan),
    });
    if (error) throw new Error(error.message);

    return successResponse(data);
  });
}

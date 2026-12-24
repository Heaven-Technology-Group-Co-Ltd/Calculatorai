import { financeList } from "../finance-list";
import { withAdmin } from "@/lib/admin/with-admin";
/**
 * GET /api/finance/subscriptions
 *
 * Returns the latest 100 by default. Use page and per_page for exact pagination.
 * Requires admin authentication.
 */
/**
 * POST /api/finance/subscriptions
 *
 * Creates a new subscription.
 * Requires admin authentication.
 */
import { NextRequest, NextResponse } from "next/server";
import { successResponse } from "@/lib/api-response";
import { CreateSubscriptionSchema } from "@/lib/admin/schemas";

export async function GET(request: NextRequest) {
  return withAdmin(request, ({ supabase }) => financeList(supabase, "subscriptions", request.nextUrl.searchParams));
}

export async function POST(request: NextRequest) {
  return withAdmin(request, async ({ supabase, audit }) => {

    const body = await request.json();
    const parsed = CreateSubscriptionSchema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => i.message).join("; ");
      return NextResponse.json(
        { success: false, error: `Validation failed: ${issues}` },
        { status: 422 }
      );
    }

    const data = await audit({
      action: "create_subscription",
      targetType: "subscription",
      metadata: { plan: parsed.data.plan },
    }, async () => {
    const { data, error } = await supabase
      .from("subscriptions")
      .insert({
        user_id: parsed.data.user_id,
        plan: parsed.data.plan,
        amount_monthly: parsed.data.amount_monthly,
        status: "active",
      })
      .select()
      .single();

    if (error) throw new Error(error.message);



      return data;
    });
    return successResponse(data);
  });
}

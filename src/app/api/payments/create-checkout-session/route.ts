import { enforceRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rate-limit-policies";
import { readMaintenanceState } from "@/lib/admin/state";
import { NextResponse as MaintenanceResponse } from "next/server";
/**
 * POST /api/payments/create-checkout-session
 *
 * Creates a Stripe Checkout Session or opens the account billing portal.
 *
 * SECURITY:
 *  - Input validated via Zod (strict mode — strips unknown keys)
 *  - Amount calculated server-side ONLY (never trusts client prices)
 *  - No raw card data handled (Stripe Elements handles it)
 *  - Rate limited per IP
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { getClientIpFromHeaders } from "@/lib/client-ip";
import { getSessionFromRequest } from "@/lib/auth-session";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { z } from "zod";
import { createManagedCheckout, createManagedPortal, effectivePlan, readBilling, recurringEnabled } from "@/lib/recurring-billing";
import { getStripe } from "@/lib/stripe";
import { newCheckoutEnabled } from "@/lib/payment-checkout-availability";

import { CHECKOUT_PLAN_IDS, canPurchasePlan, getCheckoutPlan,  } from "@/lib/plans";
import { successResponse, badRequestResponse, badGatewayResponse, serverErrorResponse, unauthorizedResponse, forbiddenResponse, notFoundResponse,  } from "@/lib/api-response";
import { NextResponse } from "next/server";

const CheckoutSchema = z.object({
  planId: z.enum(CHECKOUT_PLAN_IDS, {
    message: "Unknown plan",
  }),
  successUrl: z.string().url("Invalid success URL"),
  cancelUrl: z.string().url("Invalid cancel URL"),
});

// The expected redirect origin is configuration, never a request header: a
// Host header is attacker-controlled, so matching against it accepts
// successUrl=https://attacker.example. No configured origin => reject.
function appOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) return null;
  try {
    return new URL(configured).origin;
  } catch {
    return null;
  }
}

function onConfiguredOrigin(candidate: string, origin: string): boolean {
  try {
    return new URL(candidate).origin === origin;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  try {
    // ── Rate limiting ──────────────────────────────────────────────────
    const ip = getClientIpFromHeaders(request.headers);
    const quota = await enforceRateLimit(RATE_LIMIT_POLICIES.CHECKOUT_USER, ip, { throttleStatus: 400 });
    if (!quota.ok) return quota.response;

    // ── Parse & validate body ──────────────────────────────────────────
    const body = await request.json();
    if (body?.action === "manage-billing") {
      if (!recurringEnabled()) return notFoundResponse("Billing portal not enabled");
      const origin = appOrigin();
      if (!origin || request.headers.get("origin") !== origin) return forbiddenResponse("Invalid request origin");
      const session = await getSessionFromRequest(request);
      if (!session?.user.id) return unauthorizedResponse();
      if (session.user.isBanned || session.user.impersonatedBy) return forbiddenResponse();
      const portal = await createManagedPortal(session.user.id, origin);
      if (!portal) return notFoundResponse("No billing account");
      return successResponse({ url: portal.url });
    }
    if (!newCheckoutEnabled()) {
      return NextResponse.json(
        { success: false, error: "Paid plans are not available yet." },
        { status: 503 },
      );
    }
    if ((await readMaintenanceState()).maintenanceMode) {
      return MaintenanceResponse.json({ success: false, error: "System is currently under maintenance" }, { status: 503 });
    }
    const parsed = CheckoutSchema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => i.message).join("; ");
      return badRequestResponse(`Validation failed: ${issues}`);
    }

    const { planId, successUrl, cancelUrl } = parsed.data;

    // ── Same-origin redirect guard ──────────────────────────────────────
    const origin = appOrigin();
    if (
      !origin ||
      !onConfiguredOrigin(successUrl, origin) ||
      !onConfiguredOrigin(cancelUrl, origin)
    ) {
      return badRequestResponse("Redirect URLs must stay on this site");
    }

    // ── Get user session (optional — for guest checkout) ────────────────
    const session = await getSessionFromRequest(request);
    const userId = (session?.user as { id?: string } | undefined)?.id;

    const managed = recurringEnabled();
    if (managed && !userId) return unauthorizedResponse("Sign in to purchase a plan.");
    if (managed && (session?.user.isBanned || session?.user.impersonatedBy)) return forbiddenResponse();

    // ── Guard against buying the plan they already own or a lower tier ──
    if (userId) {
      const { data: userRow, error: userError } = await getSupabaseAdmin()
        .from("users")
        .select("plan")
        .eq("id", userId)
        .maybeSingle();
      if (userError) {
        console.error("[Payments] Plan lookup failed:", userError.message);
        return serverErrorResponse("Internal server error");
      }
      const paid = managed ? await readBilling(userId) : undefined;
      if (!canPurchasePlan(effectivePlan(userRow?.plan, paid?.active_plan), planId)) {
        return NextResponse.json(
          { success: false, error: "You already have this plan or a higher-tier plan." },
          { status: 409 },
        );
      }
    }

    const plan = getCheckoutPlan(planId);

    if (managed && userId) {
      const result = await createManagedCheckout(userId, planId, origin);
      if ("conflict" in result) return NextResponse.json({ success: false, error: result.conflict }, { status: 409 });
      return successResponse({ sessionId: result.session.id, url: result.session.url });
    }

    // ── Create Stripe Checkout Session ─────────────────────────────────
    const checkoutSession = await getStripe().checkout.sessions.create({
      mode: "payment",
      ...(userId ? { client_reference_id: userId } : {}),
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: { name: plan.product },
            unit_amount: plan.amountCents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        plan: plan.id,
        product_name: plan.product,
        user_id: userId ?? "guest",
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
    });

    if (!checkoutSession.url) {
      return badGatewayResponse("Failed to create checkout session");
    }

    return successResponse({
      sessionId: checkoutSession.id,
      url: checkoutSession.url,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("Stripe")) {
      console.error("[Payments] Stripe error:", message);
      return badGatewayResponse("Payment service temporarily unavailable");
    }
    console.error("[Payments] Unexpected error:", message);
    return serverErrorResponse("Internal server error");
  }
}

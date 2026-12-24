/**
 * POST /api/payments/webhook
 *
 * Handles Stripe webhook events for payment processing and entitlement fulfillment.
 *
 * SECURITY:
 *  1. Signature verification — ALWAYS verify via Stripe SDK (HMAC).
 *  2. Raw body preservation — use request.text() NOT request.json() before verification.
 *  3. Only acknowledge completed events. Abandoned leases expire in PostgreSQL.
 *  4. Server validation — re-fetch payment status from Stripe API, and require a
 *     settled one-time session (payment_status paid, USD, exact plan amount).
 */

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getStripe, type StripeWebhookEvent } from "@/lib/stripe";
import { getSupabaseAdmin } from "@/lib/supabase-client";
import { MANAGED_BILLING, recordPaidInvoice, verifiedRefundInvoices, recurringEnabled } from "@/lib/recurring-billing";
import { resolveCheckoutPlan, checkoutPaymentIsSettled } from "@/lib/plans";

// ---------------------------------------------------------------------------
// Idempotency helpers (claim-first with failure rollback)
// ---------------------------------------------------------------------------

async function transition(event: StripeWebhookEvent, owner: string, action: "claim" | "complete" | "release") {
  const { data: state, error } = await getSupabaseAdmin().rpc("stripe_event_transition_v2", {
    p_event_id: event.id, p_event_type: event.type, p_owner: owner, p_action: action,
  });
  if (error) throw new Error("Stripe event transition failed");
  return state;
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

async function handleCheckoutSessionCompleted(
  event: StripeWebhookEvent
) {
  if (event.type === "checkout.session.async_payment_failed") {
    console.warn(`[Webhook] Async checkout payment failed for event ${event.id}; no entitlement granted.`);
    return "skipped";
  }
  const session = event.data.object as {
    id: string;
    mode?: string;
    payment_intent: string | null;
    amount_total: number | null;
    currency: string | null;
    payment_status?: string | null;
    customer_email: string | null;
    customer_details?: { email?: string | null } | null;
    client_reference_id?: string | null;
    metadata?: Record<string, string> | null;
  };

  if (session.mode === "subscription") return "skipped"; // Recurring access is granted only by a paid invoice.

  const supabase = getSupabaseAdmin();

  let rawUserId = session.metadata?.user_id || session.client_reference_id || null;
  if (!rawUserId || rawUserId === "guest") {
    const rawEmail = session.customer_details?.email ?? session.customer_email ?? null;
    const normalizedEmail = rawEmail?.trim().toLowerCase() ?? null;
    if (normalizedEmail) {
      const { data: matchedUser, error: userLookupErr } = await supabase
        .from("users")
        .select("id")
        .eq("email", normalizedEmail)
        .maybeSingle();

      if (userLookupErr) {
        throw new Error(`Fallback user email lookup failed: ${userLookupErr.message}`);
      }
      if (matchedUser?.id) {
        rawUserId = matchedUser.id;
      }
    }

    if (!rawUserId || rawUserId === "guest") {
      console.error("[Webhook] unlinked_checkout_payment", {
        eventId: event.id,
        sessionId: session.id,
        email: normalizedEmail,
      });
      return "unlinked";
    }
  }

  const plan = resolveCheckoutPlan(session.metadata, session.amount_total);
  if (!plan) {
    throw new Error(`Checkout session ${session.id} has unrecognized plan`);
  }

  // Fail closed: an unpaid, non-USD or discounted session never grants the
  // catalog plan. Async methods arrive as checkout.session.completed with
  // payment_status "unpaid" and are fulfilled by async_payment_succeeded.
  if (!checkoutPaymentIsSettled(plan, session)) {
    console.warn(
      `[Webhook] Checkout session ${session.id} is not settled for ${plan.id} ` +
        `(payment_status=${session.payment_status ?? "missing"}, currency=${session.currency ?? "missing"}, amount_total=${session.amount_total ?? "missing"}). Skipping.`
    );
    return "skipped";
  }

  // Server-side validation: re-fetch PaymentIntent from Stripe when present
  if (session.payment_intent) {
    const paymentIntent = await getStripe().paymentIntents.retrieve(
      session.payment_intent
    );
    if (paymentIntent.status !== "succeeded") {
      console.warn(
        `[Webhook] PaymentIntent ${session.payment_intent} status is ${paymentIntent.status}, not succeeded. Skipping.`
      );
      return "skipped";
    }
  }

  return {
    account: rawUserId, session: session.id, intent: session.payment_intent,
    amount: session.amount_total ?? plan.amountCents, currency: session.currency ?? "usd",
    email: session.customer_email ?? session.customer_details?.email ?? null,
    product: plan.product, metadata: { ...session.metadata, plan: plan.id },
    plan: plan.dbPlan, monthly: plan.amountMonthlyCents,
  };
}

async function mutation(event: StripeWebhookEvent) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
      return handleCheckoutSessionCompleted(event);
    case "payment_intent.succeeded":
    case "payment_intent.payment_failed": return { intent: event.data.object.id };
    case "customer.subscription.deleted": {
      const { metadata } = event.data.object;
      const account = metadata?.user_id;
      if (!account || account === "guest" || metadata.billing === MANAGED_BILLING) return "skipped";
      return { account };
    }
    case "charge.refunded": {
      const charge = event.data.object;
      const intent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
      if (!intent) return "skipped";
      const full = charge.refunded || (charge.amount > 0 && charge.amount_refunded >= charge.amount);
      const invoices = full && recurringEnabled() ? await verifiedRefundInvoices(intent) : [];
      return { intent, full, invoices };
    }
    default: return "skipped";
  }
}

export async function POST(request: NextRequest) {
  // ── 1. Read raw body (CRITICAL: must NOT parse as JSON first) ───────
  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    console.error("[Webhook] Missing stripe-signature header");
    return NextResponse.json(
      { success: false, error: "Missing signature" },
      { status: 400 }
    );
  }

  // ── 2. Verify webhook signature ─────────────────────────────────────
  let event: StripeWebhookEvent;

  try {
    // Workers has no node:crypto sync HMAC; Stripe falls back to SubtleCrypto,
    // which requires the async verifier.
    event = (await getStripe().webhooks.constructEventAsync(
      rawBody,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    )) as StripeWebhookEvent;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[Webhook] Signature verification failed:", message);
    return NextResponse.json(
      { success: false, error: "Invalid signature" },
      { status: 400 }
    );
  }

  // Async methods settle with checkout.session.async_payment_succeeded. The
  // ledger and stripe_apply_event share the canonical fulfillment event type.
  if (event.type === "checkout.session.async_payment_succeeded") {
    event = { ...event, type: "checkout.session.completed" } as StripeWebhookEvent;
  }

  // The recurring invoice ledger is intrinsically idempotent; don't claim
  // these events first or a crash could strand a paid entitlement permanently.
  try {
    if (event.type === "invoice.paid") {
      const invoice = event.data.object;
      if (recurringEnabled() || invoice.parent?.subscription_details?.metadata?.billing === MANAGED_BILLING) {
        await recordPaidInvoice(invoice.id);
      }
      return NextResponse.json({ success: true, received: true });
    }
  } catch (err) {
    console.error("[Webhook] Recurring billing update failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ success: false, error: "Billing update failed" }, { status: 500 });
  }

  // ── 3. Claim-first idempotency ──────────────────────────────────────
  const owner = crypto.randomUUID();
  let claimStatus: unknown;
  try {
    claimStatus = await transition(event, owner, "claim");
  } catch {
    return NextResponse.json(
      { success: false, error: "Webhook idempotency check failed" },
      { status: 500 }
    );
  }

  if (claimStatus === "duplicate") {
    console.info(`[Webhook] Duplicate event ${event.id}, skipping`);
    return NextResponse.json({ success: true, received: true, duplicate: true });
  }

  // ── 4. Route to handler (release claim on failure so Stripe retries) ─
  if (claimStatus !== "claimed") {
    return NextResponse.json({ success: false, error: "Event pending" }, { status: 503 });
  }

  let unlinked = false;
  try {
    const change = await mutation(event);
    if (typeof change === "object") {
      const { data: outcome, error } = await getSupabaseAdmin().rpc("stripe_apply_event", {
        p_event_id: event.id, p_owner: owner, p_kind: event.type,
        p_change: { ...change, occurred: new Date(event.created * 1000).toISOString() },
      });
      if (error) throw new Error("Stripe transaction failed");
      if (outcome !== "completed") return NextResponse.json({ success: false }, { status: 503 });
      return NextResponse.json({ success: true, received: true });
    }
    unlinked = change === "unlinked";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Webhook] Handler error for ${event.type}:`, message);
    try {
      await transition(event, owner, "release");
    } catch {
      console.error("[Webhook] Release failed, awaiting lease expiry");
    }
    return NextResponse.json(
      { success: false, error: "Webhook handler failed" },
      { status: 500 }
    );
  }

  // ── 5. Return 200 quickly ───────────────────────────────────────────
  try {
    if (await transition(event, owner, "complete") !== "completed") {
      return NextResponse.json({ success: false, error: "Event ownership lost" }, { status: 503 });
    }
  } catch {
    return NextResponse.json({ success: false, error: "Event completion uncertain" }, { status: 503 });
  }

  if (unlinked) {
    return NextResponse.json({ success: true, received: true, unlinked: true });
  }
  return NextResponse.json({ success: true, received: true });
}

import type Stripe from "stripe";
import { getCheckoutPlan, canPurchasePlan, type CheckoutPlanId } from "./plans";
import { getStripe } from "./stripe";
import { getSupabaseAdmin } from "./supabase-client";

export const MANAGED_BILLING = "calculatorai-v1";

export function recurringEnabled(): boolean {
  return process.env.STRIPE_RECURRING_ENABLED === "true";
}

function priceId(plan: "monthly" | "yearly") {
  return (plan === "monthly" ? process.env.STRIPE_MONTHLY_PRICE_ID : process.env.STRIPE_YEARLY_PRICE_ID)?.trim();
}

function refId(ref: string | { id: string } | null | undefined): string | undefined {
  return typeof ref === "string" ? ref : ref?.id;
}

export async function readBilling(userId: string) {
  const { data, error } = await getSupabaseAdmin().rpc("read_stripe_billing", { p_user_id: userId });
  if (error) throw error;
  return data?.[0];
}

export function effectivePlan(base: string | null | undefined, paid: string | null | undefined) {
  return (paid === "monthly" || paid === "yearly") && canPurchasePlan(base, paid) ? paid : base ?? "free";
}

async function getCustomer(userId: string): Promise<string> {
  const existing = await readBilling(userId);
  if (existing) return existing.customer_id;
  const stripe = getStripe();
  const customer = await stripe.customers.create({ metadata: { user_id: userId, billing: MANAGED_BILLING } }, {
    idempotencyKey: `calculatorai-customer-v1:${userId}`,
  });
  const { error } = await getSupabaseAdmin().from("stripe_billing_customers")
    .upsert({ user_id: userId, customer_id: customer.id }, { onConflict: "user_id", ignoreDuplicates: true });
  if (error) throw error;
  const saved = await readBilling(userId);
  if (!saved) throw new Error("Billing customer was not saved");
  return saved.customer_id;
}

async function portalConfig(stripe: Stripe) {
  const id = process.env.STRIPE_PORTAL_CONFIGURATION_ID?.trim();
  if (!id) throw new Error("Billing portal not configured");
  const config = await stripe.billingPortal.configurations.retrieve(id);
  const { subscription_cancel: cancel, subscription_update: update } = config.features;
  if (!config.active || !cancel.enabled || cancel.mode !== "at_period_end" || update.enabled) {
    throw new Error("Billing portal must allow cancellation at period end and disable plan changes");
  }
  return config.id;
}

export async function createManagedPortal(userId: string, origin: string) {
  const billing = await readBilling(userId);
  if (!billing) return null;
  const stripe = getStripe();
  return stripe.billingPortal.sessions.create({
    customer: billing.customer_id,
    configuration: await portalConfig(stripe),
    return_url: `${origin}/purchase`,
  });
}

export async function createManagedCheckout(userId: string, planId: CheckoutPlanId, origin: string) {
  const stripe = getStripe();
  const plan = getCheckoutPlan(planId);
  let price: string | undefined;
  if (planId !== "lifetime") {
    price = priceId(planId);
    if (!price) throw new Error("Recurring price not configured");
    const configured = await stripe.prices.retrieve(price);
    if (!configured.active || configured.currency !== "usd" || configured.unit_amount !== plan.amountCents ||
        configured.recurring?.interval !== plan.interval || configured.recurring.interval_count !== 1 ||
        configured.recurring.usage_type !== "licensed") {
      throw new Error("Recurring price does not match configured plan");
    }
    await portalConfig(stripe);
  }

  const customer = await getCustomer(userId);
  const { data, error } = await getSupabaseAdmin().rpc("reserve_stripe_checkout", { p_user_id: userId, p_plan: planId });
  if (error) throw error;
  const slot = data?.[0];
  if (!slot) throw new Error("Checkout reservation missing");

  for await (const sub of stripe.subscriptions.list({ customer, status: "all", limit: 50 })) {
    if (sub.status !== "canceled" && sub.status !== "incomplete_expired") {
      return { conflict: "You already have a subscription. Manage it from the billing portal." } as const;
    }
  }
  if (slot.checkout_plan !== planId) {
    return { conflict: "Another checkout is still open. Return to it or try again when it expires." } as const;
  }

  const metadata = { plan: plan.id, product_name: plan.product, user_id: userId, ...(price ? { billing: MANAGED_BILLING } : {}) };
  const session = await stripe.checkout.sessions.create({
    customer,
    mode: price ? "subscription" : "payment",
    client_reference_id: userId,
    payment_method_types: ["card"],
    line_items: price ? [{ price, quantity: 1 }] : [{
      price_data: { currency: "usd", product_data: { name: plan.product }, unit_amount: plan.amountCents },
      quantity: 1,
    }],
    ...(price ? { subscription_data: { metadata } } : {}),
    expires_at: slot.checkout_until,
    metadata,
    success_url: `${origin}/purchase/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/purchase?canceled=true`,
  }, { idempotencyKey: `calculatorai-checkout-v1:${userId}:${slot.checkout_until}` });
  if (session.status !== "open" || !session.url) {
    return { conflict: "This checkout has already ended. Check your plan before trying again." } as const;
  }
  return { session } as const;
}

export async function recordPaidInvoice(id: string) {
  const stripe = getStripe();
  const invoice = await stripe.invoices.retrieve(id);
  const details = invoice.parent?.subscription_details;
  if (details?.metadata?.billing !== MANAGED_BILLING) return;
  if (invoice.status !== "paid" || invoice.currency !== "usd" || invoice.amount_paid <= 0 ||
      (invoice.billing_reason !== "subscription_create" && invoice.billing_reason !== "subscription_cycle")) return;
  const customer = refId(invoice.customer);
  const userId = details.metadata.user_id;
  const plan = details.metadata.plan;
  if (!customer || !userId || (plan !== "monthly" && plan !== "yearly")) throw new Error("Invalid billing metadata");
  const billing = await readBilling(userId);
  if (!billing || billing.customer_id !== customer) throw new Error("Billing customer mismatch");
  const idPrice = priceId(plan);
  if (!idPrice) throw new Error("Recurring price not configured");

  const periods = [];
  for await (const line of stripe.invoices.listLineItems(id, { limit: 50 })) {
    if (line.parent?.subscription_item_details?.proration === false &&
        refId(line.pricing?.price_details?.price) === idPrice && line.quantity === 1 && line.amount > 0) {
      periods.push(line.period);
    }
  }
  const period = periods[0];
  if (periods.length !== 1 || !period || period.end <= period.start) throw new Error("Cannot identify paid period");
  const { error } = await getSupabaseAdmin().rpc("record_stripe_paid_period", {
    p_invoice_id: invoice.id, p_customer_id: customer, p_plan: plan,
    p_starts_at: new Date(period.start * 1000).toISOString(),
    p_paid_until: new Date(period.end * 1000).toISOString(),
    p_amount_cents: invoice.amount_paid,
  });
  if (error) throw error;
}

export async function recordRefundedBillingInvoice(paymentIntentId: string) {
  const stripe = getStripe();
  for await (const payment of stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId }, status: "paid", limit: 50,
  })) {
    const invoiceId = refId(payment.invoice);
    if (!invoiceId) continue;
    const invoice = await stripe.invoices.retrieve(invoiceId);
    if (invoice.parent?.subscription_details?.metadata?.billing !== MANAGED_BILLING ||
        payment.amount_paid !== invoice.amount_paid || invoice.amount_paid <= 0) continue;
    const { error } = await getSupabaseAdmin().rpc("record_stripe_invoice_refund", { p_invoice_id: invoiceId });
    if (error) throw error;
  }
}

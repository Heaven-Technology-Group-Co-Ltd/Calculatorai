import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  read: vi.fn(), reserve: vi.fn(), ledger: vi.fn(), checkout: vi.fn(),
  config: vi.fn(), portal: vi.fn(), price: vi.fn(), subs: vi.fn(), invoice: vi.fn(), lines: vi.fn(),
  invoicePayments: vi.fn(), refund: vi.fn(),
}));

vi.mock("./stripe", () => ({ getStripe: () => ({
  checkout: { sessions: { create: mocks.checkout } },
  prices: { retrieve: mocks.price },
  subscriptions: { list: mocks.subs },
  invoices: { retrieve: mocks.invoice, listLineItems: mocks.lines },
  invoicePayments: { list: mocks.invoicePayments },
  billingPortal: { configurations: { retrieve: mocks.config }, sessions: { create: mocks.portal } },
}) }));
vi.mock("./supabase-client", () => ({ getSupabaseAdmin: () => ({
  rpc: (fn: string, args: unknown) => ({
    read_stripe_billing: mocks.read,
    reserve_stripe_checkout: mocks.reserve,
    record_stripe_paid_period: mocks.ledger,
    record_stripe_invoice_refund: mocks.refund,
  }[fn]!(args)),
}) }));

import { createManagedCheckout, createManagedPortal, effectivePlan, recordPaidInvoice, recordRefundedBillingInvoice } from "./recurring-billing";

const customerId = "cus_test";
const slot = 1820000000;
const origin = "https://app.example";
const baseInvoice = {
  id: "in_demo", status: "paid", currency: "usd", amount_paid: 999, billing_reason: "subscription_cycle",
  customer: customerId, parent: { subscription_details: {
    metadata: { user_id: "user-1", plan: "monthly", billing: "calculatorai-v1" },
  } },
};
const safePortal = {
  id: "bpc_test", active: true,
  features: { subscription_cancel: { enabled: true, mode: "at_period_end" }, subscription_update: { enabled: false } },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_MONTHLY_PRICE_ID", "price_month");
  vi.stubEnv("STRIPE_YEARLY_PRICE_ID", "price_year");
  vi.stubEnv("STRIPE_PORTAL_CONFIGURATION_ID", "bpc_test");
  mocks.read.mockResolvedValue({ data: [{ customer_id: customerId, active_plan: null }], error: null });
  mocks.reserve.mockImplementation(({ p_plan }) => ({ data: [{ checkout_plan: p_plan, checkout_until: slot }] }));
  mocks.ledger.mockResolvedValue({ error: null });
  mocks.config.mockResolvedValue(safePortal);
  mocks.checkout.mockResolvedValue({ url: "https://checkout.stripe.com/example", id: "cs_test_demo", status: "open" });
  mocks.price.mockImplementation(async (id) => ({
    active: true, unit_amount: id === "price_year" ? 7999 : 999, currency: "usd",
    recurring: { interval: id === "price_year" ? "year" : "month", interval_count: 1, usage_type: "licensed" },
  }));
  mocks.subs.mockReturnValue([]);
  mocks.invoice.mockResolvedValue(baseInvoice);
  mocks.lines.mockReturnValue([
    { parent: { subscription_item_details: { proration: false } }, pricing: { price_details: { price: "price_month" } },
      period: { start: 1810000000, end: 1812500000 }, quantity: 1, amount: 999 },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

describe("recurring billing", () => {
  it.each([["monthly", "price_month"], ["yearly", "price_year"]] as const)("creates recurring %s with server price and a stable reservation key", async (plan, price) => {
    await createManagedCheckout("user-1", plan, origin);
    await createManagedCheckout("user-1", plan, origin);
    expect(mocks.checkout).toHaveBeenCalledTimes(2);
    expect(mocks.checkout).toHaveBeenCalledWith(expect.objectContaining({
      mode: "subscription", customer: customerId, line_items: [{ price, quantity: 1 }],
      expires_at: slot, subscription_data: { metadata: expect.objectContaining({ plan, user_id: "user-1" }) },
    }), { idempotencyKey: `calculatorai-checkout-v1:user-1:${slot}` });
  });

  it("keeps lifetime a one-time payment", async () => {
    await createManagedCheckout("user-1", "lifetime", origin);
    expect(mocks.checkout.mock.calls[0][0]).toMatchObject({ mode: "payment" });
    expect(mocks.checkout.mock.calls[0][0]).not.toHaveProperty("subscription_data");
  });

  it("blocks open checkout for another plan and active subscriptions", async () => {
    mocks.reserve.mockResolvedValueOnce({ data: [{ checkout_plan: "yearly", checkout_until: slot }] });
    expect(await createManagedCheckout("user-1", "monthly", origin)).toHaveProperty("conflict");
    mocks.subs.mockReturnValue([{ status: "active", cancel_at_period_end: true }]);
    expect(await createManagedCheckout("user-1", "lifetime", origin)).toHaveProperty("conflict");
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("uses only the caller's Stripe customer, and rejects immediate cancellation configuration", async () => {
    await createManagedPortal("user-1", origin);
    expect(mocks.portal).toHaveBeenCalledWith({
      customer: customerId, configuration: "bpc_test", return_url: `${origin}/purchase`,
    });
    mocks.config.mockResolvedValue({
      ...safePortal, features: { ...safePortal.features, subscription_cancel: { enabled: true, mode: "immediately" } },
    });
    await expect(createManagedPortal("user-1", origin)).rejects.toThrow("period end");
    expect(mocks.portal).toHaveBeenCalledTimes(1);
  });

  it("records entitlement only for the verified paid line and preserves legacy plan precedence", async () => {
    await recordPaidInvoice("in_demo");
    expect(mocks.ledger).toHaveBeenCalledWith({
      p_invoice_id: "in_demo", p_customer_id: customerId, p_plan: "monthly", p_amount_cents: 999,
      p_starts_at: new Date(1810000000 * 1000).toISOString(),
      p_paid_until: new Date(1812500000 * 1000).toISOString(),
    });
    mocks.invoice.mockResolvedValueOnce({ ...baseInvoice, status: "open" });
    await recordPaidInvoice("in_demo");
    expect(mocks.ledger).toHaveBeenCalledTimes(1);
    expect(effectivePlan("lifetime", "monthly")).toBe("lifetime");
    expect(effectivePlan("monthly", null)).toBe("monthly");
    expect(effectivePlan("free", "yearly")).toBe("yearly");
  });

  it("rejects mismatched customer and records refund separately by verified invoice", async () => {
    mocks.read.mockResolvedValue({ data: [{ customer_id: "cus_different" }] });
    await expect(recordPaidInvoice("in_demo")).rejects.toThrow("mismatch");
    expect(mocks.ledger).not.toHaveBeenCalled();
    mocks.invoicePayments.mockReturnValue([{ invoice: "in_demo", amount_paid: 999 }]);
    mocks.refund.mockResolvedValue({ error: null });
    await recordRefundedBillingInvoice("pi_test");
    expect(mocks.refund).toHaveBeenCalledWith({ p_invoice_id: "in_demo" });
  });
});

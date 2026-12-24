import { describe, expect, it } from "vitest";
import {
  CHECKOUT_PLANS,
  canPurchasePlan,
  computeSubscriptionPeriod,
  getAdminPlanPriceCents,
  getCheckoutPlan,
  getCheckoutPlanByAmountCents,
  getCheckoutPlanByProductName,
  isAdminAssignablePlan,
  isCheckoutPlanId,
  isValidDbPlan,
  resolveCheckoutPlan,
  checkoutPaymentIsSettled,
} from "./plans";

describe("plans catalog", () => {
  it("looks up checkout plans with expected cents pricing and dbPlan mapping", () => {
    expect(getCheckoutPlan("monthly")).toMatchObject({
      id: "monthly",
      dbPlan: "monthly",
      amountCents: 999,
      amountMonthlyCents: 999,
      interval: "month",
    });
    expect(getCheckoutPlan("yearly")).toMatchObject({
      id: "yearly",
      dbPlan: "yearly",
      amountCents: 7999,
      amountMonthlyCents: 667,
      interval: "year",
    });
    expect(getCheckoutPlan("lifetime")).toMatchObject({
      id: "lifetime",
      dbPlan: "lifetime",
      amountCents: 19900,
      amountMonthlyCents: 0,
      interval: "lifetime",
    });
  });

  it("resolves checkout plan from metadata.plan, product_name, or amount_total", () => {
    expect(resolveCheckoutPlan({ plan: "yearly" }, 999)).toBe(CHECKOUT_PLANS.yearly);
    expect(resolveCheckoutPlan({ product_name: "Lifetime Access" }, null)).toBe(
      CHECKOUT_PLANS.lifetime
    );
    expect(resolveCheckoutPlan(null, 999)).toBe(CHECKOUT_PLANS.monthly);
    expect(resolveCheckoutPlan(null, 12345)).toBeNull();
    expect(getCheckoutPlanByAmountCents(7999)).toBe(CHECKOUT_PLANS.yearly);
    expect(getCheckoutPlanByProductName("monthly pro")).toBe(CHECKOUT_PLANS.monthly);
  });

  it("computes subscription period accurately for monthly, yearly, and lifetime", () => {
    const start = new Date("2026-01-01T00:00:00.000Z");

    const monthly = computeSubscriptionPeriod("monthly", start);
    expect(monthly.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(monthly.expiresAt).toBe("2026-01-31T00:00:00.000Z");

    const yearly = computeSubscriptionPeriod("yearly", start);
    expect(yearly.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(yearly.expiresAt).toBe("2027-01-01T00:00:00.000Z");

    const lifetime = computeSubscriptionPeriod("lifetime", start);
    expect(lifetime.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(lifetime.expiresAt).toBeNull();
  });

  it("validates checkout, admin-assignable, and DB plan identifiers", () => {
    expect(isCheckoutPlanId("monthly")).toBe(true);
    expect(isCheckoutPlanId("enterprise")).toBe(false);

    expect(isAdminAssignablePlan("basic")).toBe(true);
    expect(isAdminAssignablePlan("pro")).toBe(true);
    expect(isAdminAssignablePlan("enterprise")).toBe(true);
    expect(isAdminAssignablePlan("monthly")).toBe(false);

    expect(getAdminPlanPriceCents("basic")).toBe(500);
    expect(getAdminPlanPriceCents("pro")).toBe(1200);
    expect(getAdminPlanPriceCents("enterprise")).toBe(3000);

    expect(isValidDbPlan("free")).toBe(true);
    expect(isValidDbPlan("monthly")).toBe(true);
    expect(isValidDbPlan("enterprise")).toBe(true);
    expect(isValidDbPlan("invalid_tier")).toBe(false);
  });
});

describe("canPurchasePlan", () => {
  it("lets free and unknown plans buy any tier", () => {
    for (const current of [null, undefined, "free", "weird"]) {
      expect(canPurchasePlan(current, "monthly")).toBe(true);
      expect(canPurchasePlan(current, "yearly")).toBe(true);
      expect(canPurchasePlan(current, "lifetime")).toBe(true);
    }
  });

  it("blocks same-tier and downgrade purchases", () => {
    expect(canPurchasePlan("monthly", "monthly")).toBe(false);
    expect(canPurchasePlan("monthly", "yearly")).toBe(true);
    expect(canPurchasePlan("monthly", "lifetime")).toBe(true);
    expect(canPurchasePlan("yearly", "monthly")).toBe(false);
    expect(canPurchasePlan("yearly", "yearly")).toBe(false);
    expect(canPurchasePlan("yearly", "lifetime")).toBe(true);
    expect(canPurchasePlan("lifetime", "lifetime")).toBe(false);
    expect(canPurchasePlan("lifetime", "yearly")).toBe(false);
  });

  it("treats admin tiers by rank", () => {
    expect(canPurchasePlan("basic", "monthly")).toBe(false);
    expect(canPurchasePlan("pro", "monthly")).toBe(false);
    expect(canPurchasePlan("pro", "lifetime")).toBe(true);
    expect(canPurchasePlan("enterprise", "lifetime")).toBe(true);
  });

  it("settles only paid USD sessions for the exact catalog amount", () => {
    const yearly = CHECKOUT_PLANS.yearly;
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "paid", currency: "usd", amount_total: 7999 })).toBe(true);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "paid", currency: "USD", amount_total: 7999 })).toBe(true);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "unpaid", currency: "usd", amount_total: 7999 })).toBe(false);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "no_payment_required", currency: "usd", amount_total: 7999 })).toBe(false);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "paid", currency: "eur", amount_total: 7999 })).toBe(false);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "paid", currency: null, amount_total: 7999 })).toBe(false);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "paid", currency: "usd", amount_total: 7998 })).toBe(false);
    expect(checkoutPaymentIsSettled(yearly, { payment_status: "paid", currency: "usd", amount_total: null })).toBe(false);
    expect(checkoutPaymentIsSettled(yearly, {})).toBe(false);
  });
});

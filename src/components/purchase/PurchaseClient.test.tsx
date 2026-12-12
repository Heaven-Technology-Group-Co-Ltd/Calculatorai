import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ plan: { value: undefined as string | undefined }, query: "", guest: false }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }), useSearchParams: () => new URLSearchParams(mocks.query) }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: "en" }) }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: mocks.guest ? null : { user: { id: "u1", plan: mocks.plan.value } } }) },
}));

import { PurchaseClient } from "./PurchaseClient";

const render = () => renderToStaticMarkup(<PurchaseClient />);

describe("purchase current plan", () => {
  beforeEach(() => {
    mocks.plan.value = undefined;
    mocks.query = "";
    mocks.guest = false;
  });

  it("offers every plan to a user without one", () => {
    const markup = render();
    expect(markup).toContain("Proceed to Checkout");
    expect(markup).not.toContain("Current Plan");
  });

  it("marks the owned plan as current and blocks it", () => {
    mocks.plan.value = "yearly";
    const markup = render();
    expect(markup).toContain("Current Plan");
    expect(markup).toContain("Current Plan: ");
    expect(markup).toContain("Included in your plan");
    expect(markup).toContain("Proceed to Checkout (Lifetime Access • $199)");
  });

  it("falls back to the first upgradable plan when the stored selection is locked", () => {
    mocks.plan.value = "yearly";
    const markup = renderToStaticMarkup(<PurchaseClient initialSelectedPlan="monthly" />);
    expect(markup).toContain("Proceed to Checkout (Lifetime Access • $199)");
  });

  it("disables checkout for lifetime owners", () => {
    mocks.plan.value = "lifetime";
    const markup = render();
    expect(markup).toContain("You already have the highest plan");
    expect(markup).not.toContain("Proceed to Checkout");
    expect(markup).toContain("disabled");
  });
  it("shows the requested plan as a native selection and reflects one-time billing", () => {
    mocks.query = "plan=monthly";
    const html = render();
    expect(html).toContain("<legend>Choose a plan</legend>");
    expect(html).toMatch(/<input[^>]+id="purchase-plan-monthly"[^>]+checked/);
    expect(html).toContain("Proceed to Checkout (Monthly Pro • $9.99)");
    expect(html).toContain("No automatic charges");
    expect(html).toContain("30 days");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("How to cancel renewal");
  });

  it("uses the safe default for an unknown plan parameter", () => {
    mocks.query = "plan=%2F%2Fevil.example";
    expect(render()).toContain("Proceed to Checkout (Yearly Premium • $79.99)");
  });

  it("explains renewal and offers sign-in before checkout when required", () => {
    mocks.guest = true;
    mocks.query = "plan=yearly";
    const html = renderToStaticMarkup(<PurchaseClient recurringBilling />);
    expect(html).toContain("Sign in to continue");
    expect(html).toContain("$79.99 USD every year unless you cancel renewal");
    expect(html).toContain("How to cancel renewal");
  });

  it("keeps lifetime one-time even with recurring enabled", () => {
    mocks.query = "plan=lifetime";
    const html = renderToStaticMarkup(<PurchaseClient recurringBilling />);
    expect(html).toContain("No automatic charges");
    expect(html).toContain("No expiry");
    expect(html).not.toContain("How to cancel renewal");
  });

});

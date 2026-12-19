import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ plan: { value: undefined as string | undefined }, query: "", guest: false, language: "en" }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }), useSearchParams: () => new URLSearchParams(mocks.query) }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: mocks.language }) }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: mocks.guest ? null : { user: { id: "u1", plan: mocks.plan.value } } }) },
}));

import { MAX_HISTORY } from "@/lib/calculator-history-store";
import { PurchaseClient } from "./PurchaseClient";

const render = () => renderToStaticMarkup(<PurchaseClient checkoutEnabled />);

describe("purchase current plan", () => {
  beforeEach(() => {
    mocks.plan.value = undefined;
    mocks.query = "";
    mocks.guest = false;
    mocks.language = "en";
  });

  it("shows the plan catalog without purchase controls when checkout is closed", () => {
    const markup = renderToStaticMarkup(<PurchaseClient />);
    for (const copy of ["Coming soon", "Payments are not available yet.", "Monthly Pro", "Yearly Premium", "Lifetime Access"]) {
      expect(markup).toContain(copy);
    }
    expect(markup).not.toMatch(/Proceed to Checkout|Due today|type="radio"/);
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
    expect(markup).toContain("Not available with your current plan");
    expect(markup).toContain("Proceed to Checkout (Lifetime Access • $199)");
  });

  it("falls back to the first upgradable plan when the stored selection is locked", () => {
    mocks.plan.value = "yearly";
    const markup = renderToStaticMarkup(<PurchaseClient checkoutEnabled initialSelectedPlan="monthly" />);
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
    const html = renderToStaticMarkup(<PurchaseClient checkoutEnabled recurringBilling />);
    expect(html).toContain("Sign in to continue");
    expect(html).toContain("$79.99 USD every year unless you cancel renewal");
    expect(html).toContain("How to cancel renewal");
  });

  it("keeps lifetime one-time even with recurring enabled", () => {
    mocks.query = "plan=lifetime";
    const html = renderToStaticMarkup(<PurchaseClient checkoutEnabled recurringBilling />);
    expect(html).toContain("No automatic charges");
    expect(html).toContain("No expiry");
    expect(html).not.toContain("How to cancel renewal");
  });

});

describe("purchase claims", () => {
  it.each([
    ["en", `Signed-in accounts can view up to ${MAX_HISTORY} recent calculations`, "No expiry"],
    ["th", `บัญชีที่ลงชื่อเข้าใช้ดูประวัติล่าสุดได้ไม่เกิน ${MAX_HISTORY} รายการ`, "ไม่มีกำหนดหมดอายุ"],
  ] as const)("states the formula and signed-in history features separately from paid terms in %s", (lang, historyCopy, noExpiry) => {
    mocks.language = lang;
    mocks.guest = true;
    mocks.query = "plan=lifetime";
    const html = render();
    expect(html).toContain(historyCopy);
    expect(html).not.toMatch(/without signing in|ไม่ต้องลงชื่อเข้าใช้/);
    expect(html).toContain(noExpiry);
    expect(html).not.toMatch(/priority support|commercial license|export &amp; sharing|ประวัติไม่จำกัด|ใบอนุญาตเชิงพาณิชย์/i);
  });

  it("only compares yearly pricing to 12 monthly charges when those charges recur", () => {
    mocks.language = "en";
    mocks.guest = true;
    mocks.query = "plan=yearly";
    expect(render()).not.toMatch(/33%|Best Value/);
    expect(renderToStaticMarkup(<PurchaseClient checkoutEnabled recurringBilling />)).toContain("33% less than 12 monthly charges");
  });
});

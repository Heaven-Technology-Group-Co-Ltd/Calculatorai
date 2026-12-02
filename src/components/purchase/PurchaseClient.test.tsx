import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ plan: { value: undefined as string | undefined } }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: "en" }) }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u1", plan: mocks.plan.value } } }) },
}));

import { PurchaseClient } from "./PurchaseClient";

const render = () => renderToStaticMarkup(<PurchaseClient />);

describe("purchase current plan", () => {
  beforeEach(() => {
    mocks.plan.value = undefined;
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
});

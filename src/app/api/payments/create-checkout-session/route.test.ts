import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => {
  const create = vi.fn().mockResolvedValue({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/1" });
  return {
    maintenance: vi.fn(), quota: vi.fn(), create,
    getStripe: vi.fn(() => ({ checkout: { sessions: { create } } })),
    getSessionFromRequest: vi.fn().mockResolvedValue(null),
    userPlan: { value: null as string | null },
  };
});

vi.mock("@/lib/admin/state", () => ({ readMaintenanceState: mocks.maintenance }));

vi.mock("@/lib/stripe", () => ({ getStripe: mocks.getStripe }));
vi.mock("@/lib/rate-limiter", () => ({
  checkRateLimit: mocks.quota,
}));
vi.mock("@/lib/auth-session", () => ({ getSessionFromRequest: mocks.getSessionFromRequest }));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { plan: mocks.userPlan.value }, error: null }) }),
      }),
    }),
  }),
}));

import { POST } from "./route";

function post(host: string, successUrl: string, cancelUrl: string, planId = "monthly"): NextRequest {
  return new NextRequest(`https://${host}/api/payments/create-checkout-session`, {
    method: "POST",
    headers: { "content-type": "application/json", host, "x-forwarded-for": "10.0.0.1" },
    body: JSON.stringify({ planId, successUrl, cancelUrl }),
  });
}

describe("POST /api/payments/create-checkout-session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.maintenance.mockResolvedValue({ maintenanceMode: false });
    mocks.quota.mockResolvedValue({ allowed: true, remaining: 19, retryAfter: 0 });
    mocks.getSessionFromRequest.mockResolvedValue(null);
    mocks.userPlan.value = null;
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example";
    vi.stubEnv("CALCULATORAI_NEW_CHECKOUT_ENABLED", "true");
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    vi.unstubAllEnvs();
  });

  it.each([undefined, "false", "TRUE"])("never starts Stripe when the checkout switch is %s", async (value) => {
    vi.stubEnv("CALCULATORAI_NEW_CHECKOUT_ENABLED", value);
    const response = await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ success: false, error: "Paid plans are not available yet." });
    expect(mocks.getStripe).not.toHaveBeenCalled();
  });

  it("rejects checkout during maintenance", async () => {
    mocks.maintenance.mockResolvedValue({ maintenanceMode: true });
    expect((await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel"))).status).toBe(503);
  });

  it("retains HTTP 400 for throttled checkout before creating a Stripe session", async () => {
    mocks.quota.mockResolvedValueOnce({ allowed: false, retryAfter: 10 });
    const response = await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel"));
    expect(response.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects redirect URLs that only match an attacker-supplied Host header", async () => {
    const res = await POST(
      post("attacker.example", "https://attacker.example/paid", "https://attacker.example/cancel")
    );

    expect(res.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("fails closed when the app origin is not configured", async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;

    const res = await POST(
      post("app.example", "https://app.example/paid", "https://app.example/cancel")
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("accepts successUrl with Stripe template variable {CHECKOUT_SESSION_ID}", async () => {
    const res = await POST(
      post(
        "app.example",
        "https://app.example/purchase/success?session_id={CHECKOUT_SESSION_ID}",
        "https://app.example/purchase?canceled=true"
      )
    );

    expect(res.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: "https://app.example/purchase/success?session_id={CHECKOUT_SESSION_ID}",
        cancel_url: "https://app.example/purchase?canceled=true",
      })
    );
  });

  it("accepts redirect URLs on the configured app origin", async () => {
    const res = await POST(
      post("app.example", "https://app.example/paid", "https://app.example/cancel")
    );

    expect(res.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});

describe("owned-plan guard", () => {
  const signedIn = { user: { id: "user-1" } };

  beforeEach(() => {
    mocks.maintenance.mockResolvedValue({ maintenanceMode: false });
    mocks.quota.mockResolvedValue({ allowed: true, remaining: 19, retryAfter: 0 });
    mocks.getSessionFromRequest.mockResolvedValue(signedIn);
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example";
    vi.stubEnv("CALCULATORAI_NEW_CHECKOUT_ENABLED", "true");
  });

  afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

  it("rejects re-buying the owned plan with 409", async () => {
    mocks.userPlan.value = "lifetime";
    const res = await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel", "lifetime"));
    expect(res.status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects downgrades and unlocks upgrades", async () => {
    mocks.userPlan.value = "yearly";
    expect((await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel", "monthly"))).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.userPlan.value = "monthly";
    expect((await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel", "yearly"))).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("keeps guest checkout open", async () => {
    mocks.getSessionFromRequest.mockResolvedValue(null);
    mocks.userPlan.value = "lifetime";
    expect((await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel", "lifetime"))).status).toBe(200);
  });
});

describe("managed billing route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("STRIPE_RECURRING_ENABLED", "true");
    vi.stubEnv("CALCULATORAI_NEW_CHECKOUT_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
    mocks.maintenance.mockResolvedValue({ maintenanceMode: false });
    mocks.quota.mockResolvedValue({ allowed: true, remaining: 19, retryAfter: 0 });
    mocks.getSessionFromRequest.mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllEnvs());

  function manage(origin: string) {
    return new NextRequest("https://app.example/api/payments/create-checkout-session", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ action: "manage-billing", customer: "cus_other" }),
    });
  }

  it("requires account ownership for recurring checkout and portal", async () => {
    expect((await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel"))).status).toBe(401);
    expect((await POST(manage("https://app.example"))).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("closes recurring checkout without changing the billing portal authorization", async () => {
    vi.stubEnv("CALCULATORAI_NEW_CHECKOUT_ENABLED", undefined);
    expect((await POST(post("app.example", "https://app.example/paid", "https://app.example/cancel"))).status).toBe(503);
    expect((await POST(manage("https://app.example"))).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects a foreign origin and impersonated sessions", async () => {
    mocks.getSessionFromRequest.mockResolvedValue({ user: { id: "user-1", impersonatedBy: "admin-1" } });
    expect((await POST(manage("https://other.example"))).status).toBe(403);
    expect((await POST(manage("https://app.example"))).status).toBe(403);
  });
});

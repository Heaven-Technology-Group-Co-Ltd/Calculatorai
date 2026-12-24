import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  constructEventAsync: vi.fn(),
  retrievePaymentIntent: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  paidInvoice: vi.fn(),
}));

vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    webhooks: { constructEventAsync: mocks.constructEventAsync },
    paymentIntents: { retrieve: mocks.retrievePaymentIntent },
  }),
}));

vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));

vi.mock("@/lib/recurring-billing", async (original) => ({
  ...await original<typeof import("@/lib/recurring-billing")>(),
  recordPaidInvoice: mocks.paidInvoice,
}));

import { POST } from "./route";

function makeWebhookRequest(body = "{}"): NextRequest {
  return new NextRequest("https://app.example/api/payments/webhook", {
    method: "POST",
    headers: { "stripe-signature": "t=1,v1=sig" },
    body,
  });
}

describe("POST /api/payments/webhook", () => {
  it.each(["busy", "conflict", null])("does not acknowledge %s claims", async state => {
    mocks.constructEventAsync.mockResolvedValue({ id: "evt_busy", type: "payment_intent.succeeded" });
    mocks.rpc.mockResolvedValueOnce({ data: state, error: null });
    expect((await POST(makeWebhookRequest())).status).toBe(503);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("does not release an uncertain completion", async () => {
    mocks.constructEventAsync.mockResolvedValue({ id: "evt_unknown", type: "unknown" });
    mocks.rpc.mockResolvedValueOnce({ data: "claimed" }).mockRejectedValueOnce(new Error("lost reply"));
    expect((await POST(makeWebhookRequest())).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockReset().mockImplementation(async (_, { p_action }) => ({
      data: p_action === "claim" ? "claimed" : "completed", error: null,
    }));
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    mocks.retrievePaymentIntent.mockResolvedValue({ status: "succeeded" });
  });

  it("grants entitlement on checkout.session.completed (payments.user_id, users.plan, subscriptions)", async () => {
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_1",
          payment_intent: "pi_1",
          payment_status: "paid",
          amount_total: 7999,
          currency: "usd",
          customer_email: "buyer@example.com",
          metadata: { user_id: "user-123", plan: "yearly" },
        },
      },
    });

    expect((await POST(makeWebhookRequest())).status).toBe(200);
    expect(mocks.rpc).toHaveBeenLastCalledWith("stripe_apply_event", expect.objectContaining({
      p_owner: mocks.rpc.mock.calls[0][1].p_owner,
      p_change: expect.objectContaining({ account: "user-123", session: "cs_1", plan: "yearly", amount: 7999 }),
    }));
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("returns 200 duplicate on completed event without mutating payments or users", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: "duplicate", error: null });
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_dup",
      type: "checkout.session.completed",
      data: { object: { id: "cs_dup" } },
    });

    const paymentsInsert = vi.fn();
    const usersUpdate = vi.fn();

    mocks.from.mockImplementation((table: string) => {
      if (table === "payments") return { insert: paymentsInsert };
      if (table === "users") return { update: usersUpdate };
      return {};
    });

    const res = await POST(makeWebhookRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, received: true, duplicate: true });
    expect(paymentsInsert).not.toHaveBeenCalled();
    expect(usersUpdate).not.toHaveBeenCalled();
  });

  it.each(["42P01","23514"])("rolls back and releases on %s", async code => {
    mocks.constructEventAsync.mockResolvedValue({ created: 1700000000, id: "evt_fail", type: "checkout.session.completed",
      data: { object: { id: "cs_fail", payment_intent: "pi_fail", payment_status: "paid", amount_total: 999, currency: "usd", metadata: { user_id: "user-123", plan: "monthly" } } } });
    mocks.rpc.mockResolvedValueOnce({ data: "claimed" }).mockResolvedValueOnce({ error: { code } });
    expect((await POST(makeWebhookRequest())).status).toBe(500);
    expect(mocks.rpc.mock.calls[1][0]).toBe("stripe_apply_event");
    expect(mocks.rpc.mock.calls[2][1]).toMatchObject({ p_action: "release", p_owner: mocks.rpc.mock.calls[0][1].p_owner });
  });

  it("returns 200 unlinked without releasing stripe_events claim for unresolvable guest checkout", async () => {
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_guest",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_guest",
          payment_intent: "pi_guest",
          amount_total: 999,
          currency: "usd",
          customer_email: null,
          customer_details: { email: "nobody@example.com" },
          metadata: { user_id: "guest", plan: "monthly" },
        },
      },
    });

    mocks.from.mockImplementation((table: string) => {
      if (table === "users") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) }),
          }),
        };
      }
      return {};
    });

    const res = await POST(makeWebhookRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, received: true, unlinked: true });
    expect(mocks.rpc.mock.calls.at(-1)?.[1].p_action).toBe("complete");
  });

  it.each([[false,20,false],[true,20,true],[false,100,true]])("routes refund %s %i", async (refunded, amount, full) => {
    mocks.constructEventAsync.mockResolvedValue({ id: "evt_refund", created: 1700000000, type: "charge.refunded",
      data: { object: { payment_intent: "pi_refund", amount: 100, amount_refunded: amount, refunded } } });
    expect((await POST(makeWebhookRequest())).status).toBe(200);
    expect(mocks.rpc.mock.calls[1][1].p_change).toMatchObject({ intent: "pi_refund", full });
  });

  it("rejects a stale writer", async () => {
    mocks.constructEventAsync.mockResolvedValue({ id:"evt_lost", created:1700000000, type:"payment_intent.succeeded", data:{ object:{id:"pi_lost"} } });
    mocks.rpc.mockResolvedValueOnce({ data:"claimed" }).mockResolvedValueOnce({ data:"lost" });
    expect((await POST(makeWebhookRequest())).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("retries a failed invoice write instead of stranding a claim", async () => {
    vi.clearAllMocks();
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_paid", type: "invoice.paid",
      data: { object: { id: "in_retry", parent: { subscription_details: { metadata: { billing: "calculatorai-v1" } } } } },
    });
    mocks.paidInvoice.mockRejectedValueOnce(new Error("Transient write failure")).mockResolvedValueOnce(undefined);
    expect((await POST(makeWebhookRequest())).status).toBe(500);
    expect((await POST(makeWebhookRequest())).status).toBe(200);
    expect(mocks.paidInvoice).toHaveBeenNthCalledWith(2, "in_retry");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each([
    ["unpaid", "usd", 7999],
    ["no_payment_required", "usd", 7999],
    ["paid", "eur", 7999],
    ["paid", "usd", 998],
    ["paid", "usd", null],
    [null, "usd", 7999],
  ])("refuses entitlement when payment_status=%s currency=%s amount_total=%s", async (status, currency, amount) => {
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_unsettled",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_unsettled",
          payment_intent: "pi_unsettled",
          payment_status: status,
          amount_total: amount,
          currency,
          customer_email: "buyer@example.com",
          metadata: { user_id: "user-123", plan: "yearly" },
        },
      },
    });

    const res = await POST(makeWebhookRequest());
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls.some(([name]) => name === "stripe_apply_event")).toBe(false);
    expect(mocks.rpc.mock.calls.at(-1)?.[1].p_action).toBe("complete");
    expect(mocks.retrievePaymentIntent).not.toHaveBeenCalled();
  });

  it("grants entitlement on checkout.session.async_payment_succeeded once the session is paid", async () => {
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_async_ok",
      type: "checkout.session.async_payment_succeeded",
      data: {
        object: {
          id: "cs_async_ok",
          payment_intent: "pi_async_ok",
          payment_status: "paid",
          amount_total: 999,
          currency: "usd",
          metadata: { user_id: "user-123", plan: "monthly" },
        },
      },
    });

    expect((await POST(makeWebhookRequest())).status).toBe(200);
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_event_type: "checkout.session.completed", p_action: "claim" });
    expect(mocks.rpc).toHaveBeenLastCalledWith("stripe_apply_event", expect.objectContaining({
      p_kind: "checkout.session.completed",
      p_change: expect.objectContaining({ account: "user-123", session: "cs_async_ok", plan: "monthly", amount: 999 }),
    }));
  });

  it("does not grant entitlement on checkout.session.async_payment_failed", async () => {
    mocks.constructEventAsync.mockResolvedValue({
      created: 1700000000,
      id: "evt_async_fail",
      type: "checkout.session.async_payment_failed",
      data: { object: { id: "cs_async_fail", payment_intent: "pi_async_fail", payment_status: "unpaid", amount_total: 999, currency: "usd", metadata: { user_id: "user-123", plan: "monthly" } } },
    });

    const res = await POST(makeWebhookRequest());
    expect(res.status).toBe(200);
    expect(mocks.rpc.mock.calls.some(([name]) => name === "stripe_apply_event")).toBe(false);
    expect(mocks.rpc.mock.calls.at(-1)?.[1].p_action).toBe("complete");
  });
});

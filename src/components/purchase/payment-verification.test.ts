import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatPaymentAmount, verifyPayment } from "./payment-verification";

const pending = { status: "open", paymentStatus: "unpaid", amountTotal: null };
const paid = { status: "complete", paymentStatus: "paid", amountTotal: 999, currency: "usd" };
const response = (data: unknown) => Response.json({ success: true, data });
const lookup = "cs_test_fixture";
const url = "/api/payments/status?session_id=cs_test_fixture";
const check = () => verifyPayment(lookup, new AbortController().signal);

describe("verify the original checkout without starting another", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("returns receipt immediately without assuming Premium access", async () => {
    fetchMock.mockResolvedValueOnce(response(paid));
    expect(await check()).toEqual({ kind: "paid", payment: paid });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(url, { cache: "no-store", signal: expect.any(AbortSignal) });
  });

  it("polls pending then paid, reading the same session", async () => {
    fetchMock.mockResolvedValueOnce(response(pending)).mockResolvedValueOnce(response(paid));
    const result = check();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await result).toMatchObject({ kind: "paid" });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([url, url]);
  });

  it("stops after four pending reads and manual recheck reads that same session", async () => {
    fetchMock.mockImplementation(async () => response(pending));
    const initial = check();
    await vi.advanceTimersByTimeAsync(4_500);
    expect(await initial).toEqual({ kind: "pending" });
    fetchMock.mockResolvedValueOnce(response(paid));
    expect(await check()).toMatchObject({ kind: "paid" });
    expect(fetchMock.mock.calls).toHaveLength(5);
    for (const [path, init] of fetchMock.mock.calls) {
      expect(path).toBe(url);
      expect(init.method ?? "GET").toBe("GET");
      expect(init.body).toBeUndefined();
    }
  });

  it("reports an expired Checkout rather than opening a new one", async () => {
    fetchMock.mockResolvedValueOnce(response({ ...pending, status: "expired" }));
    expect(await check()).toEqual({ kind: "expired" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not start a request without the original session id", async () => {
    expect(await verifyPayment(null, new AbortController().signal)).toEqual({ kind: "missing" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([[404, "unavailable"], [403, "account"], [429, "rate-limited"]])(
    "does not auto-retry a %d response",
    async (status, kind) => {
      fetchMock.mockResolvedValueOnce(Response.json({ success: false }, { status }));
      expect(await check()).toEqual({ kind });
      expect(fetchMock).toHaveBeenCalledOnce();
    }
  );

  it("recovers from transient errors without sending another transaction", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(Response.json({ success: false }, { status: 503 }))
      .mockResolvedValueOnce(response(paid));
    const result = check();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await result).toMatchObject({ kind: "paid" });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([url, url, url]);
  });

  it("cancels an in-flight check after leaving or switching links", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce((_path, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const result = verifyPayment(lookup, controller.signal);
    controller.abort();
    expect(await result).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("bounds each network wait, then gets status from the same link", async () => {
    fetchMock.mockImplementationOnce((_path, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Timed out", "AbortError")));
    })).mockResolvedValueOnce(response(paid));
    const result = check();
    await vi.advanceTimersByTimeAsync(9_500);
    expect(await result).toMatchObject({ kind: "paid" });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([url, url]);
  });
});

describe("receipt amount", () => {
  it("uses the currency returned by Stripe and preserves minor units", () => {
    expect(formatPaymentAmount(paid, "en")?.replace(/\s/g, " ")).toBe("USD 9.99");
    expect(formatPaymentAmount({ ...paid, currency: "jpy" }, "en")?.replace(/\s/g, " ")).toBe("JPY 999");
    expect(formatPaymentAmount({ ...paid, currency: "isk", amountTotal: 500 }, "en")?.replace(/\s/g, " ")).toBe("ISK 5");
  });
  it("does not guess a currency or present a missing amount as zero", () => {
    expect(formatPaymentAmount({ ...paid, currency: undefined }, "en")).toBeNull();
    expect(formatPaymentAmount({ ...paid, amountTotal: null }, "en")).toBeNull();
  });
});

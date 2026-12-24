import { apiGet, ClientApiError } from "@/lib/api-client";

type PaymentStatus = {
  status: string | null;
  paymentStatus: string;
  amountTotal: number | null;
  currency?: string | null;
};

export type Verification =
  | { kind: "checking" | "pending" | "expired" | "missing" | "unavailable" | "account" | "no-payment" | "retryable" | "rate-limited" }
  | { kind: "paid"; payment: PaymentStatus };

const POLL_ATTEMPTS = 4;
const POLL_INTERVAL_MS = 1_500;
const REQUEST_TIMEOUT_MS = 8_000;

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, POLL_INTERVAL_MS);
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function readStatus(path: string, signal: AbortSignal) {
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, REQUEST_TIMEOUT_MS);
  try {
    return await apiGet<PaymentStatus>(path, { cache: "no-store", signal: request.signal });
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(timer);
  }
}

export async function verifyPayment(
  sessionId: string | null,
  signal: AbortSignal,
): Promise<Verification | null> {
  if (!sessionId) return { kind: "missing" };
  const path = `/api/payments/status?session_id=${encodeURIComponent(sessionId)}`;
  let last: Verification = { kind: "retryable" };

  for (let attempt = 0; attempt < POLL_ATTEMPTS && !signal.aborted; attempt += 1) {
    try {
      const payment = await readStatus(path, signal);
      if (signal.aborted) return null;
      if (payment?.paymentStatus === "paid") return { kind: "paid", payment };
      if (payment?.status === "expired") return { kind: "expired" };
      if (payment?.paymentStatus === "no_payment_required") return { kind: "no-payment" };
      if (payment?.paymentStatus !== "unpaid") return { kind: "retryable" };
      last = { kind: "pending" };
    } catch (error) {
      if (signal.aborted) return null;
      if (error instanceof ClientApiError) {
        if (error.status === 400 || error.status === 404) return { kind: "unavailable" };
        if (error.status === 401 || error.status === 403) return { kind: "account" };
        if (error.status === 429) return { kind: "rate-limited" };
        if (error.status < 500) return { kind: "retryable" };
      }
      last = { kind: "retryable" };
    }
    if (attempt + 1 < POLL_ATTEMPTS) await pause(signal);
  }

  return signal.aborted ? null : last;
}

export function formatPaymentAmount(payment: PaymentStatus, locale: string): string | null {
  const { amountTotal, currency } = payment;
  if (typeof amountTotal !== "number" || !Number.isSafeInteger(amountTotal) || amountTotal < 0 ||
      typeof currency !== "string" || !/^[a-z]{3}$/i.test(currency)) return null;
  const code = currency.toUpperCase();
  const format = new Intl.NumberFormat(locale, { style: "currency", currency: code, currencyDisplay: "code" });
  // Stripe still encodes ISK and UGX with two decimals for API compatibility.
  const decimals = code === "ISK" || code === "UGX" ? 2 : format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amountTotal / 10 ** decimals);
}

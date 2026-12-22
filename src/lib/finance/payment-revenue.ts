import type { SupabaseClient } from "@supabase/supabase-js";

export interface RevenuePayment { amount_cents: number; currency: string; created_at: string }
export function selectedRevenueDays(search: URLSearchParams): number {
  const days = Number(search.get("days"));
  return [7, 30, 90].includes(days) ? days : 30;
}

function ledgerTotals() {
  return { months: new Map<string, number>(), totalCents: 0 };
}

function utcMonth(timestamp: string) {
  if (timestamp.endsWith("Z") || timestamp.endsWith("+00:00")) return timestamp.slice(0, 7);
  return new Date(timestamp).toISOString().slice(0, 7);
}

function addPayment(totals: ReturnType<typeof ledgerTotals>, payment: RevenuePayment) {
  if (payment.currency.toLowerCase() !== "usd") throw new Error("Mixed currencies require separate reporting");
  const cents = payment.amount_cents;
  if (!Number.isSafeInteger(cents)) throw new Error("Invalid payment amount");
  const month = utcMonth(payment.created_at);
  const monthly = (totals.months.get(month) ?? 0) + cents;
  totals.totalCents += cents;
  if (!Number.isSafeInteger(monthly) || !Number.isSafeInteger(totals.totalCents)) throw new Error("Unsafe revenue total");
  totals.months.set(month, monthly);
}

function finish(totals: ReturnType<typeof ledgerTotals>) {
  const months = [...totals.months].sort(([left], [right]) => left.localeCompare(right))
    .map(([month, cents]) => ({ month, revenue: cents / 100 }));
  return { total: totals.totalCents / 100, months };
}

export function summarizePayments(payments: RevenuePayment[]) {
  const totals = ledgerTotals();
  for (const payment of payments) addPayment(totals, payment);
  return finish(totals);
}

const PAGE_SIZE = 1000;
const MAX_PAGES = 128;

async function readPayments(client: SupabaseClient, since: string, cursor: number | undefined) {
  const query = client.from("payments").select("id,amount_cents,currency,created_at", { count: "exact" })
    .in("status", ["succeeded", "partially_refunded", "refunded"]).gte("created_at", since);
  if (cursor !== undefined) query.gt("id", cursor);
  const { data: rows, count, error } = await query.order("id", { ascending: true }).range(0, PAGE_SIZE - 1);
  if (error || !Array.isArray(rows) || count === null || !Number.isSafeInteger(count)) {
    throw new Error("Failed to load payment revenue");
  }
  return { rows, count };
}

function validatePage(size: number, count: number, remaining: number | undefined) {
  if (remaining !== undefined && count !== remaining) throw new Error("Payment count changed");
  if (size > count || size > PAGE_SIZE || (size === 0 && count !== 0)) throw new Error("Incomplete payment page");
}

function nextCursor(id: number, previous: number | undefined) {
  if (!Number.isSafeInteger(id) || id <= (previous ?? -Infinity)) throw new Error("Invalid payment order");
  return id;
}

export async function loadPaymentRevenue(
  client: SupabaseClient,
  days: number,
  since = new Date(Date.now() - days * 86_400_000).toISOString(),
) {
  const totals = ledgerTotals();
  let cursor: number | undefined;
  let remaining: number | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { rows, count } = await readPayments(client, since, cursor);
    validatePage(rows.length, count, remaining);
    for (const payment of rows) {
      cursor = nextCursor(payment.id, cursor);
      addPayment(totals, payment);
    }
    remaining = count - rows.length;
    if (remaining === 0) return finish(totals);
  }
  throw new Error("Payment scan exceeded page budget");
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { ApiError, successResponse } from "@/lib/api-response";

const columns = {
  invoices: "id, user_id, amount_cents, status, stripe_invoice_id, created_at, paid_at, users(name, email)",
  refunds: "id, invoice_id, amount_cents, reason, status, created_at, processed_at",
  subscriptions: "id, user_id, plan, amount_monthly, status, started_at, cancelled_at, created_at, users(name, email)",
} as const;

type FinanceList = keyof typeof columns;

function positiveInteger(params: URLSearchParams, key: string, fallback: number) {
  const values = params.getAll(key);
  if (!values.length) return fallback;
  if (values.length !== 1 || !/^[1-9]\d*$/.test(values[0])) throw ApiError.badRequest("Invalid pagination");
  return Number(values[0]);
}

function pagination(params: URLSearchParams) {
  const page = positiveInteger(params, "page", 1);
  const limit = positiveInteger(params, "per_page", 100);
  if (limit > 100 || !Number.isSafeInteger(page * limit)) throw ApiError.badRequest("Invalid pagination");
  return { page, limit, offset: (page - 1) * limit };
}

async function readPage(client: SupabaseClient, table: FinanceList, offset: number, limit: number) {
  const response = await client.from(table).select(columns[table], { count: "exact" })
    .order("created_at", { ascending: false }).order("id")
    .range(offset, offset + limit - 1);
  if (!response.error) return { rows: response.data, total: response.count };
  if (response.status !== 416 || response.error.code !== "PGRST103") throw ApiError.unavailable("Finance list unavailable");
  const recount = await client.from(table).select("id", { head: true, count: "exact" });
  if (recount.error) throw ApiError.unavailable("Finance list unavailable");
  return { rows: [], total: recount.count };
}

function expectedSize(total: number | null, offset: number, limit: number) {
  if (total === null || !Number.isSafeInteger(total) || total < 0) throw ApiError.unavailable("Finance count unavailable");
  return Math.max(0, Math.min(limit, total - offset));
}

export async function financeList(client: SupabaseClient, table: FinanceList, params: URLSearchParams) {
  if (!params.has("page") && !params.has("per_page")) {
    const legacy = await client.from(table).select(columns[table]).order("created_at", { ascending: false }).limit(100);
    if (legacy.error) throw new Error("Failed to load finance list");
    return successResponse(legacy.data ?? []);
  }
  const { page, limit, offset } = pagination(params);
  const { rows, total } = await readPage(client, table, offset, limit);
  if (!Array.isArray(rows) || rows.length !== expectedSize(total, offset, limit)) {
    throw ApiError.unavailable("Incomplete finance page");
  }
  return NextResponse.json({ success: true, data: rows, total, page, per_page: limit });
}

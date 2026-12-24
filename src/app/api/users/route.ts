import { withAdmin } from "@/lib/admin/with-admin";
import { USER_LIST_SELECT_COLUMNS } from "@/lib/admin/user-columns";
import { NextRequest, NextResponse } from "next/server";
import { UserListQuerySchema, sanitizeSearchTerm, type UserListQuery } from "@/lib/admin/schemas";
import { serverErrorResponse } from "@/lib/api-response";
import type { SupabaseClient } from "@supabase/supabase-js";

function userList(supabase: SupabaseClient, query: UserListQuery, head = false) {
  const paid = query.filter === "paid";
  const columns = paid ? USER_LIST_SELECT_COLUMNS + ",subscriptions()" : USER_LIST_SELECT_COLUMNS;
  let users = supabase.from("users").select(columns, { count: "exact", head });
  if (query.search) {
    const term = sanitizeSearchTerm(query.search);
    users = users.or(`name.ilike."%${term}%",email.ilike."%${term}%"`);
  }
  if (paid) return users.eq("subscriptions.status", "active").not("subscriptions", "is", null);
  if (query.filter === "banned") return users.eq("is_banned", true);
  if (query.filter === "active") {
    return users.gte("last_active_at", new Date(Date.now() - 7 * 86_400_000).toISOString());
  }
  return users;
}

function validPage(rows: unknown, total: number | null, offset: number, limit: number) {
  if (total === null || !Number.isSafeInteger(total) || total < 0) return false;
  return Array.isArray(rows) && rows.length === Math.max(0, Math.min(limit, total - offset));
}

async function listPage(supabase: SupabaseClient, query: UserListQuery, offset: number) {
  const listing = userList(supabase, query).order("created_at", { ascending: false });
  if (query.filter !== "paid") return listing.range(offset, offset + query.per_page - 1);
  const page = await listing
    .order("id")
    .range(offset, offset + query.per_page - 1);
  if (!page.error) return page;
  if (page.status !== 416 || page.error.code !== "PGRST103") return page;
  const recount = await userList(supabase, query, true);
  return { ...recount, data: [] };
}

function parseListQuery({ searchParams }: URL) {
  return UserListQuerySchema.safeParse({
    search: searchParams.get("search") ?? "",
    filter: searchParams.get("filter") ?? "all",
    page: searchParams.get("page") ?? 1,
    per_page: searchParams.get("per_page") ?? 20,
  });
}

/**
 * GET /api/users
 * List users with optional search, filter, and pagination.
 * Admin only.
 */
export async function GET(request: NextRequest) {
  return withAdmin(request, async ({ supabase }) => {
    const parsed = parseListQuery(new URL(request.url));
    if (!parsed.success) return serverErrorResponse();
    const query = parsed.data;

    const offset = (query.page - 1) * query.per_page;

    const page = await listPage(supabase, query, offset);
    if (page.error) throw new Error(page.error.message);
    if (query.filter === "paid" && !validPage(page.data, page.count, offset, query.per_page)) return serverErrorResponse();

    return NextResponse.json({
      success: true,
      data: page.data ?? [],
      total: page.count ?? 0,
      page: query.page,
      per_page: query.per_page,
    });
  });
}

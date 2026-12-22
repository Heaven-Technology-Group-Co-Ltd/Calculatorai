import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { USER_LIST_SELECT_COLUMNS } from "@/lib/admin/user-columns";

const mocks = vi.hoisted(() => ({ client: vi.fn(), gate: vi.fn() }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: mocks.client }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: mocks.gate }));
import { GET } from "./route";

const users = Array.from({ length: 1500 }, (_, index) => ({
  id: String(index + 1).padStart(4, "0"),
  name: "User " + (index + 1),
  email: (index + 1) + "@example.test",
  created_at: Math.floor(index / 3),
}));
const subscriptions = users.flatMap(({ id }, index) =>
  Array.from({ length: 2 }, () => ({ user_id: id, status: index < 1250 ? "active" : "canceled" })));
const expected = users.slice(0, 1250).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
const reads = vi.fn<(url: URL, init?: RequestInit) => Response>();

function pageResponse(rows: typeof users, total: number) {
  return Response.json(rows, { headers: { "Content-Range": "*/" + total } });
}

function matchingUsers(params: URLSearchParams) {
  const active = subscriptions.filter(s => "eq." + s.status === params.get("subscriptions.status"));
  const ids = new Set(params.has("id")
    ? params.get("id")?.slice(4, -1).split(",")
    : active.map(s => s.user_id));
  const matched = users.filter(u => ids.has(u.id)).reverse();
  if (params.get("order")?.includes("id.asc")) matched.sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  const term = params.get("or")?.split("%")[1];
  if (!term) return matched;
  return matched.filter(u => u.name.includes(term) || u.email.includes(term));
}

function database(url: URL, init?: RequestInit) {
  const params = url.searchParams;
  if (url.pathname.endsWith("/subscriptions")) return Response.json(subscriptions.filter(s => s.status === "active").slice(0, 1000));
  const matched = matchingUsers(params);
  if (init?.method === "HEAD") return new Response(null, { headers: { "Content-Range": "*/" + matched.length } });
  const offset = Number(params.get("offset"));
  if (offset > matched.length) return Response.json({ code: "PGRST103" }, { status: 416 });
  return pageResponse(matched.slice(offset, offset + Number(params.get("limit"))), matched.length);
}

function request(query = "filter=paid") {
  return GET(new NextRequest("https://example.invalid/api/users?" + query));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } });
  reads.mockImplementation(database);
  mocks.client.mockReturnValue(createClient("https://example.invalid", "fixture-only", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => reads(new URL(String(input)), init) },
  }));
});

describe("paid user list", () => {
  it("counts distinct active users beyond the subscription cap and pages ties deterministically", async () => {
    const collected = [];
    for (let page = 1; page <= 13; page++) {
      const response = await request("filter=paid&per_page=100&page=" + page);
      const body = await response.json();
      expect(body).toMatchObject({ success: true, total: 1250, page, per_page: 100 });
      collected.push(...body.data);
    }
    expect(collected).toEqual(expected);
    expect(reads).toHaveBeenCalledTimes(13);
    for (const [url, init] of reads.mock.calls) {
      expect(url.pathname).toBe("/rest/v1/users");
      expect(url.searchParams.get("select")).toBe(USER_LIST_SELECT_COLUMNS.replaceAll(" ", "") + ",subscriptions()");
      expect(url.searchParams.get("subscriptions")).toBe("not.is.null");
      expect(url.searchParams.get("subscriptions.status")).toBe("eq.active");
      expect(url.searchParams.get("order")).toBe("created_at.desc,id.asc");
      expect(url.searchParams.has("id")).toBe(false);
      expect(new Headers(init?.headers).get("prefer")).toContain("count=exact");
    }
  });

  it("combines search with membership before counting", async () => {
    const response = await request("filter=paid&search=1250");
    expect(await response.json()).toEqual({ success: true, total: 1, page: 1, per_page: 20, data: [users[1249]] });
    expect(reads.mock.calls[0][0].searchParams.get("or")).toBe('(name.ilike."%1250%",email.ilike."%1250%")');
  });

  it("returns the filtered total for a page beyond the end", async () => {
    const response = await request("filter=paid&page=64&search=1250");
    expect(await response.json()).toEqual({ success: true, total: 1, page: 64, per_page: 20, data: [] });
    expect(reads.mock.calls[1][1]?.method).toBe("HEAD");
    expect(reads.mock.calls[1][0].searchParams.get("subscriptions.status")).toBe("eq.active");
  });

  it("accepts a real zero", async () => {
    reads.mockImplementation(() => pageResponse([], 0));
    expect(await (await request()).json()).toEqual({ success: true, data: [], total: 0, page: 1, per_page: 20 });
  });

  it.each([
    ["subscription read error", () => Response.json({ message: "private" }, { status: 400 })],
    ["missing count", () => Response.json([])],
    ["short page", () => pageResponse([], 33)],
    ["invalid count", () => new Response("[]", { headers: { "Content-Range": "*/bad" } })],
    ["failed recount", () => Response.json({ code: "PGRST103" }, { status: 416 })],
  ] as const)("fails closed on %s", async (_, reply) => {
    reads.mockImplementation(reply);
    const response = await request("filter=paid&page=2");
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private");
  });

  it.each(["active", "all", "banned"])("keeps %s independent of subscriptions", async filter => {
    reads.mockImplementation(() => pageResponse([], 0));
    expect((await request("filter=" + filter)).status).toBe(200);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads.mock.calls[0][0].href).not.toContain("subscriptions");
  });

  it("denies before any list read", async () => {
    mocks.gate.mockResolvedValue({ ok: false, failure: { status: 403, message: "Forbidden" } });
    expect((await request()).status).toBe(403);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
  });
});

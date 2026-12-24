import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api-response";
const mocks = vi.hoisted(() => ({ from: vi.fn(), guard: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: mocks.admin }));
vi.mock("@/lib/admin/user-guard", () => ({ assertAdminMutationAllowed: mocks.guard }));
vi.mock("@/lib/admin/audit", () => ({ withAuditLog: async (_entry: unknown, mutate: () => Promise<unknown>) => mutate() }));
import { GET, PUT } from "./route";
const params = { params: Promise.resolve({ id: "target" }) };
function put(body: unknown) { return new NextRequest("https://example.com/api/users/target", { method: "PUT", body: JSON.stringify(body) }); }
describe("user detail security", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.admin.mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } }); mocks.guard.mockResolvedValue(undefined); });
  it("rejects unknown fields", async () => { expect((await PUT(put({ password_hash: "secret" }), params)).status).toBe(400); });
  it("rejects last-admin self-demotion through the shared guard", async () => {
    mocks.guard.mockRejectedValueOnce(ApiError.forbidden("Refusing to ban or demote the last active administrator"));
    expect((await PUT(put({ is_admin: false }), params)).status).toBe(403);
    expect(mocks.guard).toHaveBeenCalledWith("admin", "target", { is_admin: false });
  });
  it.each([{ plan: "pro" }, { is_banned: true }, { is_banned: false }])("rejects %j so ban/plan use the atomic RPC routes", async (body) => {
    expect((await PUT(put(body), params)).status).toBe(400);
    expect(mocks.guard).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("uses a projection that excludes password_hash", async () => {
    const selections: string[] = [];
    mocks.from.mockImplementation((table: string) => ({ select: (columns: string) => {
      selections.push(columns); if (table === "users") return { eq: () => ({ single: async () => ({ data: { id: "target", email: "user@example.com" }, error: null }) }) };
      if (table === "subscriptions") return { eq: () => ({ eq: () => ({ limit: () => ({ single: async () => ({ data: null }) }) }) }) };
      return { eq: async () => ({ data: [], count: 0 }) };
    } }));
    const response = await GET(new NextRequest("https://example.com/api/users/target"), params);
    expect(response.status).toBe(200); expect(selections[0]).not.toContain("password_hash"); expect(await response.text()).not.toContain("password_hash");
  });
});

function read() {
  return GET(new NextRequest("https://example.com/api/users/target"), params);
}

function defer<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("GET user detail query dependency and contract", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.admin.mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } });
  });

  it("starts all three dependent reads together only after the profile exists", async () => {
    const user = defer<{ data: { id: string }; error: null }>();
    const subscription = defer<{ data: { plan: string; status: string; amount_monthly: number } }>();
    const count = defer<{ count: number }>();
    const usage = defer<{ data: { formula_id: string }[] }>();
    const ownerFilters: string[] = [];
    const activeFilter = vi.fn();
    mocks.from.mockImplementation((table: string) => ({
      select: (columns: string) => ({
        eq: (field: string, id: string) => {
          ownerFilters.push(`${table}.${field}=${id}`);
          if (table === "users") return { single: () => user.promise };
          if (table === "subscriptions") return {
            eq: (key: string, value: string) => {
              activeFilter(key, value);
              return { limit: () => ({ single: () => subscription.promise }) };
            },
          };
          return columns === "*" ? count.promise : usage.promise;
        },
      }),
    }));

    const request = read();
    try {
      await vi.waitFor(() => expect(ownerFilters).toEqual(["users.id=target"]));
      user.resolve({ data: { id: "target" }, error: null });
      await vi.waitFor(() => expect(ownerFilters).toEqual([
        "users.id=target", "subscriptions.user_id=target",
        "formula_usage.user_id=target", "formula_usage.user_id=target",
      ]), { timeout: 350 });
      expect(activeFilter).toHaveBeenCalledWith("status", "active");
    } finally {
      user.resolve({ data: { id: "target" }, error: null });
      subscription.resolve({ data: { plan: "monthly", status: "active", amount_monthly: 9 } });
      count.resolve({ count: 7 });
      usage.resolve({ data: [{ formula_id: "a" }, { formula_id: "b" }, { formula_id: "a" }] });
    }

    const response = await request;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: { id: "target", subscription: { plan: "monthly", status: "active", amount_monthly: 9 },
        totalCalculations: 7, topFormula: { id: "a", count: 2 }, recentSessions: [] },
    });
  });

  it("does not touch the database when the admin gate denies the request", async () => {
    mocks.admin.mockResolvedValue({ ok: false, failure: { status: 403, message: "Forbidden" } });
    expect((await read()).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("does not query related tables if the target profile lookup fails", async () => {
    mocks.from.mockReturnValue({ select: () => ({ eq: () => ({
      single: async () => ({ data: null, error: { message: "Profile unavailable" } }),
    }) }) });
    expect((await read()).status).toBe(500);
    expect(mocks.from.mock.calls).toEqual([["users"]]);
  });
});

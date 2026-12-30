import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ update: vi.fn(), audit: vi.fn(), from: vi.fn(), guard: vi.fn() }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: vi.fn().mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } }) }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock("@/lib/admin/audit", () => ({ withAuditLog: mocks.audit }));
vi.mock("@/lib/admin/user-guard", () => ({ assertAdminMutationAllowed: mocks.guard }));
import { PUT } from "./route";

function put(body: unknown) {
  return new NextRequest("https://example.com/api/users/target", { method: "PUT", body: JSON.stringify(body) });
}

describe("administrator profile changes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.audit.mockImplementation(async (_entry, effect) => effect());
    mocks.guard.mockResolvedValue(undefined);
    mocks.update.mockReturnValue({ eq: () => ({ select: () => ({ single: async () => ({ data: { id: "target" }, error: null }) }) }) });
    mocks.from.mockReturnValue({ update: mocks.update });
  });

  it("updates name and is_admin without treating the last administrator as removed", async () => {
    const response = await PUT(put({ name: "Updated", is_admin: true }), { params: Promise.resolve({ id: "target" }) });
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ name: "Updated", is_admin: true });
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ adminUserId: "admin" }), expect.any(Function));
  });

  it.each([{ plan: "pro" }, { is_banned: true }, { is_banned: false }, { name: "Updated", plan: "pro" }])(
    "rejects non-atomic ban/plan fields %j before any write",
    async (body) => {
      const response = await PUT(put(body), { params: Promise.resolve({ id: "target" }) });
      expect(response.status).toBe(400);
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );

  it.each(["", "   "])("rejects blank name %j before any write", async (name) => {
    const response = await PUT(put({ name }), { params: Promise.resolve({ id: "target" }) });
    expect(response.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("trims a valid name before persisting", async () => {
    const response = await PUT(put({ name: "  Ada  " }), { params: Promise.resolve({ id: "target" }) });
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ name: "Ada" });
  });

  it("keeps accepting null name for existing nullable contract", async () => {
    const response = await PUT(put({ name: null }), { params: Promise.resolve({ id: "target" }) });
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ name: null });
  });
});

import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ claim: vi.fn(), impersonateUser: vi.fn() }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: vi.fn().mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } }) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { impersonateUser: mocks.impersonateUser } } }));
vi.mock("@/lib/session-cookie", () => ({
  getAdminBackupCookieName: () => "calc.admin-backup",
  getSessionCookieName: () => "next-auth.session-token",
}));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: (table: string) => {
  if (table === "admin_audit_log") return { insert: mocks.claim };
  return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: "target", email: "target@example.com", name: "Target" }, error: null }) }) }) };
} }) }));
import { POST } from "./route";

describe("impersonation audit and cookie pinning", () => {
  it("does not set a session cookie if the audit claim fails", async () => {
    mocks.claim.mockReturnValueOnce({ select: () => ({ single: async () => ({ data: null, error: { message: "audit unavailable" } }) }) });
    const response = await POST(new NextRequest("https://example.com/api/users/target/impersonate", { method: "POST" }), { params: Promise.resolve({ id: "target" }) });
    expect(response.status).toBe(500);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(mocks.claim).toHaveBeenCalledWith(expect.objectContaining({ admin_user_id: "admin", action: "impersonate_user" }));
    expect(mocks.impersonateUser).not.toHaveBeenCalled();
  });

  it("pins the better-auth session cookie to the 15-minute impersonation TTL", async () => {
    mocks.claim.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: "audit-1" }, error: null }) }) });
    mocks.impersonateUser.mockResolvedValue({
      headers: new Headers({
        "set-cookie": "next-auth.session-token=imp.sig; Path=/; HttpOnly; Max-Age=3600",
      }),
      response: { session: { token: "imp" }, user: { id: "target" } },
    });

    const response = await POST(
      new NextRequest("https://example.com/api/users/target/impersonate", {
        method: "POST",
        headers: { cookie: "next-auth.session-token=admin.sig" },
      }),
      { params: Promise.resolve({ id: "target" }) }
    );

    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    const sessionCookie = cookies.find((cookie) => cookie.startsWith("next-auth.session-token="));
    expect(sessionCookie).toContain("Max-Age=900");
    expect(cookies.some((cookie) => cookie.startsWith("calc.admin-backup="))).toBe(true);
  });
});

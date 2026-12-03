import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { APIError } from "better-auth/api";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  stopImpersonating: vi.fn(),
  isSessionValid: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession, stopImpersonating: mocks.stopImpersonating } },
}));

vi.mock("@/lib/admin/session-store", () => ({
  isSessionValid: mocks.isSessionValid,
}));

vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from }),
}));

vi.mock("@/lib/session-cookie", () => ({
  getAdminBackupCookieName: () => "calc.admin-backup",
  getSessionCookieName: () => "next-auth.session-token",
}));

import { DELETE } from "./route";

const ADMIN_SESSION_CREATED_AT = new Date("2026-12-03T12:00:00.123Z");
const SESSION_COOKIE = "next-auth.session-token";

describe("DELETE /api/users/[id]/impersonate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({
      session: { impersonatedBy: null, createdAt: ADMIN_SESSION_CREATED_AT },
      user: { id: "admin-1" },
    });
    mocks.stopImpersonating.mockResolvedValue({
      headers: new Headers({ "set-cookie": `${SESSION_COOKIE}=fresh.admin; Path=/; HttpOnly; Max-Age=3600` }),
    });
    mocks.isSessionValid.mockResolvedValue(true);
    mocks.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: vi.fn().mockResolvedValue({
            data: { id: "admin-1", is_admin: true, is_banned: false },
            error: null,
          }),
        }),
      }),
    });
  });

  function deleteRequest(backup = "backup-signed-cookie") {
    return new NextRequest("https://app.example/api/users/user-9/impersonate", {
      method: "DELETE",
      headers: { cookie: `calc.admin-backup=${backup}` },
    });
  }

  const setCookies = (response: Response) => response.headers.getSetCookie();

  it("rejects a revoked backup admin session with 401 when isSessionValid returns false", async () => {
    mocks.isSessionValid.mockResolvedValue(false);

    const res = await DELETE(deleteRequest());

    expect(res.status).toBe(401);
    expect((await res.json()).success).toBe(false);
    expect(mocks.isSessionValid).toHaveBeenCalledWith("admin-1", ADMIN_SESSION_CREATED_AT);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.stopImpersonating).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when isSessionValid throws a database error", async () => {
    mocks.isSessionValid.mockRejectedValue(new Error("db connection failed"));

    const res = await DELETE(deleteRequest());

    expect(res.status).toBe(503);
    expect(mocks.stopImpersonating).not.toHaveBeenCalled();
  });

  it("restores the admin session through better-auth and clears the backup cookie", async () => {
    const res = await DELETE(deleteRequest());

    expect(res.status).toBe(200);
    expect(mocks.stopImpersonating).toHaveBeenCalledWith(
      expect.objectContaining({ returnHeaders: true })
    );
    const cookies = setCookies(res);
    expect(cookies.some((cookie) => cookie.startsWith(`${SESSION_COOKIE}=backup-signed-cookie`))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith("calc.admin-backup=;"))).toBe(true);
  });

  it("rejects an admin who is themselves impersonating", async () => {
    mocks.getSession.mockResolvedValue({ session: { impersonatedBy: "admin-0" }, user: { id: "admin-1" } });

    const res = await DELETE(deleteRequest());

    expect(res.status).toBe(401);
    expect(mocks.stopImpersonating).not.toHaveBeenCalled();
  });

  it("refuses to restore when the impersonation itself is gone", async () => {
    mocks.stopImpersonating.mockRejectedValue(new APIError("FORBIDDEN", { message: "You are not impersonating anyone" }));

    const res = await DELETE(deleteRequest());

    expect(res.status).toBe(401);
    expect(setCookies(res).some((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`))).toBe(false);
  });

  it("returns 401 when no backup cookie is present", async () => {
    const res = await DELETE(
      new NextRequest("https://app.example/api/users/user-9/impersonate", { method: "DELETE" })
    );

    expect(res.status).toBe(401);
    expect(mocks.stopImpersonating).not.toHaveBeenCalled();
  });
});

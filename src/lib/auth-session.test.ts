import { describe, expect, it, vi, beforeEach } from "vitest";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("./auth", () => ({ auth: { api: { getSession } } }));

import { getSessionFromRequest, getSessionFromCookies } from "./auth-session";

describe("session read helpers", () => {
  const createdAt = new Date("2026-12-03T12:00:00.123Z");
  beforeEach(() => getSession.mockReset());

  it("returns null when better-auth has no session", async () => {
    getSession.mockResolvedValue(null);
    expect(await getSessionFromRequest(new Request("http://x/"))).toBeNull();
  });

  it("maps to the app shape including impersonation and flags", async () => {
    getSession.mockResolvedValue({
      session: { impersonatedBy: "admin1", createdAt },
      user: { id: "u1", name: "Ada", email: "a@b.c", impersonatedBy: "admin1", isAdmin: true, plan: "pro", banned: false },
    });
    expect(await getSessionFromRequest(new Request("http://x/"))).toEqual({
      createdAt,
      user: { id: "u1", name: "Ada", email: "a@b.c", impersonatedBy: "admin1", isAdmin: true, plan: "pro", isBanned: false },
    });
  });

  it("forwards the cookie header and treats a null cookie as signed out", async () => {
    getSession.mockResolvedValue(null);
    expect(await getSessionFromCookies(null)).toBeNull();
    expect(getSession).not.toHaveBeenCalled();

    getSession.mockResolvedValue({ session: { createdAt: createdAt.toISOString() }, user: { id: "u1", name: null, email: "a@b.c", banned: false } });
    const result = await getSessionFromCookies("next-auth.session-token=abc");
    expect(result?.createdAt).toEqual(createdAt);
    expect(result?.user).toMatchObject({ id: "u1", name: null, isAdmin: false, isBanned: false });
    const headers = getSession.mock.calls[0][0].headers as Headers;
    expect(headers.get("cookie")).toBe("next-auth.session-token=abc");
  });
});

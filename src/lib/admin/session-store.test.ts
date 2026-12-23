import { describe, expect, it, vi, beforeEach } from "vitest";
import { isSessionValid, revokeAllUserSessions } from "./session-store";
import { getSupabaseAdmin } from "@/lib/supabase-client";

vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: vi.fn(),
}));

const { revokeUserSessions } = vi.hoisted(() => ({ revokeUserSessions: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { revokeUserSessions } } }));

describe("isSessionValid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns true when no revocation record exists (PGRST116)", async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
    });
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabaseAdmin>);

    await expect(isSessionValid("user-1", new Date(1_000_000))).resolves.toBe(true);
  });

  it("returns false when token was issued before revocation", async () => {
    const single = vi.fn().mockResolvedValue({
      data: { revoked_at: new Date(2_000_000).toISOString() },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabaseAdmin>);

    await expect(isSessionValid("user-1", new Date(1_000_000))).resolves.toBe(false);
  });

  it("returns true when token was issued at or after revocation", async () => {
    const single = vi.fn().mockResolvedValue({
      data: { revoked_at: new Date(2_000_000).toISOString() },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabaseAdmin>);

    await expect(isSessionValid("user-1", new Date(2_000_001).toISOString())).resolves.toBe(true);
  });

  it("throws on non-PGRST116 query errors", async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "connection timeout", code: "ETIMEDOUT" },
    });
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabaseAdmin>);

    await expect(isSessionValid("user-1", new Date(1_000_000))).rejects.toThrow();
  });
});

describe("revokeAllUserSessions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("upserts only user_id and revoked_at without updated_at", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn().mockReturnValue({ upsert });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabaseAdmin>);
    revokeUserSessions.mockResolvedValue({ success: true });

    await revokeAllUserSessions("user-1");

    expect(from).toHaveBeenCalledWith("user_session_revocations");
    expect(upsert).toHaveBeenCalledTimes(1);
    const payload = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["revoked_at", "user_id"]);
    expect(payload).not.toHaveProperty("updated_at");
    expect(payload.user_id).toBe("user-1");
    expect(typeof payload.revoked_at).toBe("string");
  });

  it("deletes the live better-auth session rows", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from: () => ({ upsert }) } as unknown as ReturnType<typeof getSupabaseAdmin>);
    revokeUserSessions.mockResolvedValue({ success: true });

    await revokeAllUserSessions("user-1");

    expect(revokeUserSessions).toHaveBeenCalledWith({ body: { userId: "user-1" } });
  });

  it("forwards the authenticated admin headers to Better Auth revocation", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from: () => ({ upsert }) } as unknown as ReturnType<typeof getSupabaseAdmin>);
    revokeUserSessions.mockResolvedValue({ success: true });
    const headers = new Headers({ cookie: "better-auth.session_token=fixture" });
    await revokeAllUserSessions("user-1", headers);
    expect(revokeUserSessions).toHaveBeenCalledWith({ body: { userId: "user-1" }, headers });
  });

  it("fails the ban path rather than leaving a live session when deletion throws", async () => {
    revokeUserSessions.mockRejectedValue(new Error("db down"));

    await expect(revokeAllUserSessions("user-1")).rejects.toThrow("db down");
    expect(getSupabaseAdmin).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ audit: vi.fn(), restore: vi.fn(), select: vi.fn() }));
vi.mock("@/lib/admin/with-admin", () => ({
  withAdmin: async (_request: unknown, callback: (context: unknown) => Promise<Response>) => callback({
    admin: { id: "admin-1" }, audit: mocks.audit,
    supabase: { from: () => ({ update: () => ({ eq: () => ({ select: mocks.select }) }) }) },
  }),
}));
vi.mock("@/lib/admin/session-store", () => ({ restoreUserSessions: mocks.restore }));
import { POST } from "./route";

describe("POST /api/users/[id]/unban", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.restore.mockResolvedValue(undefined);
    mocks.audit.mockImplementation(async (_entry: unknown, effect: () => Promise<unknown>) => effect());
    mocks.select.mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: "user-9", is_banned: false }, error: null }) });
  });

  it("accepts the dashboard empty POST body and restores the target", async () => {
    const request = new NextRequest("https://app.example/api/users/user-9/unban", { method: "POST" });
    const response = await POST(request, { params: Promise.resolve({ id: "user-9" }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { id: "user-9", is_banned: false } });
    expect(mocks.audit).toHaveBeenCalledWith({ action: "unban_user", targetType: "user", targetId: "user-9" }, expect.any(Function));
    expect(mocks.restore).toHaveBeenCalledWith("user-9");
    expect(mocks.select).toHaveBeenCalledWith(expect.not.stringContaining("password_hash"));
  });
});

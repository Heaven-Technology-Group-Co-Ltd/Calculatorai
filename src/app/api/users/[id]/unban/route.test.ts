import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/admin/with-admin", () => ({
  withAdmin: async (_request: unknown, callback: (context: unknown) => Promise<Response>) => {
    try {
      return await callback({
    admin: { id: "admin-1" },
        supabase: { rpc: mocks.rpc },
      });
    } catch (error) {
      return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "failed" }, { status: 500 });
    }
  },
}));

import { POST } from "./route";

describe("POST /api/users/[id]/unban", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: { id: "user-9", is_banned: false }, error: null });
  });

  it("accepts the dashboard empty POST body and unban via the atomic RPC", async () => {
    const request = new NextRequest("https://app.example/api/users/user-9/unban", { method: "POST" });
    const response = await POST(request, { params: Promise.resolve({ id: "user-9" }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { id: "user-9", is_banned: false } });
    expect(mocks.rpc).toHaveBeenCalledWith("admin_unban_user", { p_admin_id: "admin-1", p_target: "user-9" });
  });

  it("fails the request when the atomic unban rolls back", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "audit write failed" } });
    const request = new NextRequest("https://app.example/api/users/user-9/unban", { method: "POST" });
    expect((await POST(request, { params: Promise.resolve({ id: "user-9" }) })).status).toBe(500);
  });
});

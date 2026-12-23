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

function planRequest(body: unknown) {
  return new NextRequest("https://app.example/api/users/user-9/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/users/[id]/plan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: { plan: "pro" }, error: null });
  });

  it("changes plan and active subscription through the atomic RPC with the server price", async () => {
    const res = await POST(planRequest({ plan: "pro" }), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { plan: "pro" } });
    expect(mocks.rpc).toHaveBeenCalledWith("admin_change_plan", {
      p_admin_id: "admin-1",
      p_target: "user-9",
      p_plan: "pro",
      p_amount_monthly: 1200,
    });
  });

  it("fails the request when the plan transaction rolls back", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "subscription write failed" } });
    const res = await POST(planRequest({ plan: "pro" }), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(500);
  });

  it("rejects plans outside the admin-assignable list before any RPC", async () => {
    const res = await POST(planRequest({ plan: "lifetime" }), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api-response";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  guard: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: mocks.gate }));
vi.mock("@/lib/admin/user-guard", () => ({ assertAdminMutationAllowed: mocks.guard }));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ rpc: mocks.rpc }),
}));

import { POST } from "./route";

function banRequest() {
  return new NextRequest("https://app.example/api/users/user-9/ban", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "abuse" }),
  });
}

describe("POST /api/users/[id]/ban", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.gate.mockResolvedValue({ ok: true, user: {
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      is_admin: true,
    } });
    mocks.guard.mockResolvedValue(undefined);
    mocks.rpc.mockResolvedValue({ data: { id: "user-9", is_banned: true }, error: null });
  });

  it("bans through the atomic RPC with the admin, target and reason", async () => {
    const res = await POST(banRequest(), { params: Promise.resolve({ id: "user-9" }) });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toEqual({ id: "user-9", is_banned: true });
    expect(mocks.rpc).toHaveBeenCalledWith("admin_ban_user", {
      p_admin_id: "admin-1",
      p_target: "user-9",
      p_reason: "abuse",
    });
  });

  it("rejects self-ban and the last active administrator before any write", async () => {
    mocks.guard.mockRejectedValueOnce(ApiError.forbidden("Cannot ban or demote your own administrator account"))
      .mockRejectedValueOnce(ApiError.forbidden("Refusing to ban or demote the last active administrator"));
    expect((await POST(banRequest(), { params: Promise.resolve({ id: "user-9" }) })).status).toBe(403);
    expect((await POST(banRequest(), { params: Promise.resolve({ id: "user-9" }) })).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("fails the request when the atomic mutation rolls back", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "audit write failed" } });
    const res = await POST(banRequest(), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(500);
  });

  it("rejects invalid ban reasons without calling the RPC", async () => {
    const request = new NextRequest("https://app.example/api/users/user-9/ban", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "x".repeat(9999) }),
    });
    expect((await POST(request, { params: Promise.resolve({ id: "user-9" }) })).status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

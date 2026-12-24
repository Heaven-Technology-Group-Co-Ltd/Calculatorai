import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), setMaintenance: vi.fn(), readMaintenanceState: vi.fn() }));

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
vi.mock("@/lib/admin/state", () => ({
  setMaintenance: mocks.setMaintenance,
  readMaintenanceState: mocks.readMaintenanceState,
}));

import { POST } from "./route";

function settingsRequest(body: unknown) {
  return new NextRequest("https://app.example/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockImplementation(async (_name: string, args: { p_entries: Record<string, string>[] }) => ({
      data: args.p_entries.map((entry) => ({ ...entry, updated_by: "admin-1" })),
      error: null,
    }));
  });

  it("saves a dashboard batch in one atomic RPC call", async () => {
    const res = await POST(settingsRequest({
      entries: [
        { key: "site_name", value: "New Name" },
        { key: "description", value: "New description" },
      ],
    }));
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("admin_save_settings", {
      p_admin_id: "admin-1",
      p_entries: [
        { key: "site_name", value: "New Name" },
        { key: "description", value: "New description" },
      ],
    });
  });

  it("keeps single key/value writes compatible", async () => {
    const res = await POST(settingsRequest({ key: "maintenance_mode", value: "true", message: "Upgrading" }));
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("admin_save_settings", {
      p_admin_id: "admin-1",
      p_entries: [{ key: "maintenance_mode", value: "true" }],
    });
    expect(mocks.setMaintenance).toHaveBeenCalledWith(true, "Upgrading");
  });

  it("does not update maintenance state when the atomic save fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "audit write failed" } });
    const res = await POST(settingsRequest({ key: "maintenance_mode", value: "true" }));
    expect(res.status).toBe(500);
    expect(mocks.setMaintenance).not.toHaveBeenCalled();
  });

  it("rejects duplicate keys in a batch before any RPC", async () => {
    const res = await POST(settingsRequest({
      entries: [
        { key: "site_name", value: "A" },
        { key: "site_name", value: "B" },
      ],
    }));
    expect(res.status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  maintenance: vi.fn(),
  quota: vi.fn(),
  from: vi.fn(),
  sendEmail: vi.fn(),
  existing: { value: null as null | { id: string; email_verified: boolean } },
  inserts: [] as { table: string; values: Record<string, unknown> }[],
  deletes: [] as string[],
  accountFails: { value: false },
}));
vi.mock("@/lib/admin/state", () => ({ readMaintenanceState: mocks.maintenance }));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimitStrict: mocks.quota }));
vi.mock("@/lib/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "hashed" } }));
import { POST } from "./route";

function request(password: string) { return new NextRequest("https://example.com/api/auth/register", { method: "POST", body: JSON.stringify({ email: "user@example.com", password, name: "User" }) }); }

function tokenChain() {
  return {
    eq: () => tokenChain(),
    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
  };
}

describe("registration security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.maintenance.mockResolvedValue({ maintenanceMode: false });
    mocks.quota.mockResolvedValue({ allowed: true });
    mocks.sendEmail.mockResolvedValue(undefined);
    mocks.existing.value = null;
    mocks.inserts.length = 0;
    mocks.deletes.length = 0;
    mocks.accountFails.value = false;
    mocks.from.mockImplementation((table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mocks.existing.value }) }) }),
      insert: (values: Record<string, unknown>) => {
        mocks.inserts.push({ table, values });
        const error = table === "accounts" && mocks.accountFails.value ? { message: "boom" } : null;
        return { error, select: () => ({ single: async () => ({ data: { id: "user-1" }, error }) }) };
      },
      delete: () => {
        mocks.deletes.push(table);
        return tokenChain();
      },
      upsert: async () => ({ error: null }),
    }));
  });
  it("rejects passwords exceeding 72 UTF-8 bytes", async () => {
    expect((await POST(request("ก".repeat(25)))).status).toBe(400);
    expect((await POST(request("x".repeat(73)))).status).toBe(400);
  });
  it("rejects passwords shorter than eight characters", async () => {
    expect((await POST(request("1234567"))).status).toBe(400);
  });
  it("rejects registration during maintenance", async () => {
    mocks.maintenance.mockResolvedValue({ maintenanceMode: true }); expect((await POST(request("longpassword"))).status).toBe(503);
  });
  it("returns 503 when the rate limiter is unavailable", async () => {
    mocks.quota.mockRejectedValueOnce(new Error("offline"));
    expect((await POST(request("longpassword"))).status).toBe(503);
  });
  it("sends the verification link through the email transport", async () => {
    expect((await POST(request("longpassword"))).status).toBe(200);
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: "user@example.com",
      subject: "Verify your email — Premium Math Calculator",
      html: expect.stringContaining("/verify?token="),
    }));
  });
  it("still succeeds when the email transport fails", async () => {
    mocks.sendEmail.mockRejectedValueOnce(new Error("Resend down"));
    expect((await POST(request("longpassword"))).status).toBe(200);
  });
  it("resends verification for an unverified existing account but not for a verified one", async () => {
    mocks.existing.value = { id: "u", email_verified: false };
    expect((await POST(request("longpassword"))).status).toBe(200);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    mocks.sendEmail.mockClear();
    mocks.existing.value = { id: "u", email_verified: true };
    expect((await POST(request("longpassword"))).status).toBe(200);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("creates the better-auth credential account alongside the user row", async () => {
    expect((await POST(request("longpassword"))).status).toBe(200);
    expect(mocks.inserts.find((entry) => entry.table === "users")?.values).toMatchObject({ email: "user@example.com", password_hash: "hashed" });
    expect(mocks.inserts.find((entry) => entry.table === "accounts")?.values).toEqual({
      type: "credential",
      provider: "credential",
      provider_account_id: "user-1",
      user_id: "user-1",
      password: "hashed",
    });
  });
  it("rolls the user row back and skips the email when the credential insert fails", async () => {
    mocks.accountFails.value = true;
    expect((await POST(request("longpassword"))).status).toBe(500);
    expect(mocks.deletes).toContain("users");
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});

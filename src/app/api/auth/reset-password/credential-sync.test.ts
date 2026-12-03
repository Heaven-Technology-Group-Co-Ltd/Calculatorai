import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  table: vi.fn(),
  rows: [] as { table: string; operation: "update" | "upsert"; values: Record<string, unknown>; options?: unknown }[],
}));

vi.mock("@/lib/rate-limit-policies", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  RATE_LIMIT_POLICIES: { RESET_PASSWORD_IP: { prefix: "reset:", limit: 5, windowSeconds: 900 } },
}));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.table }) }));

import { POST } from "./route";

function resetRequest() {
  return new NextRequest("https://example.com/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ email: "user@example.com", token: "token", password: "correct-horse-battery" }),
  });
}

describe("POST /api/auth/reset-password", () => {
  beforeEach(() => {
    mocks.rows.length = 0;
    mocks.table.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { identifier: "user@example.com", expires: new Date(Date.now() + 60_000).toISOString() }, error: null }) }),
          }),
        }),
      }),
      update: (values: Record<string, unknown>) => {
        mocks.rows.push({ table, operation: "update", values });
        return {
          eq: () => ({
            eq: () => ({ error: null }),
            select: () => ({ single: async () => ({ data: { id: "user-1" }, error: null }) }),
          }),
        };
      },
      delete: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }),
      upsert: async (values: unknown, options?: unknown) => {
        mocks.rows.push({ table, operation: "upsert", values: values as Record<string, unknown>, options });
        return { error: null };
      },
    }));
  });

  it("writes the new hash to users.password_hash", async () => {
    expect((await POST(resetRequest())).status).toBe(200);
    expect(mocks.rows.find((entry) => entry.table === "users")?.values).toMatchObject({ password_hash: expect.any(String) });
  });

  it("upserts the credential account so users without one can sign in", async () => {
    expect((await POST(resetRequest())).status).toBe(200);
    const credential = mocks.rows.find((entry) => entry.table === "accounts");
    expect(credential).toMatchObject({
      operation: "upsert",
      values: {
        type: "credential",
        provider: "credential",
        provider_account_id: "user-1",
        user_id: "user-1",
        password: expect.any(String),
      },
      options: { onConflict: "provider,provider_account_id" },
    });
    expect(credential?.values.password).toBe(mocks.rows.find((entry) => entry.table === "users")?.values.password_hash);
  });
});

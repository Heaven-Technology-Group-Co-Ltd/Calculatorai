import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ table: vi.fn() }));

vi.mock("@/lib/rate-limit-policies", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  RATE_LIMIT_POLICIES: { RESET_PASSWORD_IP: { prefix: "reset:", limit: 5, windowSeconds: 900 } },
}));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: () => ({ from: mocks.table }) }));

import { POST } from "./route";

function resetRequest(email = "user@example.com") {
  return new NextRequest("https://example.com/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ email, token: "token", password: "correct-horse-battery" }),
  });
}

describe("POST /api/auth/reset-password", () => {
  const updates: { table: string; values: Record<string, unknown> }[] = [];

  beforeEach(() => {
    updates.length = 0;
    mocks.table.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { identifier: "user@example.com", expires: new Date(Date.now() + 60_000).toISOString() }, error: null }) }),
          }),
        }),
      }),
      update: (values: Record<string, unknown>) => {
        updates.push({ table, values });
        return {
          eq: () => ({
            eq: () => ({ error: null }),
            select: () => ({ single: async () => ({ data: { id: "user-1" }, error: null }) }),
          }),
        };
      },
      delete: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }), then: undefined }), then: undefined }) }),
      upsert: async () => ({ error: null }),
    }));
  });

  it("writes the new hash to both users.password_hash and the credential account", async () => {
    const response = await POST(resetRequest());

    expect(response.status).toBe(200);
    const users = updates.find((entry) => entry.table === "users");
    const accounts = updates.find((entry) => entry.table === "accounts");
    expect(typeof users?.values.password_hash).toBe("string");
    expect(accounts?.values.password).toBe(users?.values.password_hash);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ table: vi.fn(), upserts: [] as { table: string; values: Record<string, unknown>; options?: unknown }[] }));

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
    mocks.upserts.length = 0;
    mocks.table.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { identifier: "user@example.com", expires: new Date(Date.now() + 60_000).toISOString() }, error: null }) }),
          }),
        }),
      }),
      update: () => ({
        eq: () => ({
          select: () => ({ single: async () => ({ data: { id: "user-1" }, error: null }) }),
        }),
      }),
      delete: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }),
      upsert: async (values: unknown, options?: unknown) => {
        mocks.upserts.push({ table, values: values as Record<string, unknown>, options });
        return { error: null };
      },
    }));
  });

  it("rejects passwords exceeding 72 UTF-8 bytes", async () => {
    const request = (password: string) =>
      new NextRequest("https://example.com/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ email: "user@example.com", token: "token", password }),
      });
    expect((await POST(request("ก".repeat(25)))).status).toBe(400);
    expect((await POST(request("x".repeat(73)))).status).toBe(400);
  });

  it("upserts the credential account so users without one can sign in", async () => {
    expect((await POST(resetRequest())).status).toBe(200);
    expect(mocks.upserts.find((entry) => entry.table === "accounts")).toEqual({
      table: "accounts",
      values: expect.objectContaining({
        type: "credential",
        provider: "credential",
        provider_account_id: "user-1",
        user_id: "user-1",
        password: expect.any(String),
      }),
      options: { onConflict: "provider,provider_account_id" },
    });
  });
});

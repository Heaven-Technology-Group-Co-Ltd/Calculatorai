import bcrypt from "bcryptjs";
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/rate-limit-policies", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  RATE_LIMIT_POLICIES: { RESET_PASSWORD_IP: {} },
}));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => {
        const filter = {
          eq: () => filter,
          maybeSingle: async () => ({
            data: { expires: new Date(Date.now() + 60_000).toISOString() },
            error: null,
          }),
        };
        return filter;
      },
    }),
    rpc,
  }),
}));

import { POST } from "./route";

describe("POST /api/auth/reset-password credential", () => {
  it("hands a Better Auth-compatible bcrypt hash, never the plaintext password, to the database", async () => {
    const password = "correct-horse-battery";
    rpc.mockResolvedValue({ data: true, error: null });
    const response = await POST(new NextRequest("https://example.com/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ email: "user@example.com", token: "token", password }),
    }));

    expect(response.status).toBe(200);
    const hash = rpc.mock.calls[0][1].p_password_hash as string;
    expect(hash).not.toBe(password);
    await expect(bcrypt.compare(password, hash)).resolves.toBe(true);
    await expect(bcrypt.compare("previous-password", hash)).resolves.toBe(false);
  });
});

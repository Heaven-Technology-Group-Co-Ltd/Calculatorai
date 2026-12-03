import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  rpc: vi.fn(),
  hash: vi.fn(),
}));

vi.mock("@/lib/rate-limit-policies", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  RATE_LIMIT_POLICIES: { RESET_PASSWORD_IP: { prefix: "reset:", limit: 5, windowSeconds: 900 } },
}));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("bcryptjs", () => ({ default: { hash: mocks.hash } }));

import { POST } from "./route";

function resetRequest(overrides: Record<string, string> = {}) {
  return new NextRequest("https://example.com/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({
      email: "User@Example.com",
      token: "token",
      password: "correct-horse-battery",
      ...overrides,
    }),
  });
}

describe("POST /api/auth/reset-password", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const query = { eq: mocks.eq, maybeSingle: mocks.maybeSingle };
    mocks.eq.mockReturnValue(query);
    mocks.select.mockReturnValue(query);
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.maybeSingle.mockResolvedValue({
      data: { expires: new Date(Date.now() + 60_000).toISOString() },
      error: null,
    });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.hash.mockResolvedValue("hashed-password");
  });

  it("rejects passwords exceeding 72 UTF-8 bytes before touching the database", async () => {
    expect((await POST(resetRequest({ password: "ก".repeat(25) }))).status).toBe(400);
    expect((await POST(resetRequest({ password: "x".repeat(73) }))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("uses one transaction for the normalized credential, token and session changes", async () => {
    expect((await POST(resetRequest())).status).toBe(200);
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith("verification_tokens");
    expect(mocks.eq).toHaveBeenCalledWith("type", "password_reset");
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("reset_password_and_revoke_sessions", {
      p_email: "user@example.com",
      p_token: "token",
      p_password_hash: "hashed-password",
    });
  });

  it("rejects an expired link without hashing or mutating", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { expires: new Date(Date.now() - 60_000).toISOString() },
      error: null,
    });
    expect((await POST(resetRequest())).status).toBe(400);
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects a duplicate use when the transactional check loses the race", async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });

    expect((await POST(resetRequest())).status).toBe(200);
    expect((await POST(resetRequest())).status).toBe(400);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("reports database failure without claiming the password was reset", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "test failure" } });
    const response = await POST(resetRequest());
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false });
  });
});

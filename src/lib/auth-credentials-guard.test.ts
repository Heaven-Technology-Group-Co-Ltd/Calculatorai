import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  consumePolicy: vi.fn(),
  single: vi.fn(),
}));

vi.mock("@/lib/rate-limit-policies", () => ({
  consumePolicy: mocks.consumePolicy,
  RATE_LIMIT_POLICIES: {
    LOGIN_IP: { prefix: "login:ip:", limit: 30, windowSeconds: 900, mode: "strict" },
    LOGIN_IP_ACCOUNT: { prefix: "login:ip-acct:", limit: 10, windowSeconds: 900, mode: "strict" },
  },
}));
vi.mock("@/lib/client-ip", () => ({ getClientIpFromHeaders: () => "10.0.0.1" }));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }) }) }),
}));

import { APIError } from "better-auth/api";
import { credentialSignInGuard } from "./auth-credentials-guard";

/** `hooks.before` returns an APIError to abort; the code lives in body.message. */
async function refusal(promise: Promise<unknown>): Promise<string> {
  const result = await promise;
  expect(result).toBeInstanceOf(APIError);
  return (result as APIError & { body?: { message?: string } }).body?.message ?? "";
}

const headers = new Headers({ "x-forwarded-for": "10.0.0.1" });

function signIn(email = "user@example.com", password = "secret") {
  return credentialSignInGuard({ path: "/sign-in/email", body: { email, password }, headers });
}

describe("credentialSignInGuard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumePolicy.mockResolvedValue({ allowed: true });
    mocks.single.mockResolvedValue({ data: { is_banned: false, email_verified: new Date().toISOString() }, error: null });
  });

  it("leaves every path other than email sign-in alone", async () => {
    const result = await credentialSignInGuard({ path: "/sign-in/social", body: { email: "a@b.c" }, headers });
    expect(result).toBe(true);
    expect(mocks.consumePolicy).not.toHaveBeenCalled();
  });

  it("rejects a banned user with USER_BANNED", async () => {
    mocks.single.mockResolvedValue({ data: { is_banned: true, email_verified: null }, error: null });
    expect(await refusal(signIn())).toBe("USER_BANNED");
  });

  it("rejects an unverified user with EMAIL_UNVERIFIED", async () => {
    mocks.single.mockResolvedValue({ data: { is_banned: false, email_verified: null }, error: null });
    expect(await refusal(signIn())).toBe("EMAIL_UNVERIFIED");
  });

  it("lets a verified, unbanned user through", async () => {
    await expect(signIn()).resolves.toBe(true);
  });

  it("enforces both login rate-limit policies", async () => {
    mocks.consumePolicy.mockResolvedValue({ allowed: false });
    expect(await refusal(signIn())).toMatch(/Too many login attempts/);
    expect(mocks.consumePolicy).toHaveBeenCalledTimes(2);
    expect(mocks.single).not.toHaveBeenCalled();
  });

  it("keeps the bcrypt timing equalizer on an unknown email", async () => {
    mocks.single.mockResolvedValue({ data: null, error: { code: "PGRST116", message: "no rows" } });
    const started = Date.now();
    await expect(signIn("ghost@example.com")).resolves.toBe(true);
    // A real cost-12 compare is tens of ms; skipping it would return in ~0.
    expect(Date.now() - started).toBeGreaterThan(10);
  }, 20_000);

  it("fails closed when the user lookup errors", async () => {
    mocks.single.mockResolvedValue({ data: null, error: { code: "ETIMEDOUT", message: "timeout" } });
    await expect(signIn()).rejects.toThrow(/temporarily unavailable/);
  });
});

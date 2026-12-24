import bcrypt from "bcryptjs";
import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  consumePolicy: vi.fn(),
  single: vi.fn(),
  accountSingle: vi.fn(),
  limit: vi.fn(),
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
  getSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => (table === "accounts"
          ? { eq: () => ({ single: mocks.accountSingle }) }
          : { single: mocks.single, limit: mocks.limit }),
      }),
    }),
  }),
}));

import { APIError } from "better-auth/api";
import { credentialSessionCreateGuard, credentialSignInGuard } from "./auth-credentials-guard";

/** The guard returns a refusal that the Better Auth middleware throws. */
async function refusal(promise: Promise<unknown>): Promise<string> {
  const result = await promise;
  expect(result).toBeInstanceOf(APIError);
  return (result as APIError & { body?: { message?: string } }).body?.message ?? "";
}

const headers = new Headers({ "x-forwarded-for": "10.0.0.1" });
const PASSWORD = "correct-horse";
let passwordHash = "";

function signIn(email = "user@example.com", password = PASSWORD) {
  return credentialSignInGuard({ path: "/sign-in/email", body: { email, password }, headers });
}

describe("credentialSignInGuard", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    passwordHash = await bcrypt.hash(PASSWORD, 4);
    mocks.consumePolicy.mockResolvedValue({ allowed: true });
    mocks.single.mockResolvedValue({
      data: { id: "u1", is_banned: false, email_verified: new Date().toISOString() },
      error: null,
    });
    mocks.accountSingle.mockResolvedValue({ data: { password: passwordHash }, error: null });
    mocks.limit.mockResolvedValue({ data: [{ is_banned: false, email_verified: new Date().toISOString() }], error: null });
  });

  it("leaves every path other than email sign-in alone", async () => {
    const result = await credentialSignInGuard({ path: "/sign-in/social", body: { email: "a@b.c" }, headers });
    expect(result).toBe(true);
    expect(mocks.consumePolicy).not.toHaveBeenCalled();
  });

  it("lets a verified, unbanned user through without reading the password hash", async () => {
    await expect(signIn()).resolves.toBe(true);
    expect(mocks.accountSingle).not.toHaveBeenCalled();
  });

  it.each([true, false])("falls through for a banned/unverified account regardless of password (banned=%s)", async (isBanned) => {
    mocks.single.mockResolvedValue({ data: { id: "u1", is_banned: isBanned, email_verified: null }, error: null });
    await expect(signIn()).resolves.toBe(true);
    await expect(signIn("user@example.com", "wrong-password")).resolves.toBe(true);
    expect(mocks.accountSingle).not.toHaveBeenCalled();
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

describe("credentialSessionCreateGuard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.limit.mockResolvedValue({ data: [{ is_banned: false, email_verified: new Date().toISOString() }], error: null });
  });

  it("leaves non sign-in session creation alone", async () => {
    await expect(credentialSessionCreateGuard({ userId: "u1" }, { path: "/sign-up/email" })).resolves.toBe(true);
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it("rejects a banned account with USER_BANNED at session creation", async () => {
    mocks.limit.mockResolvedValue({ data: [{ is_banned: true, email_verified: null }], error: null });
    await expect(credentialSessionCreateGuard({ userId: "u1" }, { path: "/sign-in/email" })).rejects.toMatchObject({ body: { message: "USER_BANNED" } });
  });

  it("rejects an unverified account with EMAIL_UNVERIFIED at session creation", async () => {
    mocks.limit.mockResolvedValue({ data: [{ is_banned: false, email_verified: null }], error: null });
    await expect(credentialSessionCreateGuard({ userId: "u1" }, { path: "/sign-in/email" })).rejects.toMatchObject({ body: { message: "EMAIL_UNVERIFIED" } });
  });

  it("lets a verified unbanned account create its session", async () => {
    await expect(credentialSessionCreateGuard({ userId: "u1" }, { path: "/sign-in/email" })).resolves.toBe(true);
  });
});

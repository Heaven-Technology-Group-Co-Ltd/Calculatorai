import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkAdminGate } from "./admin-gate";
import { customSessionPayload } from "../auth-config";
import { withAdminIdentity, isAdminIdentityRead } from "./session-scope";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), session: vi.fn(), limit: vi.fn(), single: vi.fn(), billing: vi.fn(),
}));
vi.mock("../supabase-client", () => ({
  getSupabaseAdmin: () => ({
    rpc: mocks.rpc, from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }) }),
  }),
}));
vi.mock("../auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("../rate-limiter", () => ({ checkRateLimitStrict: mocks.limit }));
vi.mock("../recurring-billing", () => ({
  recurringEnabled: () => true, readBilling: mocks.billing, effectivePlan: () => "pro",
}));

const id = "a135d926-af61-42c7-bb4b-ae34c9ec5058";
const user = { id, name: null, email: null, is_admin: true };
const snapshot = { ...user, is_banned: false, revoked_at: null };
const createdAt = new Date("2026-01-01T00:00:00.123Z");
const source = { user: { id, isAdmin: true }, session: { createdAt } };
const request = new NextRequest("https://local.invalid/api/stats");
const read = () => checkAdminGate(request, { rateLimitKey: "admin:fixture" });

beforeEach(() => {
  vi.stubEnv("P53_ADMIN_STATE_RPC", "true");
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.session.mockImplementation(() => customSessionPayload(source));
  mocks.rpc.mockResolvedValue({ data: snapshot, error: null });
  mocks.billing.mockResolvedValue({ active_plan: "pro" });
  mocks.single.mockResolvedValue({ data: { ...snapshot, plan: "pro", revoked_at: "2025-01-01Z" }, error: null });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("request-local admin identity and authorization", () => {
  it("uses only the session identity and projects a minimal admin principal", async () => {
    expect(await read()).toEqual({ ok: true, user });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("p53_admin_state", { p_user_id: id });
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.billing).not.toHaveBeenCalled();
  });

  it.each([
    [{ is_admin: false }, 403],
    [{ is_banned: true }, 401],
    [{ is_banned: true, is_admin: false }, 401],
    [{ revoked_at: "2026-01-01T00:00:00.124Z" }, 401],
    [{ revoked_at: "not-a-time" }, 503],
    [{ id: "c718bf20-ac98-4fc6-a253-96269bc33e57" }, 503],
    [{ is_banned: null }, 503],
    [{ is_admin: "true" }, 503],
    [{ revoked_at: undefined }, 503],
  ] as const)("rechecks %j immediately after success", async (patch, status) => {
    expect((await read()).ok).toBe(true);
    mocks.rpc.mockResolvedValueOnce({ data: { ...snapshot, ...patch }, error: null });
    expect(await read()).toMatchObject({ ok: false, failure: { status } });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.limit).toHaveBeenCalledTimes(2);
    expect(mocks.session).toHaveBeenCalledTimes(2);
  });

  it.each(["2026-01-01T07:00:00.123+07:00", "2026-01-01T00:00:00.122Z"])(
    "keeps the original inclusive session boundary at %s", async revoked_at => {
      mocks.rpc.mockResolvedValue({ data: { ...snapshot, revoked_at }, error: null });
      expect(await read()).toEqual({ ok: true, user });
    });

  it("denies deleted users and fails closed on dependency errors without retrying legacy reads", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: snapshot, error: { code: "PGRST202" } })
      .mockRejectedValueOnce(new Error("offline"));
    for (const status of [401, 503, 503]) {
      expect(await read()).toMatchObject({ ok: false, failure: { status } });
    }
    expect(mocks.single).not.toHaveBeenCalled();
  });

  it("checks strict rate limits before authentication", async () => {
    mocks.limit.mockResolvedValueOnce({ allowed: false }).mockRejectedValueOnce(new Error("offline"));
    for (const status of [429, 503]) expect(await read()).toMatchObject({ ok: false, failure: { status } });
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects missing, invalid and impersonated sessions before authorization", async () => {
    mocks.session.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("invalid"))
      .mockResolvedValueOnce({ ...source, session: { createdAt: "bad" } })
      .mockImplementationOnce(() => customSessionPayload({ ...source, session: { createdAt, impersonatedBy: id } }));
    for (const status of [401, 401, 401, 403]) expect(await read()).toMatchObject({ ok: false, failure: { status } });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(isAdminIdentityRead()).toBe(false);
  });

  it("keeps concurrent public session enrichment and never inherits admin claims", async () => {
    const [minimal, full] = await Promise.all([
      withAdminIdentity(async () => {
        await Promise.resolve();
        return customSessionPayload(source);
      }),
      customSessionPayload(source),
    ]);
    expect(minimal.user).toMatchObject({ isAdmin: false, plan: undefined, billingManaged: false });
    expect(full.user).toMatchObject({ isAdmin: true, plan: "pro", billingManaged: true });
    expect(mocks.billing).toHaveBeenCalledTimes(1);
    expect(isAdminIdentityRead()).toBe(false);
  });

  it("leaves the dashboard proxy and disabled API on legacy reads", async () => {
    expect((await checkAdminGate(request)).ok).toBe(true);
    vi.stubEnv("P53_ADMIN_STATE_RPC", "false");
    expect((await read()).ok).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.billing).toHaveBeenCalledTimes(2);
    expect(mocks.limit).toHaveBeenCalledTimes(1);
  });
});

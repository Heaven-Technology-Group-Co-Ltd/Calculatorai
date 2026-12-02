import { describe, expect, it, vi } from "vitest";

const { single } = vi.hoisted(() => ({ single: vi.fn() }));

vi.mock("./supabase-client", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ single }) }) }),
  }),
}));

import { customSessionPayload } from "./auth-config";

type CustomSessionFn = (input: {
  user: Record<string, unknown>;
  session: Record<string, unknown>;
}) => Promise<{ user: Record<string, unknown> }>;

const customSessionFn = customSessionPayload as unknown as CustomSessionFn;

describe("customSession payload", () => {
  it("adds isAdmin, plan, and impersonatedBy from the app-facing columns", async () => {
    single.mockResolvedValue({ data: { is_admin: true, plan: "pro" }, error: null });

    const result = await customSessionFn({
      user: { id: "u1", email: "a@b.c", role: "user" },
      session: { impersonatedBy: "admin1" },
    });

    expect(result.user).toMatchObject({ id: "u1", isAdmin: true, plan: "pro", impersonatedBy: "admin1" });
  });

  it("derives isAdmin from users.is_admin, not the plugin role", async () => {
    single.mockResolvedValue({ data: { is_admin: false, plan: null }, error: null });

    const result = await customSessionFn({
      user: { id: "u2", email: "a@b.c", role: "admin" },
      session: {},
    });

    expect(result.user.isAdmin).toBe(false);
    expect(result.user.plan).toBeUndefined();
    expect(result.user.impersonatedBy).toBeUndefined();
  });

  it("fails closed to a non-admin payload when the profile read fails", async () => {
    single.mockResolvedValue({ data: null, error: { message: "down" } });

    const result = await customSessionFn({ user: { id: "u3", email: "a@b.c" }, session: {} });

    expect(result.user.isAdmin).toBe(false);
  });
});

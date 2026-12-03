import { describe, it, expect, vi, beforeEach } from "vitest";

const rows: Record<string, unknown> = {};
const chain = {
  select: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  delete: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows.list ?? [], error: null }).then(resolve),
  single: vi.fn(async () => ({ data: rows.user ?? null, error: null })),
};

vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ from: () => chain }),
}));

import { supabaseAuthAdapter } from "./auth-adapter";

describe("supabaseAuthAdapter", () => {
  beforeEach(() => { rows.user = undefined; rows.list = undefined; vi.clearAllMocks(); });

  it("exposes the four better-auth models", () => {
    const adapter = supabaseAuthAdapter();
    expect(Object.keys(adapter)).toEqual(expect.arrayContaining(["user", "session", "account", "verification"]));
  });

  it("maps a legacy users row to the better-auth user shape", async () => {
    rows.user = { id: "u1", name: "Ada", email: "ada@example.com", email_verified: null, image: null };
    const adapter = supabaseAuthAdapter();
    const found = await adapter.findOne({ model: "user", where: [{ field: "email", value: "ada@example.com" }] });
    expect(found).toMatchObject({ id: "u1", name: "Ada", email: "ada@example.com", emailVerified: false });
  });

  it("loads the owner when Better Auth requests an account user join", async () => {
    rows.list = [{ id: "a1", provider: "google", provider_account_id: "g1", user_id: "u1" }];
    rows.user = { id: "u1", email: "ada@example.com", email_verified: null };
    const found = await supabaseAuthAdapter().findMany({ model: "account", where: [], join: { user: true } });
    expect(found).toMatchObject([{ id: "a1", userId: "u1", user: { id: "u1", email: "ada@example.com" } }]);
  });

  it("loads the owner for session lookup", async () => {
    chain.single.mockResolvedValueOnce({ data: { id: "s1", user_id: "u1", token: "token" }, error: null });
    chain.single.mockResolvedValueOnce({ data: { id: "u1", email: "ada@example.com" }, error: null });
    const found = await supabaseAuthAdapter().findOne({ model: "session", where: [], join: { user: true } });
    expect(found).toMatchObject({ id: "s1", user: { id: "u1" } });
  });

  it("loads linked accounts when requested for a user", async () => {
    rows.user = { id: "u1", email: "ada@example.com" };
    rows.list = [{ id: "a1", provider: "google", provider_account_id: "g1", user_id: "u1" }];
    const found = await supabaseAuthAdapter().findOne({ model: "user", where: [], join: { account: true } });
    expect(found).toMatchObject({ id: "u1", account: [{ id: "a1", userId: "u1" }] });
  });

  it("maps session loginMethod to login_method on create and read", async () => {
    chain.single.mockResolvedValueOnce({
      data: { id: "s1", user_id: "u1", token: "tok", login_method: "google" },
      error: null,
    });
    const created = await supabaseAuthAdapter().create({
      model: "session",
      data: { userId: "u1", token: "tok", loginMethod: "google" },
    });
    expect(chain.insert).toHaveBeenCalledWith({
      user_id: "u1",
      token: "tok",
      login_method: "google",
    });
    expect(created).toMatchObject({ id: "s1", userId: "u1", token: "tok", loginMethod: "google" });
  });
});

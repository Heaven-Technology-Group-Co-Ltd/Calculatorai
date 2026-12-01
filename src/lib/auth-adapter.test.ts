import { describe, it, expect, vi, beforeEach } from "vitest";

const rows: Record<string, unknown> = {};
const chain = {
  select: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  delete: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  single: vi.fn(async () => ({ data: rows.user ?? null, error: null })),
};

vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({ from: () => chain }),
}));

import { supabaseAuthAdapter } from "./auth-adapter";

describe("supabaseAuthAdapter", () => {
  beforeEach(() => { rows.user = undefined; vi.clearAllMocks(); });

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
});

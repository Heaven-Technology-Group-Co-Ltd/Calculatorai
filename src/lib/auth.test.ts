import { describe, expect, it, vi } from "vitest";

const { betterAuth } = vi.hoisted(() => ({ betterAuth: vi.fn(() => ({ api: { getSession: vi.fn() } })) }));
vi.mock("better-auth", () => ({ betterAuth }));
vi.mock("better-auth/plugins", () => ({ admin: vi.fn(() => ({ id: "admin" })), customSession: vi.fn(() => ({ id: "custom-session" })) }));
vi.mock("better-auth/api", () => ({ APIError: class APIError extends Error {} }));
vi.mock("./auth-adapter", () => ({ supabaseAuthAdapter: () => ({ id: "stub" }) }));

import { auth } from "./auth";

type AuthOptions = {
  account: { storeStateStrategy: string };
  session: { expiresIn: number; updateAge: number; cookieCache: { enabled: boolean } };
  advanced: { cookies: { session_token: { name: string; attributes: Record<string, unknown> } } };
};
const options = (betterAuth as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0] as AuthOptions;

describe("auth config", () => {
  it("keeps OAuth state in a protected cookie without the legacy verification table", () => {
    expect(options.account.storeStateStrategy).toBe("cookie");
  });
  it("exposes the better-auth API surface callers rely on", () => {
    expect(auth).toBeTruthy();
    expect(typeof auth.api.getSession).toBe("function");
  });

  it("keeps the 60-minute absolute, non-sliding session", () => {
    expect(options.session.expiresIn).toBe(3600);
    expect(options.session.updateAge).toBe(3600);
    expect(options.session.cookieCache.enabled).toBe(false);
  });

  it("keeps the session cookie name and hardens its attributes", () => {
    const { name, attributes } = options.advanced.cookies.session_token;
    expect(name).toMatch(/next-auth\.session-token$/);
    expect(attributes).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
  });
});

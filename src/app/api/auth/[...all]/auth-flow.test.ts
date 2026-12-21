import { describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { admin, customSession } from "better-auth/plugins";
import bcrypt from "bcryptjs";
import { withAdminIdentity } from "@/lib/admin/session-scope";

/**
 * End-to-end auth flow over the better-auth HTTP handler.
 *
 * The shipped options are reused (60-minute absolute session, cookie name,
 * admin plugin, customSession payload, bcrypt hashing) minus the postgres table
 * mapping: `database: null` installs better-auth's memory adapter, which
 * derives its tables from model names, so `users`/`ba_sessions` would address
 * tables it never created.
 *
 * `@/lib/auth` and the route module are not imported here: both boot the
 * module-level instance against the Supabase adapter, which this environment
 * cannot reach. `src/lib/auth.test.ts` covers that config, and the route is a
 * one-line `toNextJsHandler(auth)` re-export.
 */
vi.mock("@/lib/auth-adapter", () => ({ supabaseAuthAdapter: () => ({ id: "unused-in-flow-test" }) }));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { is_admin: false, plan: null, is_banned: false, email_verified: new Date().toISOString() },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/rate-limiter", () => ({
  checkRateLimitStrict: async () => ({ allowed: true, remaining: 1, retryAfter: 0 }),
}));
const { credentialSignInMiddleware } = await import("@/lib/auth-credentials-guard");
const { customSessionPayload } = await import("@/lib/auth-config");
const { getSessionCookieName } = await import("@/lib/session-cookie");
const { toNextJsHandler } = await import("better-auth/next-js");

const APP = "http://localhost:3000";
const PASSWORD = "correct-horse-battery";

function createFlowAuth() {
  return betterAuth({
    baseURL: APP,
    secret: "flow-test-secret",
    database: null as unknown as undefined,
    hooks: { before: credentialSignInMiddleware },
    emailAndPassword: {
      enabled: true,
      password: {
        hash: (password) => bcrypt.hash(password, 4),
        verify: ({ hash, password }) => bcrypt.compare(password, hash),
      },
    },
    session: {
      expiresIn: 3600,
      updateAge: 3600,
      storeSessionInDatabase: true,
      cookieCache: { enabled: false },
    },
    advanced: {
      cookies: {
        session_token: {
          name: getSessionCookieName(),
          attributes: { httpOnly: true, secure: false, sameSite: "lax", path: "/" },
        },
      },
    },
    plugins: [
      admin({ defaultRole: "user", impersonationSessionDuration: 15 * 60 }),
      customSession(customSessionPayload),
    ],
  });
}

type FlowAuth = ReturnType<typeof createFlowAuth>;

type SessionResult = { user: { email?: string; isAdmin?: boolean }; session: { expiresAt: Date } } | null;

function request(path: string, body: unknown, cookie?: string): Request {
  return new Request(`${APP}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

function sessionCookieFrom(headers: Headers): string {
  return headers
    .getSetCookie()
    .filter((entry) => entry.includes("session-token=") && !entry.includes("Max-Age=0"))
    .map((entry) => entry.split(";")[0])
    .join("; ");
}

async function signUp(handler: ReturnType<typeof toNextJsHandler>, email: string): Promise<void> {
  const response = await handler.POST(request("/api/auth/sign-up/email", { email, password: PASSWORD, name: "Flow" }));
  expect(response.status).toBe(200);
}

async function readSession(auth: FlowAuth, cookie: string): Promise<SessionResult> {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return session as unknown as SessionResult;
}

describe("auth flow", () => {
  it("rejects an OAuth callback whose state does not match its encrypted cookie", async () => {
    const oauth = betterAuth({
      baseURL: APP,
      secret: "oauth-flow-test-secret-with-sufficient-length",
      account: { storeStateStrategy: "cookie" },
      socialProviders: { google: { clientId: "test-client", clientSecret: "test-secret" } },
    });
    const handler = toNextJsHandler(oauth);
    const start = await handler.POST(request("/api/auth/sign-in/social", { provider: "google", callbackURL: "/" }));
    expect(start.status).toBe(200);
    const cookies = start.headers.getSetCookie();
    const oauthCookie = cookies.find((entry) => entry.includes("oauth_state="));
    expect(oauthCookie).toContain("HttpOnly");
    const callback = await handler.GET(new Request(`${APP}/api/auth/callback/google?state=wrong&code=test`, {
      headers: { cookie: (oauthCookie ?? "").split(";")[0] },
    }));
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toContain("state_mismatch");
  });
  it("signs in, reads the session from the cookie, then signs out", async () => {
    const auth = createFlowAuth();
    const handler = toNextJsHandler(auth);
    const email = "flow-basic@example.com";
    await signUp(handler, email);

    const signIn = await handler.POST(request("/api/auth/sign-in/email", { email, password: PASSWORD }));
    expect(signIn.status).toBe(200);
    const cookie = sessionCookieFrom(signIn.headers);
    expect(cookie).toContain("session-token=");

    const session = await readSession(auth, cookie);
    expect(session?.user.email).toBe(email);
    expect(session?.user.isAdmin).toBe(false);
    const identity = () => withAdminIdentity(() => readSession(auth, cookie));
    expect((await identity())?.user.email).toBe(email);
    expect(await withAdminIdentity(() => readSession(auth, cookie + "x"))).toBeNull();

    const signOut = await handler.POST(request("/api/auth/sign-out", {}, cookie));
    expect(signOut.status).toBe(200);
    expect(await readSession(auth, cookie)).toBeNull();
    expect(await identity()).toBeNull();
  });

  it("rejects the wrong password without issuing a session", async () => {
    const auth = createFlowAuth();
    const handler = toNextJsHandler(auth);
    const email = "flow-wrong@example.com";
    await signUp(handler, email);

    const signIn = await handler.POST(request("/api/auth/sign-in/email", { email, password: "not-the-password" }));

    expect(signIn.status).toBe(401);
    expect(sessionCookieFrom(signIn.headers)).toBe("");
  });

  it("answers the session endpoint for an unauthenticated caller", async () => {
    const response = await toNextJsHandler(createFlowAuth()).GET(new Request(`${APP}/api/auth/get-session`));

    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("issues an absolute 60-minute session that does not slide", async () => {
    const auth = createFlowAuth();
    const handler = toNextJsHandler(auth);
    const email = "flow-ttl@example.com";
    await signUp(handler, email);

    const signIn = await handler.POST(request("/api/auth/sign-in/email", { email, password: PASSWORD }));
    const cookie = sessionCookieFrom(signIn.headers);
    const session = await readSession(auth, cookie);
    const expiresAt = new Date((session as unknown as { session: { expiresAt: Date } }).session.expiresAt).getTime();
    const lifetime = expiresAt - Date.now();

    expect(lifetime).toBeLessThanOrEqual(3600 * 1000);
    expect(lifetime).toBeGreaterThan(3500 * 1000);

    // Reading the session must not extend it.
    const reread = await readSession(auth, cookie);
    const rereadExpiry = new Date((reread as unknown as { session: { expiresAt: Date } }).session.expiresAt).getTime();
    expect(rereadExpiry).toBe(expiresAt);
  });
});

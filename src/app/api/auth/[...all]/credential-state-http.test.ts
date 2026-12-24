import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const origin = "https://login.example.invalid";
const email = "member@example.invalid";
const userId = "07100000-0000-4000-8000-000000000001";
const goodPassword = "test-only-password";
const hashPromise = import("bcryptjs").then(({ default: bcrypt }) => bcrypt.hash(goodPassword, 4));
const unexpected: string[] = [];
const sessionsCreated: string[] = [];
const state = { banned: false, verified: true };
let passwordHash = "";

function unexpectedOperation(reason: string): never {
  unexpected.push(reason);
  throw new Error(reason);
}

vi.stubEnv("BETTER_AUTH_URL", origin);
vi.stubEnv("BETTER_AUTH_SECRET", "fixture-only-better-auth-regression-test-key");
vi.stubEnv("TRUSTED_IP_HEADER", "cf-connecting-ip");
vi.stubEnv("SUPABASE_URL", "https://db.invalid");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
vi.stubGlobal("fetch", async (target: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(target instanceof Request ? target.url : target);
  if (url.origin !== "https://db.invalid") return unexpectedOperation("Unexpected external request");
  const method = init?.method ?? (target instanceof Request ? target.method : "GET");
  if (url.pathname === "/rest/v1/rpc/consume_rate_limit") {
    return Response.json([{ allowed: true, current_count: 1, reset_at: "2099-01-01T00:00:00Z" }]);
  }
  if (url.pathname === "/rest/v1/users" && method === "GET") {
    const select = url.searchParams.get("select") ?? "";
    const byEmail = url.searchParams.get("email") === "eq." + email;
    const byId = url.searchParams.get("id") === "eq." + userId;
    if (select === "email_verified,is_banned") {
      const row = { email_verified: state.verified ? "2026-01-01T00:00:00.000Z" : null, is_banned: state.banned };
      if (byId) return Response.json([row]);
      if (byEmail) return Response.json(row);
      return unexpectedOperation("users state lookup " + url.search);
    }
    if (select === "*" && (byEmail || byId)) {
      return Response.json({
        id: userId, name: "Member", email, emailVerified: "2026-01-01T00:00:00.000Z", image: null,
        role: "user", banned: state.banned, banReason: null, banExpires: null,
        createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      });
    }
    return unexpectedOperation("users " + url.search);
  }
  if (url.pathname === "/rest/v1/accounts" && method === "GET") {
    if (url.searchParams.get("user_id") !== "eq." + userId) return unexpectedOperation("accounts " + url.search);
    return Response.json([{
      id: "acc-1", type: "credential", provider: "credential", provider_account_id: userId,
      user_id: userId, password: passwordHash, access_token: null, refresh_token: null,
      id_token: null, scope: null, expires_at: null, token_type: null, session_state: null,
    }]);
  }
  if (url.pathname === "/rest/v1/ba_sessions" && method === "POST") {
    sessionsCreated.push("row");
    const row = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return Response.json({
      id: "07100000-0000-4000-8000-000000000099", token: row.token, user_id: row.user_id,
      expires_at: row.expires_at, ip_address: row.ip_address, user_agent: row.user_agent,
      impersonated_by: null, created_at: row.created_at, updated_at: row.updated_at,
    });
  }
  return unexpectedOperation(method + " " + url.pathname + url.search);
});

const { POST } = await import("./route");
beforeEach(async () => {
  unexpected.length = 0;
  passwordHash = await hashPromise;
  state.banned = false;
  state.verified = true;
  sessionsCreated.length = 0;
});

afterEach(() => {
  expect(unexpected).toEqual([]);
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function signIn(password: string) {
  const headers = new Headers({ origin, "content-type": "application/json", "cf-connecting-ip": "192.0.2.7" });
  const reply = await POST(new Request(origin + "/api/auth/sign-in/email", {
    method: "POST", headers, body: JSON.stringify({ email, password }),
  }));
  return { status: reply.status, cookie: reply.headers.get("set-cookie"), body: await reply.json() };
}

describe("sign-in account state is revealed only after password verification", () => {
  it("signs in a verified, unbanned member with the right password", { timeout: 20000 }, async () => {
    const reply = await signIn(goodPassword);
    expect(reply.status).toBe(200);
    expect(reply.cookie).toBeTruthy();
  });

  it.each([true, false])("wrong password on banned=%s verified=false is generic 401 and sets no cookie", { timeout: 20000 }, async (banned) => {
    state.banned = banned;
    state.verified = false;
    const reply = await signIn("wrong-password");
    expect(reply.status).toBe(401);
    expect(reply.body).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
    expect(reply.cookie).toBeNull();
  });

  it("rejects a banned member with 403 USER_BANNED after the right password, no session cookie", { timeout: 20000 }, async () => {
    state.banned = true;
    const reply = await signIn(goodPassword);
    expect(reply.status).toBe(403);
    expect(reply.body).toMatchObject({ message: "USER_BANNED" });
    expect(reply.cookie).toBeNull();
    expect(sessionsCreated).toEqual([]);
  });

  it("rejects an unverified member with 403 EMAIL_UNVERIFIED after the right password, no session cookie", { timeout: 20000 }, async () => {
    state.verified = false;
    const reply = await signIn(goodPassword);
    expect(reply.status).toBe(403);
    expect(reply.body).toMatchObject({ message: "EMAIL_UNVERIFIED" });
    expect(reply.cookie).toBeNull();
  });
});

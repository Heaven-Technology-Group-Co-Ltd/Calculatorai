import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const origin = "https://login.example.invalid";
const email = "member@example.invalid";
const credentials = { email, password: "test-only-password" };
const lookup = vi.fn();
const limit = vi.fn();
const unexpected: string[] = [];

function unexpectedOperation(reason: string): never {
  unexpected.push(reason);
  throw new Error(reason);
}

function noUser(): Response {
  return Response.json({ code: "PGRST116" }, { status: 406 });
}

vi.stubEnv("BETTER_AUTH_URL", origin);
vi.stubEnv("BETTER_AUTH_SECRET", "fixture-only-better-auth-regression-test-key");
vi.stubEnv("TRUSTED_IP_HEADER", "cf-connecting-ip");
vi.stubEnv("SUPABASE_URL", "https://db.invalid");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
vi.stubGlobal("fetch", async (target: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(target instanceof Request ? target.url : target);
  if (url.origin !== "https://db.invalid") return unexpectedOperation("Unexpected external request");
  if (url.pathname === "/rest/v1/rpc/consume_rate_limit") {
    return Response.json([{ allowed: limit(), current_count: 1, reset_at: "2099-01-01T00:00:00Z" }]);
  }
  if (url.pathname !== "/rest/v1/users") return unexpectedOperation(url.pathname);
  const method = init?.method ?? (target instanceof Request ? target.method : "GET");
  if (method !== "GET") return unexpectedOperation(method);
  if (url.searchParams.get("select") === "*") return noUser();
  return lookup(url.searchParams.get("select"), url.searchParams.get("email"));
});

const { POST, GET } = await import("./route");

beforeEach(() => {
  unexpected.length = 0;
  lookup.mockReset().mockImplementation(noUser);
  limit.mockReset().mockReturnValue(true);
});

afterEach(() => {
  expect(unexpected).toEqual([]);
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function refused(status: number, body: unknown = credentials, ip = true) {
  const headers = new Headers({ origin, "content-type": "application/json" });
  if (ip) headers.set("cf-connecting-ip", "192.0.2.7");
  const reply = await POST(new Request(origin + "/api/auth/sign-in/email", {
    method: "POST", headers, body: JSON.stringify(body),
  }));
  expect(reply.status).toBe(status);
  expect(reply.headers.get("set-cookie")).toBeNull();
  return reply.json();
}

describe("credential rejection at the Next HTTP boundary", () => {
  it.each([
    [false, false, "EMAIL_UNVERIFIED"],
    [false, null, "EMAIL_UNVERIFIED"],
    [true, true, "USER_BANNED"],
    [true, false, "USER_BANNED"],
  ] as const)("ban=%s verified=%s returns 403 and %s", async (banned, verified, message) => {
    lookup.mockImplementation(() => Response.json({ is_banned: banned, email_verified: verified }));
    expect(await refused(403)).toMatchObject({ message });
    expect(limit).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("email_verified,is_banned", "eq." + email);
  });

  it.each([[false, true], [true, false], [false, false]])(
    "account allowed=%s, IP allowed=%s returns 429 before lookup", async (account, ip) => {
      limit.mockReturnValueOnce(account).mockReturnValueOnce(ip);
      expect(await refused(429)).toMatchObject({ message: "Too many login attempts. Please try again later." });
      expect(limit).toHaveBeenCalledTimes(2);
      expect(lookup).not.toHaveBeenCalled();
    });

  it("checks the account limit without a trusted IP", async () => {
    limit.mockReturnValue(false);
    await refused(429, credentials, false);
    expect(limit).toHaveBeenCalledTimes(1);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("fails closed on user lookup errors", async () => {
    lookup.mockImplementation(() => Response.json({ code: "XX000" }, { status: 500 }));
    expect(await refused(503)).toMatchObject({ message: "Sign-in is temporarily unavailable" });
  });

  it("preserves the generic credential response for unknown users", async () => {
    expect(await refused(401)).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it.each([{ email }, { password: credentials.password }, {}])("leaves missing fields to validation %j", async body => {
    await refused(400, body);
    expect(lookup).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });

  it("does not apply credential checks to an anonymous session read", async () => {
    const reply = await GET(new Request(origin + "/api/auth/get-session"));
    expect(reply.status).toBe(200);
    expect(await reply.json()).toBeNull();
    expect(limit).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });
});

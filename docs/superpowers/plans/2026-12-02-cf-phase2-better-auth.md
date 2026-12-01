# Cloudflare Phase 2 — `next-auth` v4 → `better-auth` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `next-auth` v4 with `better-auth` 1.7.x while preserving the credentials/Google login, the 60-minute session lifetime, the admin gate, ban/unban, session revocation, and impersonation semantics exactly.

**Architecture:** better-auth core + admin plugin backed by Supabase, with real session rows in a new `ba_sessions` table (no stateless cookie cache). A custom adapter maps better-auth models onto the existing `users`/`accounts` tables; the credentials password bridge is a one-time migration copying `users.password_hash` into `accounts.password`. All app-side session reads funnel through two helpers, so every route keeps its current contract.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Supabase Postgres (`@supabase/supabase-js`), `better-auth` 1.7.x, `bcryptjs`, vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-02-cf-phase2-better-auth-design.md`

## Global Constraints

- Session lifetime: **absolute 60 minutes** (`expiresIn: 3600`, `updateAge: 3600`). Not sliding.
- Cookie name from `getSessionCookieName()` — `next-auth.session-token` / `__Secure-next-auth.session-token`. Unchanged.
- Cookie attributes: `httpOnly: true`, `secure` in production, `sameSite: "lax"`, `path: "/"`.
- Impersonation TTL: **15 minutes** (`impersonationSessionDuration: 15 * 60`).
- Impersonated sessions **must** be rejected (403) by the admin gate before any role read.
- `users.is_admin` and `users.is_banned` remain the app-facing source of truth.
- Migrations are additive only; no `DROP`, no destructive `UPDATE`.
- No `next-auth` / `next-auth/react` / `next-auth/jwt` imports anywhere in `src/` at the end.
- Gates: `pnpm test` (vitest), `pnpm type-check` (tsc), `pnpm lint` all green.

## Review Focus

| Failure mode | Expected behaviour | Test owner |
|---|---|---|
| Impersonated session calls `/api/admin/*` or `/dashboard` | 403 "Admin privileges disabled during impersonation" | Task 7 |
| Banned user issues a request on a live session | 401 within one request; session row gone | Task 8 |
| Admin revokes a user's sessions | 401 on the immediately next request, not at natural expiry | Task 8 |
| Forged/tampered session cookie | 401; never falls back to a permissive path | Task 3, Task 7 |
| Existing user with an old bcrypt row logs in | Succeeds with the same password | Task 5, Task 12 |

---

### Task 1: Add better-auth dependency and remove next-auth imports from types

**Files:**
- Modify: `package.json`
- Test: (none — dependency change)

**Interfaces:**
- Produces: `better-auth@^1.7.29` available to all later tasks.

- [ ] **Step 1: Install better-auth**

```bash
pnpm add better-auth@^1.7.29
```

- [ ] **Step 2: Verify the version**

Run: `node -e "console.log(require('better-auth/package.json').version)"`
Expected: prints `1.7.x`.

- [ ] **Step 3: Commit**

```bash
git add package.json pnpm-lock.yaml
git commit -m "chore(deps): add better-auth for auth migration"
```

---

### Task 2: Database migration — better-auth columns, ba_sessions, password bridge

**Files:**
- Create: `supabase/migrations/011_better_auth.sql`
- Test: `supabase/migrations/011_better_auth.sql` (verified by running against a staging DB; no unit test)

**Interfaces:**
- Produces: `users.role`, `users.banned`, `users.ban_reason`, `users.ban_expires`, table `ba_sessions`, `accounts.password`, trigger `sync_user_flags`.

- [ ] **Step 1: Write the migration**

```sql
-- 011_better_auth.sql — Cloudflare Phase 2 (BR-2). Additive only.
-- Run AFTER 010 in the Supabase SQL Editor.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS role        TEXT NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS banned      BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ban_reason  TEXT,
  ADD COLUMN IF NOT EXISTS ban_expires TIMESTAMPTZ;

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS password TEXT;

CREATE TABLE IF NOT EXISTS public.ba_sessions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  token           TEXT NOT NULL UNIQUE,
  user_id         UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at      TIMESTAMPTZ NOT NULL,
  ip_address      TEXT,
  user_agent      TEXT,
  impersonated_by UUID REFERENCES public.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ba_sessions_user_id ON public.ba_sessions(user_id);

-- Backfill mirrors from the app-facing columns.
UPDATE public.users SET role = 'admin'   WHERE is_admin = TRUE  AND role   <> 'admin';
UPDATE public.users SET banned = TRUE    WHERE is_banned = TRUE AND banned = FALSE;

-- One-time password bridge: bcrypt hash moves into the credential account row.
INSERT INTO public.accounts (type, provider, provider_account_id, user_id, password)
SELECT 'credential', 'credential', u.id::text, u.id, u.password_hash
  FROM public.users u
 WHERE u.password_hash IS NOT NULL
ON CONFLICT (provider, provider_account_id) DO NOTHING;

-- Bidirectional flag sync. is_admin/is_banned stay the app-facing source of truth.
CREATE OR REPLACE FUNCTION public.sync_user_flags() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.role   := CASE WHEN NEW.is_admin  THEN 'admin' ELSE 'user' END;
    NEW.banned := COALESCE(NEW.is_banned, FALSE);
    RETURN NEW;
  END IF;
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    NEW.role := CASE WHEN NEW.is_admin THEN 'admin' ELSE 'user' END;
  ELSIF NEW.role IS DISTINCT FROM OLD.role AND NEW.role IN ('admin','user') THEN
    NEW.is_admin := (NEW.role = 'admin');
  END IF;
  IF NEW.is_banned IS DISTINCT FROM OLD.is_banned THEN
    NEW.banned := NEW.is_banned;
  ELSIF NEW.banned IS DISTINCT FROM OLD.banned THEN
    NEW.is_banned := NEW.banned;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_sync_flags ON public.users;
CREATE TRIGGER users_sync_flags
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_user_flags();

ALTER TABLE public.ba_sessions ENABLE ROW LEVEL SECURITY;
```

- [ ] **Step 2: Confirm column names against the real schema before running**

Run: `grep -n "password_hash\|is_admin\|is_banned" supabase/migrations/001_initial_schema.sql`
Expected: the three columns exist; `accounts` has no `password` column (added here).

- [ ] **Step 3: Apply on staging and verify**

Run in Supabase SQL editor (staging project):
```sql
SELECT count(*) FROM public.ba_sessions;                       -- 0
SELECT count(*) FROM public.accounts WHERE provider='credential'; -- == users with password_hash
SELECT count(*) FROM public.users WHERE is_admin AND role <> 'admin'; -- 0
```
Expected: all as commented.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/011_better_auth.sql
git commit -m "feat(db): add better-auth columns, ba_sessions, and password bridge"
```

---

### Task 3: Custom Supabase adapter

**Files:**
- Create: `src/lib/auth-adapter.ts`
- Test: `src/lib/auth-adapter.test.ts`

**Interfaces:**
- Produces: `supabaseAuthAdapter(): Adapter` — a better-auth `Adapter` (object form with `{ user, session, account, verification }` model handlers). Uses `getSupabaseAdmin()`.

- [ ] **Step 1: Read the adapter interface from the installed package**

Run: `grep -n "export.*Adapter\b" node_modules/better-auth/dist/*.d.ts | head`
Expected: an `Adapter` type exported; note the exact model-method names required (`create`, `findOne`, `findMany`, `update`, `delete`, `count` etc.) for the installed 1.7.x. **Do not transcribe from memory** — copy the required method set from these types.

- [ ] **Step 2: Write the failing test**

```ts
// src/lib/auth-adapter.test.ts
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
```

- [ ] **Step 3: Run it and watch it fail**

Run: `pnpm vitest run src/lib/auth-adapter.test.ts`
Expected: FAIL — cannot find module `./auth-adapter`.

- [ ] **Step 4: Implement `supabaseAuthAdapter()` in `src/lib/auth-adapter.ts`**

Implement against the exact `Adapter` type from Step 1. Required mapping rules:
- `user` model → `public.users`; `emailVerified` maps from `email_verified` (TIMESTAMPTZ → boolean: non-null = true); writes set `email_verified` to `NOW()`/null.
- `session` model → `public.ba_sessions`; `userId`↔`user_id`, `expiresAt`↔`expires_at`, `ipAddress`↔`ip_address`, `userAgent`↔`user_agent`, `impersonatedBy`↔`impersonated_by`.
- `account` model → `public.accounts`; include `password` column.
- `verification` model → `public.verification_tokens`; `identifier`, `value`↔`token`, `expiresAt`↔`expires`.
- Returns `false` from `findOne` when no row, per better-auth contract.

- [ ] **Step 5: Run the test**

Run: `pnpm vitest run src/lib/auth-adapter.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/auth-adapter.ts src/lib/auth-adapter.test.ts
git commit -m "feat(auth): add Supabase adapter for better-auth models"
```

---

### Task 4: better-auth server instance

**Files:**
- Create: `src/lib/auth.ts`
- Create: `src/app/api/auth/[...all]/route.ts`
- Test: `src/lib/auth.test.ts`

**Interfaces:**
- Consumes: `supabaseAuthAdapter` (Task 3), `getSessionCookieName` (`src/lib/session-cookie.ts`).
- Produces: `export const auth = betterAuth({...})` with `auth.api.getSession`, `auth.api.impersonateUser`, `auth.api.stopImpersonating`, `auth.api.banUser`, `auth.api.unbanUser`, `auth.api.revokeUserSessions`, `auth.api.listUserSessions`, `auth.api.setRole`.

- [ ] **Step 1: Write the config**

```ts
// src/lib/auth.ts
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";
import bcrypt from "bcryptjs";
import { supabaseAuthAdapter } from "./auth-adapter";
import { getSessionCookieName } from "./session-cookie";

const isProd = process.env.NODE_ENV === "production";

export const auth = betterAuth({
  baseURL: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
  database: supabaseAuthAdapter(),
  emailAndPassword: {
    enabled: true,
    password: { hash: (p) => bcrypt.hash(p, 12), verify: ({ hash, password }) => bcrypt.compare(password, hash) },
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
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
        attributes: { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" },
      },
    },
  },
  plugins: [admin({ defaultRole: "user", impersonationSessionDuration: 15 * 60 })],
  user: { modelName: "users", fields: { name: "name" } },
  session: { modelName: "ba_sessions", fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", impersonatedBy: "impersonated_by" } },
  account: { modelName: "accounts" },
  verification: { modelName: "verification_tokens" },
});
```

- [ ] **Step 2: Wire the route handler**

```ts
// src/app/api/auth/[...all]/route.ts
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

export const { GET, POST } = toNextJsHandler(auth);
```

- [ ] **Step 3: Write the test**

```ts
// src/lib/auth.test.ts
import { describe, it, expect, vi } from "vitest";
vi.mock("./auth-adapter", () => ({ supabaseAuthAdapter: () => ({}) }));

import { auth } from "./auth";

describe("auth config", () => {
  it("builds without a database connection", () => {
    expect(auth).toBeTruthy();
    expect(typeof auth.api.getSession).toBe("function");
  });
  it("keeps the session cookie name", async () => {
    const ctx = await auth.$context;
    expect(ctx.options.advanced?.cookies?.session_token?.name).toBe("next-auth.session-token");
  });
});
```

- [ ] **Step 4: Run the test**

Run: `pnpm vitest run src/lib/auth.test.ts`
Expected: PASS (2 tests). If the test-environment cookie name differs (NODE_ENV), assert against `getSessionCookieName()` instead of the literal.

- [ ] **Step 5: Commit**

```bash
git add src/lib/auth.ts src/lib/auth.test.ts "src/app/api/auth/[...all]/route.ts"
git commit -m "feat(auth): add better-auth server instance and route handler"
```

---

### Task 5: Session read helpers

**Files:**
- Create: `src/lib/auth-session.ts`
- Test: `src/lib/auth-session.test.ts`

**Interfaces:**
- Consumes: `auth.api.getSession` (Task 4).
- Produces:
  - `type AppSession = { user: { id: string; name: string | null; email: string; impersonatedBy?: string; isAdmin: boolean; plan?: string; isBanned: boolean } } | null`
  - `getSessionFromRequest(request: Request): Promise<AppSession>`
  - `getSessionFromCookies(cookieHeader: string | null): Promise<AppSession>`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/auth-session.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const getSession = vi.fn();
vi.mock("./auth", () => ({ auth: { api: { getSession } } }));

import { getSessionFromRequest } from "./auth-session";

describe("getSessionFromRequest", () => {
  beforeEach(() => getSession.mockReset());

  it("returns null when better-auth has no session", async () => {
    getSession.mockResolvedValue(null);
    expect(await getSessionFromRequest(new Request("http://x/"))).toBeNull();
  });

  it("maps to the app shape including impersonation and flags", async () => {
    getSession.mockResolvedValue({
      session: { impersonatedBy: "admin1" },
      user: { id: "u1", name: "Ada", email: "a@b.c", role: "admin", banned: false },
    });
    expect(await getSessionFromRequest(new Request("http://x/"))).toEqual({
      user: { id: "u1", name: "Ada", email: "a@b.c", impersonatedBy: "admin1", isAdmin: true, plan: undefined, isBanned: false },
    });
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm vitest run src/lib/auth-session.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/auth-session.ts`**

`getSessionFromRequest` converts `request.headers` to a `Headers` object and calls `auth.api.getSession({ headers })`. `getSessionFromCookies` builds `new Headers({ cookie })` and delegates. Both map `role === "admin"` → `isAdmin` and `banned` → `isBanned`. `impersonatedBy` comes from `session.impersonatedBy`.

- [ ] **Step 4: Run the test**

Run: `pnpm vitest run src/lib/auth-session.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/auth-session.ts src/lib/auth-session.test.ts
git commit -m "feat(auth): add session read helpers over better-auth"
```

---

### Task 6: Retarget the five `getServerSession` routes

**Files:**
- Modify: `src/app/api/history/route.ts`, `src/app/api/history/[id]/route.ts`, `src/app/api/payments/create-checkout-session/route.ts`, `src/app/api/payments/status/route.ts`
- Test: same four `*.test.ts` files

**Interfaces:**
- Consumes: `getSessionFromRequest` (Task 5).
- Produces: unchanged route behaviour — the tests must still assert the same status codes.

- [ ] **Step 1: Rewrite the four tests' mocks**

In each test, replace `vi.mock("next-auth", ...)` and `vi.mock("@/lib/auth-options", ...)` with:
```ts
vi.mock("@/lib/auth-session", () => ({ getSessionFromRequest: mocks.session }));
```
Keep every existing assertion unchanged — only the mock seam moves.

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/app/api/history src/app/api/payments`
Expected: FAIL — routes still import `next-auth`.

- [ ] **Step 3: Edit the four routes**

Replace `import { getServerSession } from "next-auth"; import { authOptions } from "@/lib/auth-options";` and `const session = await getServerSession(authOptions);` with `import { getSessionFromRequest } from "@/lib/auth-session";` and `const session = await getSessionFromRequest(request);`. Each route already receives `request`; where it currently doesn't use it, rename the unused param.

- [ ] **Step 4: Run the tests**

Run: `pnpm vitest run src/app/api/history src/app/api/payments`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/history src/app/api/payments
git commit -m "refactor(auth): read sessions via auth-session in history and payments"
```

---

### Task 7: Admin gate on better-auth (impersonation + forged cookie)

**Files:**
- Modify: `src/lib/admin/admin-gate.ts`
- Test: `src/lib/admin/admin-gate.test.ts`

**Interfaces:**
- Consumes: `getSessionFromRequest` (Task 5), `isSessionValid`/`revokeAllUserSessions` (kept in `session-store.ts`).
- Produces: `checkAdminGate` unchanged signature; `AdminGateResult` unchanged.

- [ ] **Step 1: Rewrite the test mocks and add the security cases**

Replace `vi.mock("next-auth/jwt", ...)` with `vi.mock("@/lib/auth-session", () => ({ getSessionFromRequest: mocks.getSession }))`. Keep every existing case. Add:

```ts
it("rejects an impersonation session before reading role", async () => {
  mocks.getSession.mockResolvedValue({ user: { id: "u1", email: "e", isAdmin: true, isBanned: false, impersonatedBy: "admin1" } });
  const result = await checkAdminGate(req);
  expect(result).toEqual({ ok: false, failure: expect.objectContaining({ kind: "forbidden", status: 403 }) });
});

it("rejects a tampered cookie when better-auth returns no session", async () => {
  mocks.getSession.mockResolvedValue(null);
  const result = await checkAdminGate(req);
  expect(result).toEqual({ ok: false, failure: expect.objectContaining({ status: 401 }) });
});
```

- [ ] **Step 2: Run to see failures**

Run: `pnpm vitest run src/lib/admin/admin-gate.test.ts`
Expected: FAIL.

- [ ] **Step 3: Replace the token read in the gate**

In `checkAdminGate`, swap `getToken(...)` for `const session = await getSessionFromRequest(request)`. Order of checks is fixed and security-critical:
1. rate limit (unchanged)
2. `if (!session?.user) → 401`
3. `if (session.user.impersonatedBy) → 403 "Admin privileges disabled during impersonation"`
4. `isSessionValid(...)` on `session.user.id` (pass the session's issued-at if available; else `0` and rely on the row) → 401 if revoked
5. DB read of `is_admin`/`is_banned` for `session.user.id` → 503 on error, 401 if banned, 403 if not admin

Note: better-auth session rows already encode expiry; the `isSessionValid` call is retained for the revocation table (Task 8 keeps it as a compat wrapper).

- [ ] **Step 4: Run the test**

Run: `pnpm vitest run src/lib/admin/admin-gate.test.ts`
Expected: PASS (all original + 2 new cases).

- [ ] **Step 5: Commit**

```bash
git add src/lib/admin/admin-gate.ts src/lib/admin/admin-gate.test.ts
git commit -m "refactor(auth): admin gate reads better-auth sessions"
```

---

### Task 8: Revoke & ban semantics

**Files:**
- Modify: `src/lib/admin/session-store.ts` (thin wrapper), `src/app/api/users/[id]/ban/route.ts`, `src/app/api/users/[id]/unban/route.ts`, `src/app/api/users/[id]/sessions/route.ts`, `src/app/api/auth/reset-password/route.ts`
- Test: `src/lib/admin/session-store.test.ts`, `src/app/api/users/[id]/ban/route.test.ts`

**Interfaces:**
- Consumes: `auth.api.revokeUserSessions`, `auth.api.banUser`, `auth.api.unbanUser` (Task 4).
- Produces: `revokeAllUserSessions(userId: string): Promise<void>` (same signature); `isSessionValid(userId, iat)` retained.

- [ ] **Step 1: Write the failing ban test**

```ts
it("bans the user and deletes their live sessions", async () => {
  mocks.revokeUserSessions.mockResolvedValue({ status: true });
  await POST(banRequest("u1"));
  expect(mocks.revokeUserSessions).toHaveBeenCalledWith({ body: { userId: "u1" } });
});
```

- [ ] **Step 2: Run it**

Run: `pnpm vitest run "src/app/api/users/[id]/ban/route.test.ts"`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `session-store.ts`: `revokeAllUserSessions` body becomes `await auth.api.revokeUserSessions({ body: { userId } })`. Keep writing `user_session_revocations.revoked_at` afterwards (compat). `isSessionValid` unchanged.
- `ban/route.ts`: after the `is_banned = true` write, call `revokeAllUserSessions(id)`; the ban must fail the request (500) if revocation throws, so a ban never returns 200 with a live session.
- `unban/route.ts`: unchanged except it must not resurrect sessions (nothing to do — deleted rows stay deleted).
- `sessions/route.ts`: list from `ba_sessions` via `auth.api.listUserSessions`; revoke-one via `auth.api.revokeUserSession`.

- [ ] **Step 4: Run the tests**

Run: `pnpm vitest run src/lib/admin/session-store.test.ts "src/app/api/users/[id]"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/admin/session-store.ts src/app/api/users "src/app/api/auth/reset-password/route.ts"
git commit -m "feat(auth): real session revocation on ban and revoke routes"
```

---

### Task 9: Impersonation via the admin plugin

**Files:**
- Modify: `src/app/api/users/[id]/impersonate/route.ts`
- Test: `src/app/api/users/[id]/impersonate/route.test.ts`, `post.test.ts`

**Interfaces:**
- Consumes: `auth.api.impersonateUser`, `auth.api.stopImpersonating` (Task 4), `getAdminBackupCookieName`/`getSessionCookieName`.
- Produces: POST/DELETE unchanged HTTP contract.

- [ ] **Step 1: Rewrite the tests' mocks**

Replace `vi.mock("next-auth/jwt", ...)` with mocks for `@/lib/auth` exposing `impersonateUser`/`stopImpersonating`, and assert the backup cookie is set/restored as before. Keep the existing assertions on status/body and on `403` when impersonated.

- [ ] **Step 2: Run them**

Run: `pnpm vitest run "src/app/api/users/[id]/impersonate"`
Expected: FAIL.

- [ ] **Step 3: Implement**

- POST: call `auth.api.impersonateUser({ body: { userId: targetUserId }, headers: request.headers, returnHeaders: true })`; take its `Set-Cookie` and write it onto the response **in place of** minting a token manually. Stash the admin's original cookie in `getAdminBackupCookieName()` as today. Keep the audit wrapper and the 15-minute max-age.
- DELETE: call `auth.api.stopImpersonating({ headers, returnHeaders: true })`, restore the backup cookie, delete the backup cookie. Keep the existing guards (backup exists, not itself impersonated, passes `isSessionValid`).
- Bump the admin-restore `maxAge: 30 * 60` → `60 * 60` to match the new session TTL.

- [ ] **Step 4: Run the tests**

Run: `pnpm vitest run "src/app/api/users/[id]/impersonate"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/users/[id]/impersonate"
git commit -m "feat(auth): impersonation through better-auth admin plugin"
```

---

### Task 10: Credentials login parity (banned / unverified errors)

**Files:**
- Modify: `src/lib/auth.ts`
- Test: `src/lib/auth.test.ts`

**Interfaces:**
- Consumes: `auth` (Task 4).
- Produces: sign-in rejects with the same client-visible codes the UI already maps.

- [ ] **Step 1: Write the failing test**

```ts
it("refuses credentials sign-in for a banned user", async () => {
  // mock the adapter to return a banned user and verify the thrown code
  await expect(signInCredentials({ email: "b@b.c", password: "x" })).rejects.toThrow(/BANNED/);
});
it("refuses credentials sign-in for an unverified user", async () => {
  await expect(signInCredentials({ email: "u@b.c", password: "x" })).rejects.toThrow(/UNVERIFIED/);
});
```

- [ ] **Step 2: Run to fail**

Run: `pnpm vitest run src/lib/auth.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the pre-check hook**

Add to `auth`: a `databaseHooks.user.…`/`hooks` that, on credential sign-in, reads `users.is_banned`/`email_verified` and throws `APIError("USER_BANNED", …)` or `APIError("EMAIL_UNVERIFIED", …)`. Keep the bcrypt timing-equalizer behaviour on unknown email (compare against a dummy hash) so enumeration timing is preserved.

- [ ] **Step 4: Run the tests**

Run: `pnpm vitest run src/lib/auth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/auth.ts src/lib/auth.test.ts
git commit -m "feat(auth): preserve banned/unverified login errors"
```

---

### Task 11: Client — auth-client, SessionProvider, useSession call sites

**Files:**
- Create: `src/lib/auth-client.ts`
- Modify: `src/lib/SessionProvider.tsx`, `src/app/layout.tsx`, `src/components/{AppShell,AuthButton,Sidebar,SplashGate}.tsx`, `src/components/dashboard/{DashboardShell}.tsx`, `src/components/dashboard/modals/UserDetailModal.tsx`, `src/components/login/LoginClient.tsx`, `src/components/signup/SignUpClient.tsx`, `src/hooks/useHistory.ts`
- Test: `src/components/login/LoginClient.test.tsx` (existing)

**Interfaces:**
- Produces: `authClient` with `useSession`, `signIn.email`, `signIn.social`, `signOut`, `admin.impersonateUser`, `admin.stopImpersonating`.

- [ ] **Step 1: Create the client**

```ts
// src/lib/auth-client.ts
"use client";
import { createAuthClient } from "better-auth/react";
import { adminClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({ plugins: [adminClient()] });
```

- [ ] **Step 2: Drop the provider wrapper**

`src/lib/SessionProvider.tsx`: keep `usePageView()`, return `<>{children}</>` (or inline `usePageView` into `layout.tsx` and delete the file). `src/app/layout.tsx` drops the `<SessionProvider>` wrapper accordingly.

- [ ] **Step 3: Replace `useSession` and `signIn`/`signOut`**

In each listed component: `const { data: session } = authClient.useSession();`; login → `await authClient.signIn.email({ email, password })`; Google → `authClient.signIn.social({ provider: "google", callbackURL: "/" })`; logout → `authClient.signOut()`. **Preserve the existing error mapping** in `LoginClient`/`SignUpClient` (banned/unverified toast copy) — the better-auth error `code` replaces next-auth's thrown message; map `USER_BANNED`/`EMAIL_UNVERIFIED` to the same strings.

- [ ] **Step 4: Run the client tests and typecheck**

Run: `pnpm vitest run src/components/login src/components/signup; pnpm type-check`
Expected: PASS + tsc 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/auth-client.ts src/lib/SessionProvider.tsx src/app/layout.tsx src/components src/hooks/useHistory.ts
git commit -m "refactor(auth): client reads sessions via better-auth"
```

---

### Task 12: Session payload parity (`isAdmin`/`plan`/`impersonatedBy`)

**Files:**
- Modify: `src/lib/auth.ts`
- Test: `src/lib/auth.test.ts`

**Interfaces:**
- Produces: client-visible session user carries `isAdmin`, `plan`, `impersonatedBy`.

- [ ] **Step 1: Write the failing test**

```ts
it("adds isAdmin and plan to the session response", async () => {
  const session = await auth.api.getSession({ headers: authedHeaders() });
  expect(session?.user).toMatchObject({ isAdmin: expect.any(Boolean) });
});
```

- [ ] **Step 2: Run to fail**

Run: `pnpm vitest run src/lib/auth.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `customSession`**

Wrap with the `customSession` plugin: return `{ ...session, user: { ...session.user, isAdmin: role === "admin", plan, impersonatedBy: session.impersonatedBy } }`, reading `plan` from `users.plan`. Add `customSessionClient` to `auth-client.ts` so client types match. `isAdmin` derives from `role === "admin"` (which the trigger syncs from `is_admin`).

- [ ] **Step 4: Run the tests and verify**

Run: `pnpm vitest run src/lib/auth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/auth.ts src/lib/auth-client.ts src/lib/auth.test.ts
git commit -m "feat(auth): expose isAdmin, plan, and impersonatedBy on the session"
```

---

### Task 13: Remove `next-auth` and delete the old auth files

**Files:**
- Delete: `src/lib/auth-options.ts`, `src/lib/auth-options.test.ts`, `src/lib/supabase-adapter.ts`, `src/app/api/auth/[...nextauth]/route.ts`
- Modify: `package.json`

**Interfaces:**
- Produces: zero `next-auth` references in `src/`.

- [ ] **Step 1: Delete the files**

```bash
git rm src/lib/auth-options.ts src/lib/auth-options.test.ts src/lib/supabase-adapter.ts "src/app/api/auth/[...nextauth]/route.ts"
```

- [ ] **Step 2: Drop the dependency**

```bash
pnpm remove next-auth
```

- [ ] **Step 3: Verify no references remain**

Run: `grep -rn "next-auth\|authOptions" src/ || echo "clean"`
Expected: `clean`.

- [ ] **Step 4: Run the full suite**

Run: `pnpm test; pnpm type-check; pnpm lint`
Expected: all green. Any remaining failure is a missed call site — fix before committing.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor(auth): remove next-auth entirely"
```

---

### Task 14: End-to-end auth test + manual gate

**Files:**
- Create: `src/app/api/auth/[...all]/auth-flow.test.ts`

**Interfaces:**
- Consumes: the running app (or an in-test instance).

- [ ] **Step 1: Write the flow test**

```ts
// credentials login → protected route with the cookie → logout → same cookie 401
it("logs in, reaches a protected route, then is rejected after logout", async () => {
  const login = await request(app).post("/api/auth/sign-in/email").send({ email, password });
  const cookie = login.headers["set-cookie"];
  const protectedRes = await request(app).get("/api/history").set("Cookie", cookie);
  expect(protectedRes.status).toBe(200);
  const out = await request(app).post("/api/auth/sign-out").set("Cookie", cookie);
  const after = await request(app).get("/api/history").set("Cookie", cookie);
  expect(after.status).toBe(401);
});
```

- [ ] **Step 2: Run it**

Run: `pnpm vitest run "src/app/api/auth"`
Expected: PASS.

- [ ] **Step 3: Smoke test that the static auth routes survive the catch-all**

Run the app locally; `POST /api/auth/register`, `POST /api/auth/forgot-password`, `GET /api/auth/verify?token=…`, `GET /api/auth/admin-check` must all route to their own handlers (not `[...all]`).
Expected: each returns its own handler's response (not a better-auth 404).

- [ ] **Step 4: Manual gate (record results in the PR body)**

- login (credentials), signup, email verify, password reset
- Google OAuth round-trip
- admin dashboard loads; impersonate then restore
- ban a user → their session dies on the next request

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/auth/[...all]/auth-flow.test.ts"
git commit -m "test(auth): add login → protected route → logout flow"
```

---

## Self-Review

**Spec coverage:** §6.1 → Task 2; §6.2 → Task 4; §6.3 → Task 3; §6.4 → Task 4/13; §6.5 → Task 5/6/7; §6.6 → Task 9; §6.7 → Task 8; §6.8 → Task 11/12; §6.9 → Task 4; §6.10 → Task 4; §7 → Task 13 (clean break, no legacy verify); §8 tests → Tasks 3–14; §11 owner decisions → Global Constraints.

**Type consistency:** `getSessionFromRequest`/`getSessionFromCookies` used identically in Tasks 6, 7, 9. `revokeAllUserSessions` signature unchanged in Task 8. `authClient` created in Task 11, extended in Task 12.

**Proportion:** 14 tasks, mostly mechanical route swaps; the only novel code is the adapter (Task 3), the config (Task 4), and the two helpers (Task 5).

# Design — Cloudflare Migration Phase 2: `next-auth` v4 → `better-auth` (BR-2)

- **Status:** APPROVED (approach C, security-first; session TTL = absolute 60 min; clean break accepted)
- **Date:** 2026-12-02
- **Base:** `main` @ `598ed7d` (same base as Phase 1 PR #13)
- **Supersedes nothing.** Phase 1 (`feat/cf-email-resend`) is independent and may merge first.
- **Reference:** `docs/cloudflare-workers-migration-br.md` BR-2, `docs/cloudflare-workers-migration-plan.md` Phase 2

---

## 1. Intent

Move auth from `next-auth` v4 (tied to Next route internals, unusable on Workers) to
`better-auth` 1.7.x, **without weakening any security invariant** — specifically the
impersonation token boundary and admin-gate semantics, which the BR names as the highest
probability of a silent security regression.

The chosen approach trades the "no schema change" convenience for a real-session model:
every login writes a session row, impersonation is a first-class better-auth session,
and revocation is a genuine `DELETE session` — not a timestamp compared against `iat`.

## 2. Goals / Non-Goals

**Goals**
- Credentials (bcrypt) + Google OAuth preserved, existing `users.password_hash` rows still valid.
- Session TTL 60 minutes absolute (3600 s), enforced by `session.expiresAt`.
- Admin gate, ban/unban, plan, session-list/revoke, impersonate/restore, history, payments,
  `admin-check` endpoints keep their exact HTTP contract (status, body, error codes).
- `src/lib/session-cookie.ts` remains the one place answering "which cookie holds the session".
- Delete `next-auth` + `next-auth/react` + `next-auth/jwt` from `package.json`.
- Rollback = revert the PR + leave additive columns/tables in place (unused, harmless).

**Non-Goals**
- No `SameSite=None` for the desktop shell — that belongs to `fix/desktop-cors` /
  `docs/desktop-pr-11-12-revival.md` §7.2.
- No user-facing account-management UI (change password, email verification flow redesign).
  Existing custom verify/reset endpoints keep working.
- No change to Stripe, Supabase RLS, or `discord-bot`.
- No dual-verify of legacy next-auth cookies (clean break — see §7).

## 3. Anti-Goals — fail this phase even if tests go green

- Impersonation session able to reach any `/api/admin/*` or `/dashboard` route.
- A banned user able to hold a live session after the ban request returns 200.
- A revoked session still authorising requests until natural expiry.
- Admin-gate reading a field that better-auth does not guarantee (e.g. trusting `role`
  without confirming the DB row, so a stale token grants admin).
- Session cookie readable by JS (`httpOnly`) or accepted over plain HTTP in production.

## 4. Constraints

- Supabase Postgres; migrations in `supabase/migrations/`, additive only.
- Existing app reads `users.is_admin`, `users.is_banned`, `users.plan`, `users.password_hash`
  in many routes. Those columns cannot be removed in this phase.
- Workers runtime (Phase 3): no Node-only APIs in the request path. `bcryptjs` (pure JS) is fine.
- `NextAuth` secret env var name is `NEXTAUTH_SECRET`; better-auth default reads `BETTER_AUTH_SECRET`.
  Keep `NEXTAUTH_SECRET` working (see §6.6) to avoid a coordinated env cutover in this phase.

## 5. Approaches Considered

| | Approach | Verdict |
|---|---|---|
| A | better-auth + admin plugin, `storeSessionInDatabase:false` + `cookieCache` (stateless) | **Rejected.** Impersonation support in stateless mode is unproven; would need a spike, and even if it worked the revocation story stays a timestamp hack. Doesn't satisfy "safest". |
| B | better-auth core only, hand-minted impersonation cookie via `jose`, zero schema change | **Rejected.** We would own the impersonation token format and its verification. Highest chance of drift from better-auth internals. |
| **C** | **better-auth core + admin plugin with real session rows; additive schema migration** | **Chosen.** Official impersonation machinery, real revocation, DB is the single source of truth for "is this session alive". Cost: one additive migration. |

## 6. Design

### 6.1 Schema migration (additive only)

New migration `supabase/migrations/00X_better_auth.sql`:

```sql
-- users: admin-plugin fields. Legacy sessions/accounts/verification_tokens untouched.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS role        TEXT NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS banned      BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ban_reason  TEXT,
  ADD COLUMN IF NOT EXISTS ban_expires TIMESTAMPTZ;

UPDATE public.users
   SET role = 'admin', banned = is_banned
 WHERE is_admin = TRUE OR is_banned = TRUE;

-- NEW table: better-auth session store. Legacy public.sessions rows are abandoned (see 7).
CREATE TABLE public.ba_sessions (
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
CREATE INDEX idx_ba_sessions_user_id ON public.ba_sessions(user_id);

-- Password bridge: move bcrypt hashes into better-auth's credential account rows.
INSERT INTO public.accounts (type, provider, provider_account_id, user_id, password)
SELECT 'credential', 'credential', u.id::text, u.id, u.password_hash
  FROM public.users u
 WHERE u.password_hash IS NOT NULL
ON CONFLICT (provider, provider_account_id) DO NOTHING;
-- (requires `password TEXT` column on public.accounts — add in the migration.)
```

**Decisions (settled after builder review):**
- `role`/`banned` are **new columns**; plugin fields cannot be remapped via `fields`.
- `is_admin` / `is_banned` stay the app-facing columns. A trigger syncs both directions:
  `AFTER INSERT/UPDATE ON users` sets `role`/`banned` from `is_admin`/`is_banned`, and the
  reverse when the admin plugin writes them. Both directions guarded against recursion.
- `ban_reason` duplicates `banned_reason`; keep app write on `banned_reason`, let the
  trigger mirror into `ban_reason` (or vice versa — pick one writer per column).
- `users.email` is nullable but unique; better-auth requires non-null email. Add
  `CHECK (email IS NOT NULL)` only after backfilling any null rows — count them first.
- `ba_sessions` not `ALTER sessions`: keeps the legacy table intact and the migration reversible.

### 6.2 better-auth server instance — `src/lib/auth.ts` (new)

```
betterAuth({
  baseURL: APP_URL,
  secret: NEXTAUTH_SECRET (fallback BETTER_AUTH_SECRET — §6.6),
  database: custom Supabase adapter (§6.3),
  emailAndPassword: { enabled: true, password: { hash: bcrypt.hash, verify: bcrypt.compare } },
  socialProviders: { google: { clientId, clientSecret } },
  session: {
    expiresIn: 3600,            // absolute 60 min from login (owner decision, was 30)
    updateAge: 3600,            // no extension from activity → absolute lifetime
    storeSessionInDatabase: true,
    cookieCache: { enabled: false },
  },
  advanced: { cookies: { session_token: { name: <getSessionCookieName()> , attributes: {...} } } },
  plugins: [ admin({ defaultRole: "user" }) ],
  user: { modelName: "users", fields: { name: "name" } },
  session: { modelName: "ba_sessions", fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", impersonatedBy: "impersonated_by" } },
  account: { modelName: "accounts", fields: { ... } },
  verification: { modelName: "verification_tokens" },
})
```

Only one `session` key — modelName/fields and the TTL options are merged (a second key
would silently overwrite the first).

`cookieCache.enabled: false` because with real rows the DB read is the point; caching would
reintroduce the "session looked alive after revoke" window.

### 6.3 Custom adapter — `src/lib/auth-adapter.ts` (new)

better-auth adapter over `getSupabaseAdmin()`. Two non-obvious mappings:
- **Credentials password**: better-auth's `emailAndPassword.password.verify({ password, hash })`
  receives only the hash string — no user record — and the hash comes from
  `accounts.password` where `provider = 'credential'`. It cannot reach `users.password_hash`,
  and sign-in throws `INVALID_EMAIL_OR_PASSWORD` when no credential account row exists.
  **Chosen:** one-time backfill in the migration (above) copies `users.password_hash` into
  `accounts.password`, then `hash`/`verify` stay bcrypt over `account.password`. No custom
  route, no per-login bridge. Google-only users have no hash → still no credentials login.
- **Core fields** end up on the `users` table; `role`, `is_admin`, `is_banned`, `plan` are
  the app's existing columns.

Adapter must implement exactly what better-auth calls; we verify against the installed
version's types rather than transcribe from docs.

### 6.4 Route surface

- New: `src/app/api/auth/[...all]/route.ts` → `toNextJsHandler(auth)`.
- Keep: `register`, `forgot-password`, `verify`, `reset-password`, `admin-check` (static
  segment wins over the catch-all in Next; verified by a smoke test in the plan).
- Delete: `src/app/api/auth/[...nextauth]/route.ts`.
- `proxy.ts` unchanged (it calls `checkAdminGate`, which we retarget in §6.5).

### 6.5 Session reads — one helper per boundary

New `src/lib/auth-session.ts`:
- `getSessionFromRequest(request)` — wraps `auth.api.getSession({ headers })`; returns
  `{ user: { id, name, email, impersonatedBy?, isAdmin, plan, isBanned } } | null` with
  the **same shape** the routes use today (drop-in for `getServerSession(authOptions)`).
- `getSessionFromCookies(request)` — same, reading an explicit cookie (used by
  impersonate-restore, which needs the backup cookie, not the request cookie).

Call-site changes (all mechanical, same return shape):
`/api/history`, `/api/history/[id]`, `/api/payments/create-checkout-session`,
`/api/payments/status`, `/api/users/*`, admin gate.

`src/lib/admin/admin-gate.ts`:
- Replace `getToken(...)` with `getSessionFromRequest()`.
- The `impersonatedBy` check stays first-class: better-auth's admin plugin puts it on the
  session; `getSessionFromRequest` surfaces it. Rule unchanged: **if impersonatedBy is set,
  the gate returns 403 "Admin privileges disabled during impersonation"** — before any DB
  role read.
- `isSessionValid(iat)` check is removed; a valid session row replaced it. Ban check remains
  (belt and braces even though §6.6 revokes on ban).

### 6.6 Impersonation

- POST: `auth.api.impersonateUser({ body: { userId }, headers })` using the admin's request —
  better-auth mints an impersonation session and returns the cookie set. We still stash the
  admin's original cookie in `getAdminBackupCookieName()` exactly as today (the backup is
  app-level, not better-auth's).
- DELETE: `auth.api.stopImpersonating({ headers })`, then restore the backup cookie, delete
  the backup cookie. Same guards as today: backup must exist, must not itself be an
  impersonation token, must pass the session-revocation check.
- `IMPERSONATION_TTL_SECONDS = 15 * 60` — set via the plugin's
  `impersonationSessionDuration` option (confirmed to exist). `stopImpersonating` also
  deletes the impersonation session row, so both paths close it.

### 6.7 Revoke / ban semantics

- `revokeAllUserSessions(userId)` → `auth.api.revokeUserSessions({ body: { userId } })`
  (name confirmed). **Keep `src/lib/admin/session-store.ts` as a thin wrapper**, not
  deleted: callers span `users/[id]/sessions/route.ts`, `reset-password/route.ts:93`,
  ban/unban routes, and `database.types.ts` exports the table type. Wrapper function body
  changes; signatures stay.
- Ban route: `auth.api.banUser` (or set `is_banned` + revoke) — must do **both**: flip
  `is_banned` and delete sessions, so the ban is not merely "next login blocked" but
  "current session dies".
- Login gate in `emailAndPassword` path: keep the existing "USER_BANNED / EMAIL_UNVERIFIED"
  distinction (client shows different errors) by throwing the same domain errors from a
  `before` hook or by checking in the credentials verify callback.

### 6.8 Client

- `better-auth/react` has **no `SessionProvider`** — only `createAuthClient`/`useSession`.
  `src/lib/SessionProvider.tsx` keeps `usePageView()` and drops the provider wrapper
  (becomes a pass-through or is inlined into `layout.tsx`); `src/lib/auth-client.ts` (new)
  exports `createAuthClient({ plugins: [adminClient()] })`.
- `useSession` → `authClient.useSession()` in `AppShell`, `AuthButton`, `Sidebar`,
  `SplashGate`, `DashboardShell`, `UserDetailModal`, `LoginClient`, `SignUpClient`, `useHistory`.
- `signIn`/`signOut` → `authClient.signIn.*` / `authClient.signOut`. Google → `signIn.social({ provider: "google" })`.
- The session user must expose `isAdmin` / `plan` / `impersonatedBy`. Add via
  `customSession` on the server + a `customSessionClient` plugin so the client types match.
  `isAdmin` is derived from `users.is_admin` (source of truth) — no `adminUserIds` list
  exists in this repo and none is needed.

### 6.9 Env

- `NEXTAUTH_SECRET` read as the better-auth secret if `BETTER_AUTH_SECRET` is unset.
- `NEXT_PUBLIC_APP_URL` becomes the better-auth `baseURL`.
- Google env names unchanged (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`).

### 6.10 Cookie

- Name: keep `getSessionCookieName()` (i.e. `next-auth.session-token` /
  `__Secure-next-auth.session-token`) so the admin gate, any future desktop client, and
  the browser all agree, and there is no window of two cookie names.
- Attributes: `httpOnly`, `secure` in production, `sameSite: "lax"`, `path: "/"` — unchanged.
- This is a deliberate name lie (a better-auth cookie called next-auth) documented in
  `session-cookie.ts`; it buys a clean cutover with no double-cookie period.

## 7. Session cutover

Clean break — every existing next-auth session becomes invalid at deploy. Users re-login.
Rationale: dual-verify means keeping `next-auth/jwt` verify code alive in production (the
exact dependency we're removing), and Phase 4 is an explicit cutover window anyway. The
migration leaves legacy `sessions` rows alone (they simply stop being read).

## 8. Tests

- Rewrite the 6 files mocking `next-auth` / `next-auth/jwt`:
  `history/route.test.ts`, `payments/create-checkout-session/route.test.ts`,
  `payments/status/route.test.ts`, `users/[id]/impersonate/post.test.ts`,
  `users/[id]/impersonate/route.test.ts`, `admin/admin-gate.test.ts`.
- New: `src/lib/auth-adapter.test.ts` (bcrypt bridge, field mapping), SSO credential
  verification path.
- New: one E2E-shaped test — login (credentials) → hit a protected route with the cookie →
  logout → same cookie now 401.
- **Security regressions (must exist, per §3):**
  1. Impersonation session is 403 on `/api/admin/*` and on the admin gate.
  2. Banning a user kills their live session within one request.
  3. Revoking a session kills it immediately (not at natural expiry).
  4. A tampered/forged session cookie is rejected.
- Gate: `pnpm test` green (all ~279 existing tests), `tsc` 0, `eslint` 0.

## 9. Rollback

Revert the PR. The additive migration (`role`, `ban_reason`, `ban_expires`, `ba_sessions`)
stays but is unused; `next-auth` returns with `is_admin`/`is_banned` untouched. No rows are
deleted by the migration, so revert is lossless.

## 10. Open items settled as calls (correctable)

- Approach **C** (real sessions).
- Role mirror: `is_admin` is the source of truth; `role` is derived (trigger).
- Banned mapping: reuse `is_banned`/`banned_reason` via adapter `fields` (no new banned column).
- Revoke: delete `session-store.ts`; the real session table replaces it.
- Cutover: clean break, force re-login.
- Cookie name: unchanged (`next-auth.session-token`).
- Password verify: override `hash`/`verify` against `users.password_hash` (no data move).
- `cookieCache`: disabled.

## 11. Settled by product owner

1. **Session lifetime: absolute 60 minutes** (raised from 30). `expiresIn: 3600`,
   `updateAge: 3600` — the session expires 60 minutes after login and is not extended by
   activity. This is a deliberate, user-approved change from today's 30 minutes.
   Consequently `IMPERSONATION_TTL_SECONDS` stays at 15 minutes (admin action, still shorter).
2. **Clean break accepted** — every user re-logins once at cutover.

## 12. Left to the builder (plan step)

- Confirm exact better-auth API names / field types against installed `better-auth@1.7.x`.
- Verify `public.accounts` has a `password` column (add if not).
- Count `users.email IS NULL` rows before adding the NOT NULL constraint.
- Smoke-test that `/api/auth/register` survives the `[...all]` catch-all.

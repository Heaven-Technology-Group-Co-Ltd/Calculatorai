# Issue: New Users Registered via `/signup` Cannot Sign In (`Invalid email or password`)

- **Date:** 2026-12-03
- **Status:** Open (Diagnosed, not yet implemented)
- **Environment:** Production (`https://calculatorai.click`) — Cloudflare Worker `calculatorai`
- **Affected Flows:**
  - Email/Password Sign-Up (`POST /api/auth/register`) → Email Verification (`POST /api/auth/verify`) → Email/Password Sign-In (`POST /api/auth/sign-in/email`)
  - Password Reset (`POST /api/auth/reset-password`) for users who registered after migration `011_better_auth.sql`

---

## 1. Symptom

1. A user registers a new account on `/signup` (`POST /api/auth/register`).
2. The verification email is delivered via Resend (`noreply@calculatorai.click`), and the user clicks **Verify Email** (`POST /api/auth/verify`), which succeeds and sets `users.email_verified`.
3. The user navigates to `/login` and enters the exact email and password used during sign-up.
4. `POST /api/auth/sign-in/email` rejects the login with **`Invalid email or password`**.

---

## 2. Root Cause Analysis

### 2.1 Split Password Storage Between Legacy NextAuth and `better-auth`

- **Legacy NextAuth schema (`supabase/migrations/001_initial_schema.sql`):**
  Stored the bcrypt password hash directly on `public.users.password_hash`.
- **`better-auth` schema (`supabase/migrations/011_better_auth.sql` + `src/lib/auth-adapter.ts`):**
  `better-auth` with `emailAndPassword.enabled = true` (`src/lib/auth.ts`) does **not** read `users.password_hash`. Instead, it reads the password hash from the **`public.accounts`** table via `supabaseAuthAdapter()` (`src/lib/auth-adapter.ts` lines 44–61):
  - `table`: `"accounts"`
  - `providerId` → `"provider"` (expected value: `"credential"`)
  - `accountId` → `"provider_account_id"` (expected value: `user.id::text`)
  - `userId` → `"user_id"`
  - `password` → `"password"`

### 2.2 `011_better_auth.sql` Was Only a One-Time Backfill

In `supabase/migrations/011_better_auth.sql` (lines 30–35):

```sql
-- One-time password bridge: bcrypt hash moves into the credential account row.
INSERT INTO public.accounts (type, provider, provider_account_id, user_id, password)
SELECT 'credential', 'credential', u.id::text, u.id, u.password_hash
  FROM public.users u
 WHERE u.password_hash IS NOT NULL
ON CONFLICT (provider, provider_account_id) DO NOTHING;
```

This migrated **existing** users at the time `011` was run, but there is no database trigger or runtime fallback for users created afterward.

### 2.3 `POST /api/auth/register` Never Creates the `accounts` Row

In `src/app/api/auth/register/route.ts` (lines 140–153):

```ts
const passwordHash = await bcrypt.hash(password, AUTH.BCRYPT_SALT_ROUNDS);

const { error: insertError } = await supabase.from("users").insert({
  name,
  email: email.toLowerCase(),
  password_hash: passwordHash,
});
```

It inserts into `public.users` (`password_hash`) only, and **never** inserts a matching `provider = 'credential'` row into `public.accounts`.

### 2.4 What Happens During Sign-In (`POST /api/auth/sign-in/email`)

1. `credentialSignInGuard` (`src/lib/auth-credentials-guard.ts` lines 40–70) runs in the `before` hook on `/sign-in/email`:
   - Checks rate limits.
   - Queries `users` (`email_verified, is_banned`) — because the user verified their email, both checks pass and the guard returns `true`.
2. `better-auth` then looks up the credential account in `accounts` (`provider = 'credential'`, `user_id = user.id`).
3. **0 rows are found** in `accounts`, so `better-auth` immediately fails credential verification and returns `Invalid email or password`.

*(Note: `src/app/api/auth/reset-password/route.ts` line 86–87 contains a comment assuming sign-in migrates `users.password_hash` into `accounts`, but no such migration logic exists in `src/lib/auth-adapter.ts` or `src/lib/auth-credentials-guard.ts`.)*

### 2.5 Secondary Bug in `POST /api/auth/reset-password`

In `src/app/api/auth/reset-password/route.ts` (lines 88–97):

```ts
const { error: accountError } = await supabase
  .from("accounts")
  .update({ password: passwordHash })
  .eq("user_id", updatedUser.id)
  .eq("provider", "credential");
```

Because it uses `.update(...)` rather than `.upsert(...)`:
- For any user who registered **after** `011_better_auth.sql` (and thus has no `accounts` row), `.update()` matches **0 rows** and succeeds silently with `accountError === null`.
- Even after resetting their password, that user still has no `credential` row in `accounts` and still gets `Invalid email or password`.

### 2.6 Other Places Writing `users.password_hash`

- `src/lib/seed-admin.ts` (line 21) also inserts into `users` with `password_hash` without creating a `credential` row in `accounts` (if used to seed a fresh admin, that admin would hit the same issue).

---

## 3. Recommended Fix

### 3.1 `src/app/api/auth/register/route.ts`

1. Select the inserted user `id` when creating the `users` row:
   ```ts
   const { data: createdUser, error: insertError } = await supabase
     .from("users")
     .insert({
       name,
       email: email.toLowerCase(),
       password_hash: passwordHash,
     })
     .select("id")
     .single();
   ```
2. Insert the `better-auth` credential row into `public.accounts`:
   ```ts
   const { error: accountError } = await supabase.from("accounts").insert({
     type: "credential",
     provider: "credential",
     provider_account_id: createdUser.id,
     user_id: createdUser.id,
     password: passwordHash,
   });
   ```
3. If `accountError` occurs, clean up the just-inserted `users` row (`await supabase.from("users").delete().eq("id", createdUser.id)`) and return `serverErrorResponse("Registration failed. Please try again later.")` so no broken/orphaned user record is left behind.

### 3.2 `src/app/api/auth/reset-password/route.ts`

Replace `.update(...)` on `accounts` (lines 88–92) with `.upsert(...)` keyed on `(provider, provider_account_id)`:

```ts
const { error: accountError } = await supabase
  .from("accounts")
  .upsert(
    {
      type: "credential",
      provider: "credential",
      provider_account_id: updatedUser.id,
      user_id: updatedUser.id,
      password: passwordHash,
    },
    { onConflict: "provider,provider_account_id" }
  );
```

This heals any existing post-`011` user who resets their password (and allows Google-only users who set a password via reset-password to sign in with email/password).

### 3.3 `src/lib/seed-admin.ts` (Optional Hardening)

If `seed-admin.ts` is still used for bootstrapping environments, mirror the same `accounts` upsert for `provider = 'credential'`.

### 3.4 Data Backfill for Already-Registered Post-`011` Users

Run the idempotent backfill SQL in **Supabase SQL Editor** to repair any accounts created between `011_better_auth.sql` and deploying Fix 3.1:

```sql
INSERT INTO public.accounts (type, provider, provider_account_id, user_id, password)
SELECT 'credential', 'credential', u.id::text, u.id, u.password_hash
  FROM public.users u
 WHERE u.password_hash IS NOT NULL
ON CONFLICT (provider, provider_account_id) DO NOTHING;
```

---

## 4. Tests to Add / Update

1. **`src/app/api/auth/register/route.test.ts` (create or extend):**
   - Verify `POST /api/auth/register` inserts both:
     - `users` (`email`, `name`, `password_hash`)
     - `accounts` (`type: "credential"`, `provider: "credential"`, `provider_account_id: user.id`, `user_id: user.id`, `password: <bcrypt hash>`)
   - Verify that if the `accounts` insert fails, the route deletes the created `users` row (rollback) and returns `500` without sending a verification email.
2. **`src/app/api/auth/reset-password/route.test.ts` (create or extend):**
   - Verify `POST /api/auth/reset-password` calls `accounts.upsert(..., { onConflict: "provider,provider_account_id" })` so it works even if no prior `credential` row existed.

---

## 5. Verification Plan

1. Run unit tests:
   ```pwsh
   pnpm vitest run src/app/api/auth/register/route.test.ts src/app/api/auth/reset-password/route.test.ts
   pnpm verify:vinext
   ```
2. Deploy to Cloudflare production:
   ```pwsh
   $env:CF_WORKER_CONFIG='wrangler.production.toml'
   pnpm build:vinext
   pnpm wrangler deploy --config dist/server/wrangler.json
   ```
3. Run the backfill SQL (Section 3.4) in Supabase SQL Editor.
4. End-to-end check on `https://calculatorai.click`:
   - Existing test user (`krmamusicnightcore@gmail.com`) can sign in on `/login`.
   - A brand-new sign-up on `/signup` → click **Verify Email** in inbox → sign in on `/login` succeeds and redirects into the app.
   - **Forgot Password** → **Reset Password** → sign in with the new password succeeds.

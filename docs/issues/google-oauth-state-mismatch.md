# Issue — Google OAuth `state_mismatch` on Cloudflare Worker (better-auth)

- **Date:** 2026-12-03
- **Repo:** `Calculatorai-cf-p2` (branch `chore/cloudflare-vinext`)
- **Env:** production `https://calculatorai.click` (Cloudflare Worker `calculatorai`)
- **Severity:** blocker — Google sign-in is unusable
- **Owner:** unassigned

---

## Symptom

Clicking "Login with Google" on `https://calculatorai.click/login` completes the Google
consent screen, then the browser lands on:

```
https://calculatorai.click/api/auth/error?error=state_mismatch
```

Credentials login is unaffected; only the social/OAuth path fails.

Reproduced server-side without a browser:
`GET /api/auth/callback/google?code=probe&state=probe` → `302` to
`/api/auth/error?error=state_mismatch`.

---

## Current behaviour (evidence)

| Step | Observed |
|---|---|
| `POST /api/auth/sign-in/social` body `{"provider":"google","callbackURL":"/"}` | `200`, returns Google URL with `redirect_uri=https://calculatorai.click/api/auth/callback/google`, and sets `__Secure-better-auth.oauth_state` |
| Cookie name | `__Secure-better-auth.oauth_state` — value is long (≈700 chars), **not** a compact signed payload |
| Cookie presence in the browser before redirect | present (user confirmed in DevTools → Application → Cookies) |
| Callback | `302` → `/api/auth/error?error=state_mismatch` |

If the cookie is present before redirect, the lookup at the callback is failing for a reason
other than a missing cookie — wrong domain/attribute, truncation, or the state is not being read
from the same cookie store.

---

## Hypothesis ranking

1. **State stored on the wrong origin or path.** The callback only sees cookies on the origin
   that serves it. If the flow starts on `www.calculatorai.click` or on the workers.dev host
   and returns to `calculatorai.click` (or the inverse), the cookie is invisible. `baseURL`
   comes from `NEXT_PUBLIC_APP_URL` (build-inlined) in `src/lib/auth.ts`.
2. **`storeStateStrategy: "cookie"` with an oversized state value.** `src/lib/auth.ts` sets
   `account: { modelName: "accounts", storeStateStrategy: "cookie" }`. The emitted cookie is
   ~700 bytes. Cloudflare caps a single request header aggregate at 32 KB and a cookie value at
   4096 bytes, both under the Chrome limit, so truncation is less likely — but confirm the
   cookie arrives intact at the callback.
3. **Stale/duplicate auth cookies.** Old `next-auth.*` cookies from the pre-migration auth are
   still in the jar. Confirm no `next-auth.*` cookie is present, and that only one
   `__Secure-better-auth.oauth_state` exists (different paths or domains create duplicates).
4. **Cookie attributes.** `secure` is on, `sameSite: "lax"`. A cross-site POST to the callback
   would drop a Lax cookie, but Google returns via a top-level GET redirect, which Lax allows.
   Verify the callback is a GET (it is, per the probe).
5. **Build-time `baseURL` mismatch.** If `NEXT_PUBLIC_APP_URL` is not set during `build:vinext`,
   `baseURL` falls back to `http://localhost:3000`, and the cookie domain / state binding breaks.
   Latest builds emit the correct redirect URI, so this is unlikely but cheap to rule out.

---

## What was already changed (context, not a fix)

In `src/lib/auth.ts`:

```ts
baseURL: process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
trustedOrigins: [
  "https://calculatorai.click",
  "https://www.calculatorai.click",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
],
```

`trustedOrigins` narrowed the "invalid origin" class of failures; it did not fix
`state_mismatch`. Type-check and the full suite (75 files / 314 tests) pass.

Deployed versions during the investigation:
`51d1baf0-185e-4310-b4aa-087817a176d6` (latest), preceded by
`d0dcc184-a1b8-49f9-8305-2143b14a4187` (added the `dash()` plugin).

---

## Reproduction steps for the team

1. Open an incognito window at `https://calculatorai.click/login`.
2. DevTools → Application → Cookies. Record the exact cookie names and their domain/path.
3. Click "Login with Google". In Network, open the `sign-in/social` request and copy the
   `Set-Cookie` header (domain, path, expiry).
4. Complete the Google consent screen.
5. At the callback, capture:
   - the full URL (redact `code=`)
   - whether `__Secure-better-auth.oauth_state` still exists
   - the Worker response (should be the `302` to `/api/auth/error?error=state_mismatch`)
6. Repeat the same flow from `https://www.calculatorai.click` and from the workers.dev host
   (currently disabled for production — use staging) to see whether the failure follows the
   origin.

Useful commands:

```pwsh
# start the flow and inspect the cookie the server emits
curl.exe -s -D - -o NUL -X POST https://calculatorai.click/api/auth/sign-in/social `
  -H "content-type: application/json" -H "origin: https://calculatorai.click" `
  -d '{"provider":"google","callbackURL":"/"}'

# reproduce the callback failure without a browser
curl.exe -s -o NUL -w "%{http_code} -> %{redirect_url}\n" `
  "https://calculatorai.click/api/auth/callback/google?code=probe&state=probe"

# worker logs while reproducing in the browser
pnpm wrangler tail calculatorai --format pretty
```

---

## Acceptance criteria

- Google sign-in from `https://calculatorai.click/login` completes and lands on `/` with a
  session (`GET /api/auth/get-session` returns a user).
- No `state_mismatch` in the Worker log for a fresh-cookie flow.
- The flow succeeds from both `calculatorai.click` and `www.calculatorai.click`, or the app
  redirects `www` → apex before starting OAuth.
- A test proves it: extend `src/app/api/auth/[...all]/auth-flow.test.ts` with a
  callback-with-valid-state case, or add an E2E check (login → protected route → logout) as
  required by BR-2.
- `pnpm verify:vinext` stays green.

---

## Related files

- `src/lib/auth.ts` — `baseURL`, `trustedOrigins`, `account.storeStateStrategy`
- `src/lib/auth-client.ts` — `createAuthClient` (no explicit `baseURL`)
- `src/app/api/auth/[...all]/route.ts` — handler
- `src/app/api/auth/[...all]/auth-flow.test.ts` — existing social-start test
- `docs/cloudflare-workers-phase4-br.md` — Phase 4 status and open items

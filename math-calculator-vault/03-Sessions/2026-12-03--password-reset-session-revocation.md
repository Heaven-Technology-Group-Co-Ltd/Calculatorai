---
tags: [session]
date: 2026-12-03
---

# Session: B01 password reset and session revocation

**Scope:** Password reset, Better Auth session deletion, and privileged session checks.

## What changed

- A service-role-only Postgres function consumes the exact reset token and updates both credential stores, live sessions, and the revocation ledger in one transaction.
- Privileged routes compare the real Better Auth session creation time with the revocation cutoff.
- Added route and migration regression checks for one-time use, unrelated-session preservation, role grants, and rollback on failure.

## What's next

- Apply migration 013 to staging before deploying code; check an existing session, old/new passwords, and a fresh admin session.
- A sign-in already in flight before reset may have verified the old password before the database transaction. Cover sign-in/reset coordination separately.

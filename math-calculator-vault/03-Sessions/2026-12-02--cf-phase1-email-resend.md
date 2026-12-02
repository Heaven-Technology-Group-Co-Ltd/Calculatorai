---
date: 2026-12-02
phase: Cloudflare migration — Phase 1 (BR-1)
branch: feat/cf-email-resend
commit: 05972c7 (base 598ed7d)
---

# Phase 1 — Resend HTTP API (Email Transport)

## Decision
`nodemailer` SMTP → **Resend HTTP API** (locked as D2 in `docs/cloudflare-workers-migration-br.md`). Workers runtime has no SMTP sockets.

## What changed
- New `src/lib/email.ts` — single transport: `sendEmail()`, `senderAddress()`, `EmailConfigError`, `EmailSendError`.
- `register` + `forgot-password` routes call it; payloads and behaviour unchanged (silent-fail on send error, no enumeration).
- Env: `EMAIL_API_KEY` (required, throws `EmailConfigError` if missing) + `EMAIL_FROM`; `SMTP_FROM` read as one-release fallback.
- Deps: `nodemailer`, `@types/nodemailer` removed.

## Verification
- tsc 0 · eslint 0 · vitest 69 files / 279 tests · next build 38/38.
- Tests: payload assertions, config error, upstream rejection, verified-account no-resend, transport-failure-still-200.

## Outstanding (not doable without credentials)
- One real send from staging to confirm deliverability + SPF/DKIM alignment.
- Deploy is still Netlify (rollback = revert PR).

## Notes
- Draft `src/lib/email.ts` existed untracked in worktree `Calculatorai-cf-p1`; reused and cleaned.
- `nodemailer` remaining in `pnpm-lock.yaml` is only `next-auth`'s optional peer entry — not a dependency.
- Gotcha: vitest parse errors print the caret block on a later line; pipe stdout to a file and strip ANSI to read them.

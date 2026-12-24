# Payment cutover 022

- HOLD until QA is isolated. Database owner verifies 020 and 021, service_role permissions, absence of duplicate non-null session and intent IDs and that stripe_control is outside exposed API schemas.
- Release owner pauses webhook ingress with retryable 503, drains all older workers and checks no live leases remain. Direct in-flight writes share service_role and cannot be fenced by changing the claim API. Keep invoice.paid on its separate 014 ledger.
- Apply 022 once during the pause. Reload PostgREST, switch every handler to v2 and check claim, retry, single settlement, cancellation and refund with test events in isolated QA. Resume only with zero old writers and zero mismatches.
- Before commit, roll back the entire transaction on any failure. After commit, hold ingress and roll forward with a v2-compatible build. Never downgrade to a direct writer or discard review and cancellation history.

## Reviewed recovery

- Billing owner reconciles pre-cutover checkout event IDs and timestamps against authenticated Stripe records, account, amount, plan, session, intent, refunds and subsequent entitlement changes. Local receipts alone cannot prove failure. Leave unmatched, already-paid, partial-ledger or disputed cases for manual reconciliation.
- With ingress paused and backup verified, database owner calls stripe_control.reopen_checkout(event_id, original_processed_at, session_id, intent_id) in a transaction for one confirmed missing payment. Inspect reviewed record and expired lease before commit. Roll back on disagreement.
- Request original signed Stripe redelivery through the v2 route. Verify one settled ledger row, correct current access and a completed receipt. Duplicate delivery must leave all three unchanged. On mismatch hold the event for investigation. Never delete receipts or bulk replay.

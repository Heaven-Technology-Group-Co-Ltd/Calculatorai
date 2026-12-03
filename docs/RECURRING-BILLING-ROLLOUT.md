# Calculatorai recurring billing rollout

New signed-in purchases of Monthly Pro ($9.99 monthly) and Yearly Premium ($79.99 yearly) use Stripe Checkout subscription mode. Stripe hosts payment and self-service cancellation. Cancellation stops the next charge; access continues through the paid invoice period. A failed renewal does not extend access. Lifetime is still one-time. Existing one-time/manual plans are not migrated, shortened, or automatically charged. Switching plans is not supported in the portal; cancel and wait until the current subscription ends before buying a replacement.

The effective paid plan now expires in the app session and checkout guard. This change does not add per-formula paywalls to today's shared Guest calculator or make the existing legacy subscription-management dashboard a Stripe subscription mirror. The payment ledger does include paid renewals. Before charging real customers, verify that every benefit advertised on the pricing page is actually implemented and follows the effective plan.

## Test-mode release gates

1. Apply additive migration 014 on staging first. This branch does not include the separate password reset migration 013. Keep both migration identities if both fixes are released. Confirm the service role has access to the existing payments table and owned sequence; the SQL test under supabase/tests asserts the new RPC grants and rules.
2. Configure Stripe test-mode recurring, fixed USD monthly ($9.99) and yearly ($79.99) Prices. Use a portal configuration with cancellation at period end, plan changes disabled, and no proration for cancellation. The server verifies prices and cancellation mode. Enable payment-method updates if desired.
3. Set server config STRIPE_MONTHLY_PRICE_ID, STRIPE_YEARLY_PRICE_ID, STRIPE_PORTAL_CONFIGURATION_ID, and the existing Stripe/app secrets through the approved secure configuration channel. Add invoice.paid to the signed webhook endpoint and retain charge.refunded and the existing payment events. Use a current Stripe API/webhook version compatible with the SDK. Do not place secrets in repo files or chat.
4. Turn on STRIPE_RECURRING_ENABLED=true in staging. Sign in to buy both intervals using Stripe test mode, check paid fulfillment, portal access and cancellation, use a Stripe Test Clock or test events to check renewal, failed payment and cancellation at period end. Re-send paid events and confirm no duplicate entitlement or revenue. Check a full refund and verify lifetime/legacy access is unaffected. Confirm mobile and desktop-width browser UI.
5. Before production opt-in, verify Customers are exclusively bound to the matching app account, complete one signed test of each rollout case, confirm webhooks and migration in production, and separately approve activation. Once subscriptions exist, don't turn off STRIPE_RECURRING_ENABLED as a purchase stop: it also gates paid plan projection and the portal. Suspend new Checkout using maintenance controls and preserve access to the authenticated portal. Plan changes, proration and disputes need separate policies; ambiguous multi-payment invoice refunds require manual reconciliation.

## References

- [Stripe subscription lifecycle and webhooks](https://docs.stripe.com/billing/subscriptions/webhooks)
- [Stripe Customer Portal configuration](https://docs.stripe.com/api/customer_portal/configurations/create)
- [Stripe invoice line items](https://docs.stripe.com/api/invoice-line-item/object)

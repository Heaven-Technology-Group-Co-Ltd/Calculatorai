BEGIN;
INSERT INTO public.users(id,email)
VALUES ('10000000-0000-0000-0000-000000000001', 'billing-test@example.invalid');
SET LOCAL ROLE service_role;
INSERT INTO public.stripe_billing_customers(user_id,customer_id)
VALUES ('10000000-0000-0000-0000-000000000001', 'cus_test_billing');

DO $$
DECLARE
  uid UUID := '10000000-0000-0000-0000-000000000001';
  first_reservation RECORD;
  second_reservation RECORD;
  ts TIMESTAMPTZ := statement_timestamp();
  paid_plan TEXT;
  receipts INT;
BEGIN
  IF has_function_privilege('anon', 'public.reserve_stripe_checkout(uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.read_stripe_billing(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.record_stripe_invoice_refund(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Billing RPC must be service-role-only';
  END IF;
  SELECT * INTO first_reservation FROM public.reserve_stripe_checkout(uid, 'monthly');
  SELECT * INTO second_reservation FROM public.reserve_stripe_checkout(uid, 'yearly');
  IF first_reservation.checkout_plan IS DISTINCT FROM 'monthly'
     OR second_reservation.checkout_plan IS DISTINCT FROM 'monthly'
     OR first_reservation.checkout_until IS DISTINCT FROM second_reservation.checkout_until THEN
    RAISE EXCEPTION 'Open checkout must keep its plan and deadline';
  END IF;

  PERFORM public.record_stripe_paid_period('in_expired', 'cus_test_billing', 'yearly', ts - interval '2 days', ts - interval '1 second', 7999);
  PERFORM public.record_stripe_paid_period('in_future', 'cus_test_billing', 'yearly', ts + interval '1 day', ts + interval '2 days', 7999);
  SELECT active_plan INTO paid_plan FROM public.read_stripe_billing(uid);
  IF paid_plan IS NOT NULL THEN RAISE EXCEPTION 'Expired/future invoice must not grant access'; END IF;

  PERFORM public.record_stripe_paid_period('in_current', 'cus_test_billing', 'monthly', ts - interval '1 day', ts + interval '1 day', 999);
  PERFORM public.record_stripe_paid_period('in_current', 'cus_test_billing', 'monthly', ts - interval '1 day', ts + interval '1 day', 999);
  SELECT active_plan INTO paid_plan FROM public.read_stripe_billing(uid);
  SELECT count(*) INTO receipts FROM public.payments WHERE stripe_session_id = 'in_current';
  IF paid_plan IS DISTINCT FROM 'monthly' OR receipts <> 1 THEN RAISE EXCEPTION 'Expected one paid entitlement and receipt'; END IF;

  PERFORM public.record_stripe_invoice_refund('in_pending');
  PERFORM public.record_stripe_paid_period('in_pending', 'cus_test_billing', 'yearly', ts - interval '1 day', ts + interval '1 day', 7999);
  SELECT active_plan INTO paid_plan FROM public.read_stripe_billing(uid);
  IF paid_plan IS DISTINCT FROM 'monthly' THEN RAISE EXCEPTION 'Refund arriving first must not grant access'; END IF;

  PERFORM public.record_stripe_invoice_refund('in_current');
  SELECT active_plan INTO paid_plan FROM public.read_stripe_billing(uid);
  IF paid_plan IS NOT NULL THEN RAISE EXCEPTION 'Full refund must remove only the matching paid period'; END IF;
  SELECT count(*) INTO receipts FROM public.payments WHERE stripe_session_id IN ('in_pending','in_current') AND status = 'refunded';
  IF receipts <> 2 THEN RAISE EXCEPTION 'Finance ledger must track refunded invoices'; END IF;
END;
$$;
ROLLBACK;

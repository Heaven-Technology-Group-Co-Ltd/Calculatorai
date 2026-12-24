BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE TABLE IF NOT EXISTS public.stripe_charge_refunds (
  intent text PRIMARY KEY,
  fully_refunded boolean NOT NULL
);
ALTER TABLE public.stripe_charge_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_charge_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.stripe_charge_refunds TO service_role;

CREATE OR REPLACE FUNCTION public.stripe_apply_event(
  p_event_id text, p_owner uuid, p_kind text, p_change jsonb
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  intent_id text := nullif(p_change->>'intent','');
  account_id uuid := (p_change->>'account')::uuid;
  occurred timestamptz := (p_change->>'occurred')::timestamptz;
  receipt public.payments%ROWTYPE;
  is_full boolean;
  invoice text;
BEGIN
  PERFORM 1 FROM public.stripe_events WHERE event_id=p_event_id AND event_type=p_kind
    AND lease_owner=p_owner AND processed_at IS NULL AND lease_until>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN 'lost'; END IF;
  IF intent_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(intent_id, 81));
  END IF;
  IF p_kind='charge.refunded' THEN
    FOREACH invoice IN ARRAY ARRAY(SELECT jsonb_array_elements_text(p_change->'invoices')) LOOP
      PERFORM public.record_stripe_invoice_refund(invoice);
    END LOOP;
    INSERT INTO public.stripe_charge_refunds AS r VALUES(intent_id,(p_change->>'full')::boolean)
      ON CONFLICT(intent) DO UPDATE SET fully_refunded=r.fully_refunded OR excluded.fully_refunded
      RETURNING fully_refunded INTO is_full;
    UPDATE public.payments SET status=CASE WHEN is_full OR status='refunded' THEN 'refunded' ELSE 'partially_refunded' END
      WHERE stripe_payment_intent_id=intent_id RETURNING * INTO receipt;
    account_id := receipt.user_id;
  END IF;
  IF account_id IS NOT NULL THEN
    PERFORM 1 FROM public.users WHERE id=account_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown account'; END IF;
  END IF;
  IF p_kind='checkout.session.completed' THEN
    SELECT fully_refunded INTO is_full FROM public.stripe_charge_refunds WHERE intent=intent_id;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_change->>'session',82));
    SELECT * INTO receipt FROM public.payments WHERE stripe_session_id=p_change->>'session' FOR UPDATE;
    IF FOUND AND (receipt.user_id IS DISTINCT FROM account_id OR receipt.stripe_payment_intent_id IS DISTINCT FROM intent_id)
      THEN RAISE EXCEPTION 'Checkout identity mismatch'; END IF;
    IF NOT FOUND THEN
      INSERT INTO public.payments(user_id,stripe_session_id,stripe_payment_intent_id,amount_cents,currency,status,
        customer_email,product_name,metadata,created_at)
      VALUES(account_id,p_change->>'session',intent_id,(p_change->>'amount')::integer,p_change->>'currency',
        CASE WHEN is_full THEN 'refunded' WHEN is_full=false THEN 'partially_refunded' ELSE 'succeeded' END,
        p_change->>'email',p_change->>'product',p_change->'metadata',occurred);
      IF NOT coalesce(is_full,false) AND NOT EXISTS (SELECT FROM public.subscriptions WHERE user_id=account_id
        AND (started_at>occurred OR cancelled_at>=occurred)) THEN
        UPDATE public.users SET plan=p_change->>'plan' WHERE id=account_id;
        UPDATE public.subscriptions SET plan=p_change->>'plan', amount_monthly=(p_change->>'monthly')::integer,
          started_at=occurred, cancelled_at=NULL, updated_at=occurred WHERE user_id=account_id AND status='active';
        IF NOT FOUND THEN
          INSERT INTO public.subscriptions(user_id,plan,amount_monthly,status,started_at)
            VALUES(account_id,p_change->>'plan',(p_change->>'monthly')::integer,'active',occurred);
        END IF;
      END IF;
    END IF;
  ELSIF p_kind IN ('payment_intent.succeeded','payment_intent.payment_failed') THEN
    UPDATE public.payments SET status=CASE WHEN p_kind='payment_intent.succeeded' THEN 'succeeded' ELSE 'failed' END
      WHERE stripe_payment_intent_id=intent_id AND (status='pending' OR (status='failed' AND p_kind='payment_intent.succeeded'));
  END IF;
  IF account_id IS NOT NULL AND (
      (p_kind='charge.refunded' AND is_full AND NOT EXISTS (
        SELECT FROM public.payments WHERE user_id=account_id AND id<>receipt.id
        AND status IN ('succeeded','completed','paid','partially_refunded')
        AND metadata->>'source' IS DISTINCT FROM 'stripe_subscription_invoice')
        AND NOT EXISTS (SELECT FROM public.subscriptions WHERE user_id=account_id AND status='active'
          AND coalesce(started_at,created_at)>receipt.created_at+interval '60 seconds'))
      OR (p_kind='customer.subscription.deleted' AND NOT EXISTS (
        SELECT FROM public.subscriptions WHERE user_id=account_id AND status='active' AND coalesce(started_at,created_at)>occurred))
  ) THEN
    UPDATE public.users SET plan='free' WHERE id=account_id;
    UPDATE public.subscriptions SET status='cancelled',cancelled_at=occurred,updated_at=occurred
      WHERE user_id=account_id AND status='active';
  END IF;
  IF public.stripe_event_transition(p_event_id,p_kind,p_owner,'complete') <> 'completed' THEN
    RAISE EXCEPTION 'Stripe lease expired during mutation';
  END IF;
  RETURN 'completed';
END;
$$;
REVOKE ALL ON FUNCTION public.stripe_apply_event(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_apply_event(text,uuid,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

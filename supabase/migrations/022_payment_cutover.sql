BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.stripe_events ALTER COLUMN processed_at DROP DEFAULT;
REVOKE DELETE ON public.stripe_events FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION public.stripe_event_transition(text,text,uuid,text) RENAME TO stripe_event_transition_v2;

CREATE SCHEMA stripe_control;
REVOKE ALL ON SCHEMA stripe_control FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA stripe_control TO service_role;

CREATE TABLE stripe_control.cancellations (
  account uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  cancelled_at timestamptz NOT NULL
);
CREATE TABLE stripe_control.reviewed (
  event_id text PRIMARY KEY,
  original_processed_at timestamptz NOT NULL,
  session_id text UNIQUE NOT NULL,
  intent text UNIQUE NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA stripe_control FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT,INSERT,UPDATE ON stripe_control.cancellations TO service_role;
GRANT SELECT ON stripe_control.reviewed TO service_role;

CREATE FUNCTION stripe_control.reopen_checkout(
  event_key text, observed_at timestamptz, session_key text, intent_key text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  IF session_key !~ '^cs_.+' OR intent_key !~ '^pi_.+' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
  UPDATE public.stripe_events SET processed_at=NULL,lease_owner=gen_random_uuid(),lease_until=clock_timestamp()
    WHERE event_id=event_key AND event_type='checkout.session.completed' AND processed_at=observed_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt changed'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(intent_key,81));
  PERFORM pg_advisory_xact_lock(hashtextextended(session_key,82));
  IF EXISTS(SELECT FROM public.payments WHERE stripe_session_id=session_key OR stripe_payment_intent_id=intent_key)
    THEN RAISE EXCEPTION 'Existing payment requires review'; END IF;
  INSERT INTO stripe_control.reviewed(event_id,original_processed_at,session_id,intent)
    VALUES(event_key,observed_at,session_key,intent_key);
END $$;
REVOKE ALL ON FUNCTION stripe_control.reopen_checkout(text,timestamptz,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION stripe_control.check_checkout(event_key text, session_key text, intent_key text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  IF nullif(session_key,'') IS NULL OR EXISTS(
    SELECT FROM stripe_control.reviewed WHERE event_id=event_key
      AND (session_id IS DISTINCT FROM session_key OR intent IS DISTINCT FROM intent_key)
  ) THEN RAISE EXCEPTION 'Checkout evidence mismatch'; END IF;
  IF EXISTS(SELECT FROM public.payments WHERE stripe_payment_intent_id=intent_key
    AND stripe_session_id IS DISTINCT FROM session_key) THEN RAISE EXCEPTION 'Intent already linked'; END IF;
END $$;

CREATE FUNCTION stripe_control.can_grant(account_id uuid, occurred timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT NOT EXISTS (SELECT FROM stripe_control.cancellations WHERE account=account_id AND cancelled_at>=occurred)
     AND NOT EXISTS (SELECT FROM public.subscriptions WHERE user_id=account_id
        AND (started_at>occurred OR cancelled_at>=occurred))
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA stripe_control FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION stripe_control.can_grant(uuid,timestamptz),
  stripe_control.check_checkout(text,text,text) TO service_role;

CREATE FUNCTION stripe_control.guard_receipt() RETURNS trigger LANGUAGE plpgsql
SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='INSERT' AND NEW.processed_at IS NOT NULL THEN
    RAISE check_violation USING MESSAGE='Stripe receipt must start with a lease';
  END IF;
  IF NEW.processed_at IS NOT NULL AND EXISTS(
    SELECT FROM stripe_control.reviewed r WHERE r.event_id=NEW.event_id AND NOT EXISTS(
      SELECT FROM public.payments p WHERE p.stripe_session_id=r.session_id
        AND p.stripe_payment_intent_id=r.intent AND p.status IN ('succeeded','refunded','partially_refunded')
    )
  ) THEN RAISE EXCEPTION 'Reviewed checkout has no settled payment'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION stripe_control.guard_receipt() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER stripe_receipt_guard BEFORE INSERT OR UPDATE OF processed_at ON public.stripe_events
  FOR EACH ROW EXECUTE FUNCTION stripe_control.guard_receipt();

CREATE FUNCTION stripe_control.checkout(p_event_id text, p_change jsonb, account_id uuid,
  intent_id text, occurred timestamptz) RETURNS void LANGUAGE plpgsql
SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  receipt public.payments%ROWTYPE;
  is_full boolean;
BEGIN
  PERFORM stripe_control.check_checkout(p_event_id,p_change->>'session',intent_id);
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
    IF NOT coalesce(is_full,false) AND stripe_control.can_grant(account_id,occurred) THEN
      UPDATE public.users SET plan=p_change->>'plan' WHERE id=account_id;
      UPDATE public.subscriptions SET plan=p_change->>'plan', amount_monthly=(p_change->>'monthly')::integer,
        started_at=occurred, cancelled_at=NULL, updated_at=occurred WHERE user_id=account_id AND status='active';
      IF NOT FOUND THEN
        INSERT INTO public.subscriptions(user_id,plan,amount_monthly,status,started_at)
          VALUES(account_id,p_change->>'plan',(p_change->>'monthly')::integer,'active',occurred);
      END IF;
    END IF;
  END IF;
END $$;

CREATE FUNCTION stripe_control.revoke_access(account_id uuid,p_kind text,is_full boolean,
  receipt public.payments,occurred timestamptz) RETURNS void LANGUAGE plpgsql
SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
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
END $$;
REVOKE ALL ON FUNCTION stripe_control.checkout(text,jsonb,uuid,text,timestamptz),
  stripe_control.revoke_access(uuid,text,boolean,public.payments,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION stripe_control.checkout(text,jsonb,uuid,text,timestamptz),
  stripe_control.revoke_access(uuid,text,boolean,public.payments,timestamptz) TO service_role;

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
  IF p_kind='customer.subscription.deleted' THEN
    INSERT INTO stripe_control.cancellations AS prior(account,cancelled_at) VALUES(account_id,occurred)
      ON CONFLICT(account) DO UPDATE SET cancelled_at=greatest(prior.cancelled_at,excluded.cancelled_at);
  END IF;
  IF p_kind='checkout.session.completed' THEN
    PERFORM stripe_control.checkout(p_event_id,p_change,account_id,intent_id,occurred);
  ELSIF p_kind IN ('payment_intent.succeeded','payment_intent.payment_failed') THEN
    UPDATE public.payments SET status=CASE WHEN p_kind='payment_intent.succeeded' THEN 'succeeded' ELSE 'failed' END
      WHERE stripe_payment_intent_id=intent_id AND (status='pending' OR (status='failed' AND p_kind='payment_intent.succeeded'));
  END IF;
  PERFORM stripe_control.revoke_access(account_id,p_kind,is_full,receipt,occurred);
  IF public.stripe_event_transition_v2(p_event_id,p_kind,p_owner,'complete') <> 'completed' THEN
    RAISE EXCEPTION 'Stripe lease expired during mutation';
  END IF;
  RETURN 'completed';
END;
$$;
REVOKE ALL ON FUNCTION public.stripe_apply_event(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_apply_event(text,uuid,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

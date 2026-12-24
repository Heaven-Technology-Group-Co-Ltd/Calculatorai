BEGIN;
CREATE FUNCTION pg_temp.delayed_worker() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.stripe_events SET lease_until=clock_timestamp()-interval '1 second' WHERE event_id='evt_atomic';
  RETURN NEW;
END $$;
CREATE TRIGGER expire_after_grant AFTER INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION pg_temp.delayed_worker();
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  kind text := 'checkout.session.completed';
  checkout jsonb := '{"account":"07600000-0000-4000-8000-000000000001","session":"cs_atomic","intent":"pi_atomic","amount":100,"currency":"usd","plan":"monthly","monthly":100,"product":"QA","metadata":{},"occurred":"2026-01-01T00:00:00Z"}';
BEGIN
  IF has_function_privilege('anon','public.stripe_apply_event(text,uuid,text,jsonb)','EXECUTE') OR
     has_function_privilege('authenticated','public.stripe_apply_event(text,uuid,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'client ACL'; END IF;
  PERFORM public.stripe_event_transition_v2('evt_atomic',kind,owner_id,'claim');
  IF public.stripe_apply_event('evt_atomic',gen_random_uuid(),kind,checkout)<>'lost' THEN RAISE EXCEPTION 'stale owner'; END IF;
  BEGIN
    PERFORM public.stripe_apply_event('evt_atomic',owner_id,kind,checkout);
    RAISE EXCEPTION 'expected expiry';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Stripe lease expired during mutation' THEN RAISE; END IF;
  END;
  IF EXISTS(SELECT FROM public.payments) OR EXISTS(SELECT FROM public.subscriptions)
     OR EXISTS(SELECT FROM public.users WHERE plan='monthly')
     OR EXISTS(SELECT FROM public.stripe_events WHERE event_id='evt_atomic' AND processed_at IS NOT NULL)
     THEN RAISE EXCEPTION 'partial transaction'; END IF;
END $$;
DROP TRIGGER expire_after_grant ON public.subscriptions;
CREATE FUNCTION pg_temp.deliver(kind text, change_set jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  lease uuid := gen_random_uuid();
  event_key text := gen_random_uuid()::text;
BEGIN
  PERFORM public.stripe_event_transition_v2(event_key,kind,lease,'claim');
  IF public.stripe_apply_event(event_key,lease,kind,change_set)<>'completed' THEN RAISE EXCEPTION 'not completed'; END IF;
END $$;
DO $$
DECLARE
  account uuid := '07600000-0000-4000-8000-000000000001';
  checkout jsonb := '{"account":"07600000-0000-4000-8000-000000000001","session":"cs_a","intent":"pi_a","amount":100,"currency":"usd","plan":"monthly","monthly":100,"product":"QA","metadata":{},"occurred":"2026-01-01T00:00:00Z"}';
  refund jsonb := '{"intent":"pi_a","full":true,"occurred":"2026-01-02T00:00:00Z"}';
BEGIN
  UPDATE public.users SET plan='free' WHERE id=account;
  PERFORM pg_temp.deliver('charge.refunded',refund);
  PERFORM pg_temp.deliver('checkout.session.completed',checkout);
  PERFORM pg_temp.deliver('charge.refunded',refund || '{"full":false}');
  PERFORM pg_temp.deliver('payment_intent.succeeded',refund);
  IF NOT EXISTS(SELECT FROM public.payments WHERE status='refunded') OR EXISTS(SELECT FROM public.subscriptions) THEN RAISE EXCEPTION 'refund first'; END IF;
  checkout := checkout || '{"intent":"pi_b","session":"cs_b"}';
  refund := refund || '{"intent":"pi_b"}';
  PERFORM pg_temp.deliver('checkout.session.completed',checkout);
  PERFORM pg_temp.deliver('checkout.session.completed',checkout);
  PERFORM pg_temp.deliver('payment_intent.payment_failed',refund);
  IF (SELECT count(*) FROM public.payments WHERE status='succeeded')<>1 THEN RAISE EXCEPTION 'late failure'; END IF;
  PERFORM pg_temp.deliver('charge.refunded',refund || '{"full":false}');
  IF NOT EXISTS(SELECT FROM public.payments WHERE status='partially_refunded') OR NOT EXISTS(SELECT FROM public.users WHERE id=account AND plan='monthly') THEN RAISE EXCEPTION 'partial'; END IF;
  PERFORM pg_temp.deliver('checkout.session.completed',checkout || '{"intent":"pi_c","session":"cs_c","plan":"yearly","occurred":"2026-02-01T00:00:00Z"}');
  PERFORM pg_temp.deliver('charge.refunded',refund);
  IF NOT EXISTS(SELECT FROM public.users WHERE id=account AND plan='yearly') THEN RAISE EXCEPTION 'newer plan lost'; END IF;
  INSERT INTO public.payments(user_id,amount_cents,status,metadata) VALUES(account,100,'succeeded','{"source":"stripe_subscription_invoice"}');
  PERFORM pg_temp.deliver('charge.refunded',refund || '{"intent":"pi_c","occurred":"2026-02-02T00:00:00Z"}');
  IF EXISTS(SELECT FROM public.subscriptions WHERE status='active') OR NOT EXISTS(SELECT FROM public.users WHERE id=account AND plan='free') THEN RAISE EXCEPTION 'sole full refund'; END IF;
END $$;
ROLLBACK;

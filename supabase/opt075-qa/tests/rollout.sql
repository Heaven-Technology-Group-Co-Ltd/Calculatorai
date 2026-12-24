BEGIN;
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
  observed timestamptz := (SELECT processed_at FROM public.stripe_events WHERE event_id='evt_old');
  lease uuid := gen_random_uuid();
  kind text := 'checkout.session.completed';
BEGIN
  IF to_regprocedure('public.stripe_event_transition(text,text,uuid,text)') IS NOT NULL OR
    has_function_privilege('service_role','stripe_control.reopen_checkout(text,timestamptz,text,text)','EXECUTE')
    THEN RAISE EXCEPTION 'old API or review access'; END IF;
  BEGIN
    INSERT INTO public.stripe_events(event_id,event_type) VALUES('evt_old_worker',kind);
    RAISE EXCEPTION 'legacy writer admitted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.stripe_events(event_id,event_type,processed_at) VALUES('evt_explicit',kind,now());
    RAISE EXCEPTION 'pre-020 writer admitted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM stripe_control.reopen_checkout('evt_old',observed-interval '1 day','cs_a','pi_a');
    RAISE EXCEPTION 'stale review';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Receipt changed' THEN RAISE; END IF;
  END;
  PERFORM stripe_control.reopen_checkout('evt_old',observed,'cs_a','pi_a');
  PERFORM pg_temp.deliver('customer.subscription.deleted',checkout || '{"occurred":"2026-01-03T00:00:00Z"}');
  PERFORM pg_temp.deliver('customer.subscription.deleted',checkout || '{"occurred":"2025-12-01T00:00:00Z"}');
  IF public.stripe_event_transition_v2('evt_old',kind,lease,'claim') <> 'claimed' THEN RAISE EXCEPTION 'reclaim'; END IF;
  BEGIN
    PERFORM public.stripe_event_transition_v2('evt_old',kind,lease,'complete');
    RAISE EXCEPTION 'missing settlement accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Reviewed checkout has no settled payment' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.stripe_apply_event('evt_old',lease,kind,checkout || '{"session":"cs_wrong"}');
    RAISE EXCEPTION 'review mismatch allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Checkout evidence mismatch' THEN RAISE; END IF;
  END;
  PERFORM public.stripe_apply_event('evt_old',lease,kind,checkout);
  IF public.stripe_event_transition_v2('evt_old',kind,lease,'claim') <> 'duplicate'
    OR (SELECT count(*) FROM public.payments)<>1 OR EXISTS(SELECT FROM public.subscriptions)
    OR NOT EXISTS(SELECT FROM public.users WHERE id=account AND plan='free') THEN RAISE EXCEPTION 'late grant'; END IF;
  BEGIN
    PERFORM pg_temp.deliver(kind,checkout || '{"session":"cs_other"}');
    RAISE EXCEPTION 'reused intent';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Intent already linked' THEN RAISE; END IF;
  END;
  PERFORM pg_temp.deliver(kind,checkout || '{"session":"cs_new","intent":"pi_new","occurred":"2026-02-01T00:00:00Z"}');
  IF NOT EXISTS(SELECT FROM public.users WHERE id=account AND plan='monthly') THEN RAISE EXCEPTION 'new grant'; END IF;
END $$;
ROLLBACK;

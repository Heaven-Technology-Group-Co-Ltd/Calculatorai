INSERT INTO public.stripe_events(event_id,event_type) VALUES ('evt_old','checkout.session.completed');
\ir ../../migrations/020_stripe_event_leases.sql
\ir ../../migrations/020_stripe_event_leases.sql
GRANT SELECT, INSERT, UPDATE ON public.stripe_events, public.subscriptions, public.payments TO service_role;
GRANT UPDATE(plan) ON public.users TO service_role;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role;
DO $$
DECLARE
  first_owner uuid := gen_random_uuid();
  second_owner uuid := gen_random_uuid();
  kind text := 'checkout.session.completed';
BEGIN
  IF has_function_privilege('anon','public.stripe_event_transition(text,text,uuid,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.stripe_event_transition(text,text,uuid,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Unexpected client grant'; END IF;
  IF public.stripe_event_transition('evt_old',kind,first_owner,'claim') <> 'duplicate' THEN RAISE EXCEPTION 'Legacy replay'; END IF;
  IF public.stripe_event_transition('evt_lock',kind,first_owner,'claim') <> 'claimed' THEN RAISE EXCEPTION 'Initial claim'; END IF;
  IF public.stripe_event_transition('evt_lock',kind,second_owner,'claim') <> 'busy' THEN RAISE EXCEPTION 'Concurrent claim'; END IF;
  UPDATE public.stripe_events SET lease_until=now()-interval '1 second' WHERE event_id='evt_lock';
  IF public.stripe_event_transition('evt_lock',kind,second_owner,'claim') <> 'claimed' THEN RAISE EXCEPTION 'Takeover'; END IF;
  IF public.stripe_event_transition('evt_lock',kind,first_owner,'release') <> 'lost' THEN RAISE EXCEPTION 'Stale release'; END IF;
  IF public.stripe_event_transition('evt_lock',kind,first_owner,'complete') <> 'lost' THEN RAISE EXCEPTION 'Stale completion'; END IF;
  IF public.stripe_event_transition('evt_lock',kind,second_owner,'release') <> 'released' THEN RAISE EXCEPTION 'Owner release'; END IF;
  IF public.stripe_event_transition('evt_replay',kind,first_owner,'claim') <> 'claimed' THEN RAISE EXCEPTION 'Crash setup'; END IF;
END $$;
UPDATE public.users SET plan='yearly' WHERE id='07600000-0000-4000-8000-000000000001';
UPDATE public.stripe_events SET lease_until=clock_timestamp()-interval '1 second' WHERE event_id='evt_replay';

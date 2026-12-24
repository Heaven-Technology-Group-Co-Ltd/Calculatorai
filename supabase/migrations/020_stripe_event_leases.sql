BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.stripe_events
  ALTER COLUMN processed_at DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS lease_owner uuid,
  ADD COLUMN IF NOT EXISTS lease_until timestamptz;
ALTER TABLE public.stripe_events DROP CONSTRAINT IF EXISTS stripe_events_lifecycle;
ALTER TABLE public.stripe_events ADD CONSTRAINT stripe_events_lifecycle CHECK (
  (processed_at IS NOT NULL AND lease_owner IS NULL AND lease_until IS NULL) OR
  (processed_at IS NULL AND lease_owner IS NOT NULL AND lease_until IS NOT NULL)
);

CREATE OR REPLACE FUNCTION public.stripe_event_transition(
  p_event_id text, p_event_type text, p_owner uuid, p_action text
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  current_event public.stripe_events%ROWTYPE;
BEGIN
  IF p_owner IS NULL OR nullif(p_event_id,'') IS NULL OR nullif(p_event_type,'') IS NULL THEN
    RAISE EXCEPTION 'Invalid Stripe event identity';
  END IF;
  IF p_action = 'claim' THEN
    INSERT INTO public.stripe_events(event_id,event_type,processed_at,lease_owner,lease_until)
      VALUES (p_event_id,p_event_type,NULL,p_owner,clock_timestamp()+interval '5 minutes')
      ON CONFLICT (event_id) DO NOTHING;
    IF FOUND THEN RETURN 'claimed'; END IF;
  END IF;

  SELECT * INTO current_event FROM public.stripe_events WHERE event_id=p_event_id FOR UPDATE;
  IF NOT FOUND OR current_event.event_type <> p_event_type THEN RETURN 'conflict'; END IF;
  IF current_event.processed_at IS NOT NULL THEN RETURN 'duplicate'; END IF;
  IF p_action = 'claim' THEN
    IF current_event.lease_until > clock_timestamp() THEN RETURN 'busy'; END IF;
    UPDATE public.stripe_events SET lease_owner=p_owner, lease_until=clock_timestamp()+interval '5 minutes'
      WHERE event_id=p_event_id;
    RETURN 'claimed';
  END IF;
  IF current_event.lease_owner <> p_owner OR current_event.lease_until <= clock_timestamp() THEN
    RETURN 'lost';
  END IF;
  IF p_action = 'complete' THEN
    UPDATE public.stripe_events SET processed_at=clock_timestamp(), lease_owner=NULL, lease_until=NULL
      WHERE event_id=p_event_id;
    RETURN 'completed';
  ELSIF p_action = 'release' THEN
    UPDATE public.stripe_events SET lease_until=clock_timestamp() WHERE event_id=p_event_id;
    RETURN 'released';
  END IF;
  RAISE EXCEPTION 'Invalid Stripe transition';
END;
$$;
REVOKE ALL ON FUNCTION public.stripe_event_transition(text,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_event_transition(text,text,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

GRANT SELECT ON public.accounts, public.site_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ba_sessions TO service_role;
INSERT INTO public.users(id,email,email_verified,name)
VALUES ('07900000-0000-4000-8000-000000000001','member@example.invalid',now(),'Local member');
INSERT INTO public.accounts(type,provider,provider_account_id,user_id,password)
SELECT 'credential','credential',id::text,id,crypt('fixture-only-079',gen_salt('bf',6))
FROM public.users WHERE email='member@example.invalid';
SELECT stripe_control.reopen_checkout(event_id,processed_at,'cs_recovered','pi_recovered')
FROM public.stripe_events WHERE event_id='evt_old';

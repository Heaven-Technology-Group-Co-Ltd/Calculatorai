INSERT INTO public.users(id,email,email_verified,name,is_admin)
VALUES ('07910000-0000-4000-8000-000000000001','browser-admin@example.invalid',now(),'Browser admin',true),
       ('07910000-0000-4000-8000-000000000002','browser-member@example.invalid',now(),'Browser member',false);
INSERT INTO public.accounts(type,provider,provider_account_id,user_id,password)
SELECT 'credential','credential',id::text,id,crypt('fixture-only-079',gen_salt('bf',6))
FROM public.users WHERE email IN ('browser-member@example.invalid','browser-admin@example.invalid');
GRANT INSERT ON public.page_views TO service_role;
GRANT SELECT ON public.page_views, public.formula_usage, public.refunds, public.invoices TO service_role;

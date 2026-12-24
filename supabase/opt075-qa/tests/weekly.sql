INSERT INTO public.users(id,email,is_admin)
VALUES ('07600000-0000-4000-8000-000000000001','qa@example.invalid',true);
INSERT INTO public.discord_webhooks(id,url,event_type,name) VALUES
('07600000-0000-4000-8000-000000000003','https://discord.com/api/webhooks/1/default','analytics','Default'),
('07600000-0000-4000-8000-000000000002','https://discord.com/api/webhooks/2/selected','custom','Selected');
INSERT INTO public.page_views(path,session_id,country,created_at) VALUES
('/qa','one','TH',now()),('/qa','one','TH',now()),('/qa','two','TH',now()-interval '8 days');
INSERT INTO public.formula_usage(formula_id) VALUES ('area');
\getenv local_password OPT076_DB_PASSWORD
ALTER ROLE opt076 PASSWORD :'local_password';

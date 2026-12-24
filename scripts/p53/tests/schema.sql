CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.users (
  id uuid PRIMARY KEY, name text, email text, plan text DEFAULT 'free',
  is_admin boolean NOT NULL, is_banned boolean NOT NULL
);
CREATE TABLE public.user_session_revocations (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  revoked_at timestamptz NOT NULL
);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_session_revocations ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.users, public.user_session_revocations TO service_role;
INSERT INTO public.users(id,name,email,is_admin,is_banned) VALUES
('a135d926-af61-42c7-bb4b-ae34c9ec5058','fixture','profile@example.invalid',true,false);
INSERT INTO public.users(id,name,email,is_admin,is_banned) SELECT md5(i::text)::uuid,NULL,NULL,false,false FROM generate_series(1,10000) i;
INSERT INTO public.user_session_revocations SELECT id,'2020-01-01Z' FROM public.users WHERE name IS NULL LIMIT 1000;
ANALYZE;

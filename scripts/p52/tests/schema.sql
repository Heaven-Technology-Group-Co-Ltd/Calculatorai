CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.users (id integer PRIMARY KEY, name text, created_at timestamptz, last_active_at timestamptz);
CREATE TABLE public.page_views (id integer PRIMARY KEY, session_id text, user_agent text, country text, created_at timestamptz);
CREATE TABLE public.formula_usage (formula_id text, created_at timestamptz);
CREATE TABLE public.refunds (id integer PRIMARY KEY, status text, created_at timestamptz);
CREATE TABLE public.payments (id integer PRIMARY KEY, amount_cents integer, currency text, status text, created_at timestamptz);
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
CREATE INDEX ON page_views(created_at DESC);
CREATE INDEX ON formula_usage(created_at DESC);
INSERT INTO users SELECT i, 'test-'||i, '2026-03-10Z'::timestamptz - i*interval '3 hours',
  '2026-03-10Z'::timestamptz - i*interval '4 hours' FROM generate_series(1,400) i;
INSERT INTO page_views SELECT i, CASE WHEN i%7<>0 THEN 's'||(i%300) END, 'mobile', CASE WHEN i%3=0 THEN 'US' ELSE 'TH' END,
  '2026-03-10Z'::timestamptz - i*interval '4 minutes' FROM generate_series(1,5400) i;
INSERT INTO formula_usage SELECT 'formula-'||(i%11), '2026-03-10Z'::timestamptz - i*interval '10 minutes' FROM generate_series(1,1200) i;
INSERT INTO refunds VALUES (1,'processed','2026-03-03Z'),(2,'pending','2026-03-04Z'),(3,'processed','2025-10-01Z');
INSERT INTO payments SELECT i, i%500+1, 'usd', 'succeeded',
  '2026-03-10Z'::timestamptz - i*interval '12 minutes' FROM generate_series(1,3000) i;
INSERT INTO payments VALUES (3001,111,'USD','refunded','2026-03-01 00:01+07'),
  (3002,222,'usd','partially_refunded','2026-03-01 00:00Z'),(3003,444,'eur','failed','2026-03-05Z'),
  (3004,999,'usd','pending','2026-03-07Z'),(3005,500,'usd','succeeded','2025-01-01Z');
ANALYZE;

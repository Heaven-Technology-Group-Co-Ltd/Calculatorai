-- OPT-07.9.3 synthetic dashboard fixture. Disposable loopback PostgreSQL only.
\set ON_ERROR_STOP on
BEGIN;

-- Eight members: plan distribution free 3, others 1 each. Active within 7d: admin,target,basic (3).
INSERT INTO public.users (id,email,email_verified,name,is_admin,is_banned,plan,created_at,last_active_at) VALUES
('07930000-0000-4000-8000-000000000001','opt793-admin@example.invalid',now(),'QA Admin',true,false,'enterprise',now()-interval '6 days',now()-interval '1 hour'),
('07930000-0000-4000-8000-000000000002','opt793-target@example.invalid',now(),'QA Target',false,false,'free',now()-interval '2 hours',now()-interval '2 hours'),
('07930000-0000-4000-8000-000000000003','opt793-basic@example.invalid',now(),'QA Basic',false,false,'basic',now()-interval '1 day',now()-interval '3 days'),
('07930000-0000-4000-8000-000000000004','opt793-pro@example.invalid',now(),'QA Pro',false,false,'pro',now()-interval '2 days',now()-interval '20 days'),
('07930000-0000-4000-8000-000000000005','opt793-monthly@example.invalid',NULL,'QA Monthly',false,false,'monthly',now()-interval '3 days',now()-interval '45 days'),
('07930000-0000-4000-8000-000000000006','opt793-lifetime@example.invalid',now(),'QA Lifetime',false,false,'lifetime',now()-interval '40 days',NULL),
('07930000-0000-4000-8000-000000000007','opt793-free-one@example.invalid',now(),'QA Free One',false,false,'free',now()-interval '4 days',now()-interval '10 days'),
('07930000-0000-4000-8000-000000000008','opt793-free-two@example.invalid',now(),'QA Free Two',false,false,'free',now()-interval '5 days',now()-interval '8 days');

INSERT INTO public.accounts(type,provider,provider_account_id,user_id,password)
SELECT 'credential','credential',id::text,id,crypt('opt793-fixture-pass',gen_salt('bf',6))
FROM public.users WHERE id='07930000-0000-4000-8000-000000000001';

-- Nine visits: s1(2 active), s2(1), s3(3), s4(1), two anonymous (one active).
-- Devices by visitor: desktop 2, mobile 3, tablet 1. Countries: Thailand 5, Japan 3, unknown 1.
INSERT INTO public.page_views(path,session_id,referrer,user_agent,country,created_at) VALUES
('/', 's1', 'https://www.google.com/search?q=calc', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159 Safari/537.36', 'Thailand', now()-interval '4 minutes'),
('/formulas', 's1', 'https://www.google.com/search?q=calc', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159 Safari/537.36', 'Thailand', now()-interval '2 minutes'),
('/pricing', 's2', NULL, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1', 'Thailand', now()-interval '90 minutes'),
('/', 's3', 'https://www.bing.com/search?q=math', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1', 'Japan', now()-interval '180 minutes'),
('/formulas', 's3', 'https://www.bing.com/search?q=math', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1', 'Japan', now()-interval '175 minutes'),
('/formulas', 's3', 'https://www.bing.com/search?q=math', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1', 'Japan', now()-interval '170 minutes'),
('/about', 's4', NULL, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36', 'Thailand', now()-interval '4 hours'),
('/', NULL, NULL, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159 Safari/537.36', 'Thailand', now()-interval '30 seconds'),
('/pricing', NULL, NULL, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36', NULL, now()-interval '90 minutes');

-- Fifteen calculations: s1,s2,s3 and one anonymous row. Expected ordered counts 5,4,3,2,1.
INSERT INTO public.formula_usage(session_id,formula_id,created_at) VALUES
('s1','geo_circle',now()-interval '3 minutes'),('s1','geo_circle',now()-interval '3 minutes'),('s1','geo_circle',now()-interval '3 minutes'),('s2','geo_circle',now()-interval '89 minutes'),(NULL,'geo_circle',now()-interval '29 seconds'),
('s1','pyth_c',now()-interval '4 minutes'),('s1','pyth_c',now()-interval '4 minutes'),('s3','pyth_c',now()-interval '179 minutes'),(NULL,'pyth_c',now()-interval '28 seconds'),
('s2','trig_sin',now()-interval '88 minutes'),('s3','trig_sin',now()-interval '178 minutes'),(NULL,'trig_sin',now()-interval '27 seconds'),
('s3','deriv_power',now()-interval '177 minutes'),(NULL,'deriv_power',now()-interval '26 seconds'),
('s1','biz_compound_interest',now()-interval '5 minutes');

-- USD gross payments. Failed/pending and rows older than 90d excluded by the API window.
INSERT INTO public.payments(stripe_session_id,stripe_payment_intent_id,amount_cents,currency,status,created_at,updated_at) VALUES
('opt793_pay_01','opt793_pi_01',12345,'usd','succeeded',now()-interval '1 day',now()-interval '1 day'),
('opt793_pay_02','opt793_pi_02',2500,'usd','partially_refunded',now()-interval '2 days',now()-interval '2 days'),
('opt793_pay_03','opt793_pi_03',5000,'usd','refunded',now()-interval '3 days',now()-interval '3 days'),
('opt793_pay_04','opt793_pi_04',9999,'usd','failed',now()-interval '4 days',now()-interval '4 days'),
('opt793_pay_05','opt793_pi_05',1000,'usd','pending',now()-interval '5 days',now()-interval '5 days'),
('opt793_pay_06','opt793_pi_06',10000,'usd','succeeded',now()-interval '10 days',now()-interval '10 days'),
('opt793_pay_07','opt793_pi_07',5000,'usd','succeeded',now()-interval '25 days',now()-interval '25 days'),
('opt793_pay_08','opt793_pi_08',20000,'usd','succeeded',now()-interval '40 days',now()-interval '40 days'),
('opt793_pay_09','opt793_pi_09',30000,'usd','succeeded',now()-interval '100 days',now()-interval '100 days');

INSERT INTO public.invoices(id,user_id,amount_cents,status,stripe_invoice_id,created_at,paid_at) VALUES
('07930000-0000-4000-8000-000000000101','07930000-0000-4000-8000-000000000002',5000,'paid','opt793_inv_01',now()-interval '2 days',now()-interval '2 days'),
('07930000-0000-4000-8000-000000000102',NULL,1100,'paid','opt793_inv_02',now()-interval '40 days',now()-interval '40 days');

-- Processed refund rows in range: 7d=1, 30d=2, 90d=3. Requested/failed and 100d old excluded.
INSERT INTO public.refunds(id,invoice_id,amount_cents,reason,status,created_at,processed_at) VALUES
('07930000-0000-4000-8000-000000000201','07930000-0000-4000-8000-000000000101',500,'duplicate charge','processed',now()-interval '1 day',now()-interval '1 day'),
('07930000-0000-4000-8000-000000000202','07930000-0000-4000-8000-000000000101',300,'customer request','requested',now()-interval '2 days',NULL),
('07930000-0000-4000-8000-000000000203','07930000-0000-4000-8000-000000000101',700,'failed attempt','failed',now()-interval '3 days',now()-interval '3 days'),
('07930000-0000-4000-8000-000000000204','07930000-0000-4000-8000-000000000101',900,'duplicate charge','processed',now()-interval '10 days',now()-interval '10 days'),
('07930000-0000-4000-8000-000000000205','07930000-0000-4000-8000-000000000102',1100,'service credit','processed',now()-interval '40 days',now()-interval '40 days'),
('07930000-0000-4000-8000-000000000206','07930000-0000-4000-8000-000000000102',1300,'historic','processed',now()-interval '100 days',now()-interval '100 days');
COMMIT;

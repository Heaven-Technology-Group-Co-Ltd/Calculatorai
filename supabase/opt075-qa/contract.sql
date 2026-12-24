-- Metadata only. Identifiers and grant targets come exclusively from this manifest.
WITH manifest(rel, cols, kinds) AS (VALUES
  ('users','id name email is_admin is_banned created_at last_active_at','uuid text text bool bool timestamptz timestamptz'),
  ('user_session_revocations','user_id revoked_at','uuid timestamptz'),
  ('payments','id amount_cents currency status created_at','int8 int4 text text timestamptz'),
  ('refunds','id status created_at','uuid text timestamptz'),
  ('page_views','id session_id user_agent country created_at','uuid text text text timestamptz'),
  ('formula_usage','formula_id created_at','text timestamptz'),
  ('discord_webhooks','id url status event_type','uuid text text text'),
  ('admin_audit_log','id action created_at admin_user_id target_type target_id metadata','uuid text timestamptz text text text jsonb')
), fields AS (
  SELECT rel, col, kind, c.oid AS tbl, a.attnum,
    c.relrowsecurity AND c.relkind = 'r' AND a.atttypid = to_regtype(kind) AS matched
  FROM manifest
  CROSS JOIN LATERAL unnest(string_to_array(cols,' '),string_to_array(kinds,' ')) AS f(col,kind)
  LEFT JOIN pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relname = rel
  LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = col AND NOT a.attisdropped
), required AS (
  SELECT rel, col, 'SELECT' AS op, has_column_privilege('service_role',tbl,attnum,'SELECT') AS allowed
  FROM fields WHERE rel <> 'admin_audit_log' OR col IN ('id','action','created_at')
  UNION ALL
  SELECT rel, col, 'INSERT', has_column_privilege('service_role',tbl,attnum,'INSERT')
  FROM fields WHERE rel = 'admin_audit_log' AND col NOT IN ('id','created_at')
  UNION ALL
  SELECT rel, NULL, 'DELETE', has_table_privilege('service_role',tbl,'DELETE')
  FROM fields WHERE rel = 'admin_audit_log' AND col = 'id'
), gaps AS (
  SELECT rel, op, coalesce(' (' || string_agg(quote_ident(col),', ' ORDER BY col) || ')','') AS projection
  FROM required WHERE NOT allowed GROUP BY rel,op
), signatures(signature, args, body_digest) AS (VALUES
  ('p52_payment_months(timestamptz)','p_since','53b2c5559c8d2e4acb23274d99783c8b'),
  ('p52_finance(timestamptz)','p_since','858cb44d95cbb0915b499cb5943ca737'),
  ('p52_dashboard_counts(timestamptz,timestamptz,timestamptz,timestamptz)','p_users_since,p_views_since,p_previous_since,p_active_since','a1da0a84056aecd51f36f461a5662740'),
  ('p53_admin_state(uuid)','p_user_id','45efbbe798bcce8b72b3a18ebd674599'),
  ('p52_weekly_counts(timestamptz,timestamptz,timestamptz)','p_start,p_previous,p_cutoff','a8d1d2e67140fa6224c32ac99ff02dd9')
), routines AS (
  SELECT signature, p.oid IS NOT NULL AND NOT p.prosecdef AND p.provolatile = 's'
    AND p.prorettype = 'jsonb'::regtype AND p.proargnames = string_to_array(args,',')
    AND p.proconfig @> ARRAY['row_security=off','search_path=""']
    AND md5(replace(p.prosrc,chr(13)||chr(10),chr(10))) = body_digest
    AND p.proisstrict = (p.proname = 'p52_weekly_counts')
    AND (SELECT count(*) FROM pg_proc other WHERE other.pronamespace=p.pronamespace AND other.proname=p.proname) = 1
    AND has_function_privilege('service_role',p.oid,'EXECUTE')
    AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
    AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) acl
      WHERE acl.grantee <> p.proowner AND (acl.grantee <> 'service_role'::regrole OR acl.is_grantable))
    AS matched
  FROM signatures LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.' || signature)
), problems AS (
  SELECT rel || '.' || col || ' type or RLS' AS issue FROM fields WHERE matched IS NOT TRUE
  UNION ALL SELECT signature FROM routines WHERE matched IS NOT TRUE
  UNION ALL SELECT 'client role membership' WHERE pg_has_role('anon','service_role','MEMBER')
    OR pg_has_role('authenticated','service_role','MEMBER')
  UNION ALL SELECT 'missing audit ID default' WHERE NOT EXISTS (
    SELECT FROM pg_attrdef WHERE adrelid=to_regclass('public.admin_audit_log')
    AND adnum=(SELECT attnum FROM fields WHERE rel='admin_audit_log' AND col='id'))
  UNION ALL SELECT 'service role or schema' WHERE NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'service_role' AND rolbypassrls AND NOT rolsuper
      AND has_schema_privilege(oid,'public','USAGE'))
  UNION ALL SELECT 'rate limit RPC' WHERE has_function_privilege('service_role',
    to_regprocedure('public.consume_rate_limit(text,integer,bigint)'),'EXECUTE') IS NOT TRUE
  UNION ALL SELECT 'shared status or benchmark objects' WHERE
    to_regnamespace('calculator_status_qa') IS NOT NULL OR to_regclass('public.p1_469dd45_checks') IS NOT NULL
    OR EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'status\_p2\_%')
  UNION ALL SELECT DISTINCT rel || ' excessive service writes' FROM fields
    WHERE has_table_privilege('service_role',tbl,'TRUNCATE')
      OR has_any_column_privilege('service_role',tbl,'UPDATE')
      OR (rel <> 'admin_audit_log' AND (has_any_column_privilege('service_role',tbl,'INSERT')
        OR has_table_privilege('service_role',tbl,'DELETE')))
  UNION ALL SELECT DISTINCT rel || ' client grants' FROM fields
    WHERE has_any_column_privilege('anon',tbl,'SELECT,INSERT,UPDATE')
       OR has_any_column_privilege('authenticated',tbl,'SELECT,INSERT,UPDATE')
       OR has_table_privilege('anon',tbl,'DELETE') OR has_table_privilege('authenticated',tbl,'DELETE')
)
SELECT coalesce((SELECT string_agg(issue,', ' ORDER BY issue) FROM problems),'') AS blockers,
  NOT EXISTS(SELECT FROM problems) AS valid,
  (SELECT count(*) FROM required WHERE NOT allowed) AS missing,
  coalesce(string_agg(format('GRANT %s%s ON TABLE public.%I TO service_role;',op,projection,rel),
    E'\n' ORDER BY rel,op),'') AS grants,
  coalesce(string_agg(format('REVOKE %s%s ON TABLE public.%I FROM service_role RESTRICT;',op,projection,rel),
    E'\n' ORDER BY rel,op),'') AS undo
FROM gaps
\gset qa_

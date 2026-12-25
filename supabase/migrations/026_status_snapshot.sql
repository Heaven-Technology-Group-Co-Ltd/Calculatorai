-- 026_status_snapshot.sql — Production status snapshot schema (draft, NOT applied to production).
--
-- Converts supabase/staging/status_snapshot.sql into a production migration:
--   * separate schema `calculator_status_prod`
--   * publish/read/history/prune RPCs (security definer) guarded by an advisory lock
--   * least-privilege grants: service_role EXECUTE on the four RPCs only;
--     NO anon / authenticated access; NO access to users.password_hash.
-- Idempotent: CREATE ... IF NOT EXISTS / CREATE OR REPLACE, so re-running the
-- migration is safe and does not error on existing objects.
--
-- Phase 2 requirement: generate a random writer token, store `sha256(token)`
-- (hex digest) in `calculator_status_prod.access_key.digest` via a trusted SQL
-- session, and configure the writer Worker to send the **raw token** in the
-- `x-status-writer` header. `authorize()` hashes the incoming header before
-- comparing, so the Worker must not pre-hash it. No secret is hardcoded here.
-- Publish window policy: `p_slot` must be minute-aligned, `p_observed` must be
-- within [now - 120s, now + 5s], and `p_observed >= p_slot`.
--
-- Safety: this file only creates objects. Do not run against production DB,
-- do not flip STATUS_SOURCE=scheduled, and do not enable the production cron
-- until this Draft PR is approved.
BEGIN;
SET LOCAL lock_timeout = '3s';

create schema if not exists calculator_status_prod;
revoke all on schema calculator_status_prod from public, anon, authenticated;

create table if not exists calculator_status_prod.access_key (
  singleton boolean primary key default true check (singleton),
  digest text not null check (length(digest) = 64)
);

create table if not exists calculator_status_prod.samples (
  slot timestamptz not null,
  observed_at timestamptz not null,
  service text not null check (service in ('supabase','stripe','smtp','nextjs')),
  status text not null check (status in ('ok','error')),
  latency_ms integer not null check (latency_ms >= 0),
  primary key (slot, service)
);
create index if not exists samples_window on calculator_status_prod.samples(observed_at);

create table if not exists calculator_status_prod.latest (
  singleton boolean primary key default true check (singleton),
  slot timestamptz not null,
  observed_at timestamptz not null,
  checks jsonb not null,
  stats jsonb not null
);

create or replace function calculator_status_prod.authorize() returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select 1 from calculator_status_prod.access_key
    where digest = encode(sha256(convert_to(
      current_setting('request.headers',true)::json->>'x-status-writer','UTF8')), 'hex')
  ) then
    raise insufficient_privilege using message = 'Status credentials required';
  end if;
end;
$$;

create or replace function calculator_status_prod.stats(p_at timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  with windows(label,span) as (values
    ('24h',interval '24 hours'),('7d',interval '7 days'),('30d',interval '30 days')
  ), services(service) as (values
    ('supabase'),('stripe'),('smtp'),('nextjs')
  ), per_service as (
    select w.label, s.service,
      count(h.observed_at) as checks,
      count(*) filter (where h.status = 'error') as incidents,
      coalesce(round(avg(h.latency_ms)), 0) as avg_latency,
      round(100.0 * count(*) filter (where h.status = 'ok') / nullif(count(h.observed_at), 0), 1) as uptime
    from windows w cross join services s
    left join calculator_status_prod.samples h
      on h.service = s.service and h.observed_at >= p_at - w.span and h.observed_at <= p_at
    group by w.label, s.service
  ), service_metrics as (
    select label, service, jsonb_build_object(
      'checks', checks, 'incidents', incidents,
      'avgLatencyMs', avg_latency, 'uptimePct', uptime) as metrics
    from per_service
  ), overall as (
    select w.label,
      count(h.observed_at) as checks,
      count(*) filter (where h.status = 'error') as incidents,
      coalesce(round(avg(h.latency_ms)), 0) as avg_latency,
      round(100.0 * count(*) filter (where h.status = 'ok') / nullif(count(h.observed_at), 0), 1) as uptime
    from windows w left join calculator_status_prod.samples h
      on h.observed_at >= p_at - w.span and h.observed_at <= p_at
    group by w.label
  ), ranges as (
    select o.label,
      jsonb_build_object('checks', o.checks, 'incidents', o.incidents,
        'avgLatencyMs', o.avg_latency, 'uptimePct', o.uptime)
      || jsonb_build_object('services',
        (select jsonb_object_agg(sm.service, sm.metrics)
         from service_metrics sm where sm.label = o.label)) as summary
    from overall o
  )
  select jsonb_object_agg(label, summary) from ranges;
$$;

create or replace function public.status_p2_publish(p_slot timestamptz, p_observed timestamptz, p_checks jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_expected constant text[] := array['supabase','stripe','smtp','nextjs'];
  v_actual text[];
  v_missing text[];
  v_extra text[];
  v_service text;
begin
  perform calculator_status_prod.authorize();
  if p_slot <> date_trunc('minute', p_slot) or p_observed < p_slot
     or p_observed > now() + interval '5 seconds' or p_observed < now() - interval '120 seconds' then
    raise exception 'Invalid publish window: slot must be minute-aligned and observed must be within [p_slot, now-120s..now+5s]';
  end if;
  if p_checks is null or jsonb_typeof(p_checks) <> 'object' then
    raise exception 'Invalid check batch: p_checks must be a JSON object';
  end if;
  select coalesce(array_agg(k order by k), array[]::text[]) into v_actual
    from jsonb_object_keys(p_checks) k;
  select coalesce(array_agg(e order by e), array[]::text[]) into v_missing
    from unnest(v_expected) e where not v_actual @> array[e];
  select coalesce(array_agg(a order by a), array[]::text[]) into v_extra
    from unnest(v_actual) a where not v_expected @> array[a];
  if cardinality(v_missing) > 0 or cardinality(v_extra) > 0 then
    raise exception 'Invalid check batch: missing keys %, extra keys %', v_missing, v_extra;
  end if;
  foreach v_service in array v_expected loop
    if jsonb_typeof(p_checks->v_service) <> 'object' then
      raise exception 'Invalid check batch: % must be an object', v_service;
    end if;
    if coalesce(p_checks->v_service->>'status','') not in ('ok','error') then
      raise exception 'Invalid check batch: status for % must be ok or error', v_service;
    end if;
    if coalesce(p_checks->v_service->>'latencyMs','') !~ '^[0-9]+$'
       or (p_checks->v_service->>'latencyMs')::bigint > 2147483647 then
      raise exception 'Invalid check batch: latencyMs for % must be an integer in [0, 2147483647]', v_service;
    end if;
  end loop;
  perform pg_advisory_xact_lock(469, 2026);
  if exists (select 1 from calculator_status_prod.latest where slot >= p_slot) then
    return false;
  end if;
  insert into calculator_status_prod.samples(slot,observed_at,service,status,latency_ms)
    select p_slot,p_observed,key,value->>'status',(value->>'latencyMs')::integer
    from jsonb_each(p_checks);
  insert into calculator_status_prod.latest(slot,observed_at,checks,stats)
    values (p_slot,p_observed,p_checks,calculator_status_prod.stats(p_observed))
  on conflict (singleton) do update set slot=excluded.slot, observed_at=excluded.observed_at,
    checks=excluded.checks,stats=excluded.stats;
  return true;
end;
$$;

create or replace function public.status_p2_read() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('checks',checks,'stats',stats,'observedAt',observed_at,
    'maintenanceMode',exists(select 1 from public.site_settings
      where key='maintenance_mode' and value='true'))
  from calculator_status_prod.latest;
$$;

create or replace function public.status_p2_history(p_since timestamptz, p_bucket text, p_service text default null)
returns table(bucket timestamptz,service text,checks int,ok int,avg_latency int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_bucket not in ('hour','day') then
    raise exception 'Invalid bucket: %, expected hour or day', p_bucket;
  end if;
  return query
  select date_trunc(p_bucket,observed_at),s.service,count(*)::int,
    (count(*) filter (where status='ok'))::int, round(avg(latency_ms))::int
  from calculator_status_prod.samples s
  where observed_at >= greatest(p_since, now()-interval '31 days')
    and (p_service is null or s.service = p_service)
  group by 1,2 order by 1;
end;
$$;

create or replace function public.status_p2_prune() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform calculator_status_prod.authorize();
  delete from calculator_status_prod.samples where observed_at < now()-interval '35 days';
end;
$$;

-- Least-privilege: only service_role (the API admin client) may execute the RPCs.
-- anon and authenticated get nothing; the writer token is enforced inside authorize().
revoke all on all tables in schema calculator_status_prod from public, anon, authenticated;
revoke all on all functions in schema calculator_status_prod from public, anon, authenticated;
revoke all on function public.status_p2_publish(timestamptz,timestamptz,jsonb),
  public.status_p2_read(),public.status_p2_history(timestamptz,text,text),public.status_p2_prune()
  from public, anon, authenticated;
grant execute on function public.status_p2_publish(timestamptz,timestamptz,jsonb),
  public.status_p2_read(),public.status_p2_history(timestamptz,text,text),public.status_p2_prune()
  to service_role;

notify pgrst, 'reload schema';
COMMIT;

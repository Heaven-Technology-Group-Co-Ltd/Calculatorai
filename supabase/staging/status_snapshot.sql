-- Staging only. Provision the SHA-256 digest separately via a trusted SQL session.
create schema calculator_status_qa;
revoke all on schema calculator_status_qa from public, anon, authenticated;

create table calculator_status_qa.access_key (
  singleton boolean primary key default true check (singleton),
  digest text not null check (length(digest) = 64)
);

create table calculator_status_qa.samples (
  slot timestamptz not null,
  observed_at timestamptz not null,
  service text not null check (service in ('supabase','stripe','smtp','nextjs')),
  status text not null check (status in ('ok','error')),
  latency_ms integer not null check (latency_ms >= 0),
  primary key (slot, service)
);
create index samples_window on calculator_status_qa.samples(observed_at);

create table calculator_status_qa.latest (
  singleton boolean primary key default true check (singleton),
  slot timestamptz not null,
  observed_at timestamptz not null,
  checks jsonb not null,
  stats jsonb not null
);

create function calculator_status_qa.authorize() returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select 1 from calculator_status_qa.access_key
    where digest = encode(sha256(convert_to(
      current_setting('request.headers',true)::json->>'x-status-writer','UTF8')), 'hex')
  ) then
    raise insufficient_privilege using message = 'Status credentials required';
  end if;
end;
$$;

create function calculator_status_qa.stats(p_at timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  with windows(label,span) as (values
    ('24h',interval '24 hours'),('7d',interval '7 days'),('30d',interval '30 days')
  ), totals as (
    select label, service, jsonb_build_object(
      'checks',count(*),
      'incidents',count(*) filter (where status='error'),
      'avgLatencyMs',round(avg(latency_ms)),
      'uptimePct',round(100.0 * count(*) filter (where status='ok') / count(*),1)
    ) as metrics
    from calculator_status_qa.samples join windows
      on observed_at >= p_at - span and observed_at <= p_at
    group by grouping sets ((label,service),(label))
  ), ranges as (
    select label, ((jsonb_agg(metrics) filter (where service is null))->0)
      || jsonb_build_object('services',jsonb_object_agg(service,metrics)
        filter (where service is not null)) as summary
    from totals group by label
  )
  select jsonb_object_agg(label,summary) from ranges;
$$;

create function public.status_p2_publish(p_slot timestamptz, p_observed timestamptz, p_checks jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform calculator_status_qa.authorize();
  if p_slot <> date_trunc('minute',p_slot) or p_observed < p_slot
     or p_observed > now() + interval '5 seconds' or p_observed < now() - interval '120 seconds'
     or not p_checks ?& array['supabase','stripe','smtp','nextjs'] then
    raise exception 'Invalid check batch';
  end if;
  perform pg_advisory_xact_lock(469, 2026);
  if exists (select 1 from calculator_status_qa.latest where slot >= p_slot) then
    return false;
  end if;
  insert into calculator_status_qa.samples(slot,observed_at,service,status,latency_ms)
    select p_slot,p_observed,key,value->>'status',(value->>'latencyMs')::integer
    from jsonb_each(p_checks);
  insert into calculator_status_qa.latest(slot,observed_at,checks,stats)
    values (p_slot,p_observed,p_checks,calculator_status_qa.stats(p_observed))
  on conflict (singleton) do update set slot=excluded.slot, observed_at=excluded.observed_at,
    checks=excluded.checks,stats=excluded.stats;
  return true;
end;
$$;

create function public.status_p2_read() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('checks',checks,'stats',stats,'observedAt',observed_at,
    'maintenanceMode',exists(select 1 from public.site_settings
      where key='maintenance_mode' and value='true'))
  from calculator_status_qa.latest;
$$;

create function public.status_p2_history(p_since timestamptz, p_bucket text, p_service text default null)
returns table(bucket timestamptz,service text,checks int,ok int,avg_latency int)
language sql stable security definer set search_path = '' as $$
  select date_trunc(p_bucket,observed_at),s.service,count(*)::int,
    (count(*) filter (where status='ok'))::int, round(avg(latency_ms))::int
  from calculator_status_qa.samples s
  where observed_at >= greatest(p_since,now()-interval '31 days')
    and p_bucket in ('hour','day') and (p_service is null or s.service=p_service)
  group by 1,2 order by 1;
$$;

create function public.status_p2_prune() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform calculator_status_qa.authorize();
  delete from calculator_status_qa.samples where observed_at < now()-interval '35 days';
end;
$$;

revoke all on all tables in schema calculator_status_qa from public,anon,authenticated;
revoke all on all functions in schema calculator_status_qa from public,anon,authenticated;
revoke all on function public.status_p2_publish(timestamptz,timestamptz,jsonb),
  public.status_p2_read(),public.status_p2_history(timestamptz,text,text),public.status_p2_prune()
  from public,anon,authenticated;
grant execute on function public.status_p2_publish(timestamptz,timestamptz,jsonb),
  public.status_p2_read(),public.status_p2_history(timestamptz,text,text),public.status_p2_prune()
  to anon;
notify pgrst,'reload schema';

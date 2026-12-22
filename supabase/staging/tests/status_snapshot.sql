begin;
select pg_advisory_xact_lock(469, 2026);
update calculator_status_qa.access_key set digest=encode(sha256(convert_to('transaction-local','UTF8')),'hex');
select set_config('request.headers','{"x-status-writer":"transaction-local"}',true);
do $$
declare
  scheduled timestamptz := date_trunc('minute',now());
  snapshot jsonb;
  batch jsonb;
begin
  delete from calculator_status_qa.latest;
  delete from calculator_status_qa.samples;
  insert into calculator_status_qa.samples(slot,observed_at,service,status,latency_ms)
    select scheduled-i*interval '1 minute',now()-i*interval '1 minute','nextjs','ok',8
    from generate_series(1,11000) i;
  insert into calculator_status_qa.samples values
    (scheduled-interval '36 days',scheduled-interval '36 days','nextjs','ok',8);
  perform public.status_p2_prune();
  if (select count(*) from calculator_status_qa.samples) <> 11000 then raise exception 'retention'; end if;
  select jsonb_object_agg(service,jsonb_build_object('status',case when service='smtp' then 'error' else 'ok' end,'latencyMs',100))
    into batch from unnest(array['supabase','stripe','smtp','nextjs']) service;
  if not public.status_p2_publish(scheduled,now(),batch) then raise exception 'first publish failed'; end if;
  if public.status_p2_publish(scheduled,now(),batch) then raise exception 'duplicate accepted'; end if;
  if public.status_p2_publish(scheduled-interval '1 minute',now(),batch) then raise exception 'older accepted'; end if;
  snapshot := public.status_p2_read();
  if coalesce((snapshot#>>'{stats,24h,incidents}')::int,0)<1 then raise exception 'missing failed probe'; end if;
  if (snapshot#>>'{stats,24h,services,smtp,checks}') is null then raise exception 'missing per-service count'; end if;
  if (snapshot#>>'{stats,30d,checks}')::int is distinct from 11004 then raise exception 'truncated history'; end if;
  if (snapshot#>>'{stats,7d,checks}')::int is distinct from 10084 then raise exception '7d boundary'; end if;
  if (snapshot#>>'{stats,24h,checks}')::int is distinct from 1444 then raise exception '24h boundary'; end if;
end;
$$;
select 'atomicity passed' as verdict;
rollback;

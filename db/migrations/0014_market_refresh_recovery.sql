-- Храним итог попытки отдельно от последнего пригодного среза цен.
alter table public.market_collector_state add column failure_stage text
  check(failure_stage in ('collect','save'));

create or replace function public.market_collect_begin(p_id uuid)
returns jsonb language sql security definer set search_path = public, pg_temp as $$
  update public.market_collector_state
    set run_id=p_id, started_at=now(), failure_stage=null
    where singleton and p_id is not null and (started_at is null or started_at < now() - interval '5 minutes')
    returning sources;
$$;

create function public.market_collect_abort(p_id uuid,p_stage text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.market_collector_state set run_id=null,failure_stage=p_stage
    where singleton and run_id=p_id and p_stage in ('collect','save');
  return found;
end $$;

revoke all on function public.market_collect_abort(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.market_collect_abort(uuid,text) to service_role;

create or replace function public.market_collect_status()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  state public.market_collector_state%rowtype;
  active boolean;
begin
  if not public.has_role('owner','manager','seller','storekeeper') then
    raise insufficient_privilege using message = 'Нет доступа к сбору цен';
  end if;
  select * into state from public.market_collector_state where singleton;
  active:=state.run_id is not null and state.started_at > now() - interval '5 minutes';
  return jsonb_build_object('startedAt',state.started_at,'collectedAt',state.collected_at,'running',active,
    'failureStage',case when state.run_id is not null and not active then 'interrupted' else state.failure_stage end,
    'sources',(select coalesce(jsonb_agg( jsonb_build_object('id',s->>'id','name',s->>'name',
      'status',s->>'status','checkedAt',s->>'checkedAt','error',s->>'error','count',
      case when jsonb_typeof(s->'rows')='array' then jsonb_array_length(s->'rows') else 0 end)), '[]'::jsonb)
      from jsonb_array_elements(state.sources) s));
end $$;

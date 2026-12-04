-- Самостоятельный сборщик CRM. Старый маршрут бота остаётся совместимым до первого своего среза.
create table public.market_collector_state (
  singleton boolean primary key default true check(singleton),
  run_id uuid,
  started_at timestamptz,
  collected_at timestamptz,
  sources jsonb not null default '[]'::jsonb check(jsonb_typeof(sources)='array')
);
alter table public.market_collector_state enable row level security;
revoke all on public.market_collector_state from public, anon, authenticated, service_role;
insert into public.market_collector_state(singleton) values(true);

create function public.market_collect_begin(p_id uuid)
returns jsonb language sql security definer set search_path = public, pg_temp as $$
  update public.market_collector_state
    set run_id=p_id, started_at=now()
    where singleton and p_id is not null and (started_at is null or started_at < now() - interval '5 minutes')
    returning sources;
$$;

create function public.market_collect_finish(p_id uuid,p_sources jsonb,p_variants jsonb,p_failed integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare stamp timestamptz;
begin
  if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_typeof(p_variants) is distinct from 'array'
    or p_failed is null or p_failed not between 0 and 4 then raise exception 'Некорректный срез'; end if;
  if jsonb_array_length(p_sources)<>4 or jsonb_array_length(p_variants)>8000 then
    raise exception 'Некорректный размер среза';
  end if;
  update public.market_collector_state
    set run_id=null,sources=p_sources,
        collected_at=case when p_failed<4 then started_at else collected_at end
    where singleton and run_id=p_id and started_at>now() - interval '5 minutes'
    returning collected_at into stamp;
  if not found then return false; end if;
  if stamp is not null then
    insert into public.market_price_snapshot (singleton,source_at,failed_sources,variants)
      values(true,stamp,p_failed,p_variants)
    on conflict (singleton) do update set source_at=excluded.source_at,failed_sources=excluded.failed_sources,
      variants=excluded.variants;
  end if;
  return true;
end $$;

create function public.market_collect_status()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare state public.market_collector_state%rowtype;
begin
  if not public.has_role('owner','manager','seller','storekeeper') then
    raise insufficient_privilege using message = 'Нет доступа к сбору цен';
  end if;
  select * into state from public.market_collector_state where singleton;
  return jsonb_build_object('startedAt',state.started_at,'collectedAt',state.collected_at,
    'running',state.run_id is not null and state.started_at > now() - interval '5 minutes',
    'sources',(select coalesce(jsonb_agg( jsonb_build_object('id',s->>'id','name',s->>'name',
      'status',s->>'status','checkedAt',s->>'checkedAt','error',s->>'error','count',
      case when jsonb_typeof(s->'rows')='array' then jsonb_array_length(s->'rows') else 0 end)), '[]'::jsonb)
      from jsonb_array_elements(state.sources) s));
end $$;
revoke all on function public.market_collect_begin(uuid),public.market_collect_finish(uuid,jsonb,jsonb,integer),
  public.market_collect_status() from public, anon, authenticated, service_role;
grant execute on function public.market_collect_begin(uuid),public.market_collect_finish(uuid,jsonb,jsonb,integer) to service_role;
grant execute on function public.market_collect_status() to authenticated;

create or replace function public.bot_market_prices_publish(p_source_at timestamptz, p_failed_sources integer, p_variants jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare saved boolean; collector_at timestamptz;
begin
  select collected_at into collector_at from public.market_collector_state where singleton for update;
  if collector_at is not null then return jsonb_build_object('saved', false); end if;
  if p_source_at is null or not isfinite(p_source_at) or p_source_at > now() + interval '5 minutes'
    or p_failed_sources is null or p_failed_sources not between 0 and 12
    or jsonb_typeof(p_variants) is distinct from 'array' then
    raise exception 'Некорректный срез цен';
  end if;
  if jsonb_array_length(p_variants) > 8000 then raise exception 'Слишком большой срез цен'; end if;
  insert into public.market_price_snapshot as current_snapshot (singleton, source_at, failed_sources, variants)
    values (true, p_source_at, p_failed_sources, p_variants)
  on conflict (singleton) do update set source_at = excluded.source_at,
    failed_sources = excluded.failed_sources, variants = excluded.variants
  where current_snapshot.source_at < excluded.source_at;
  saved := found;
  return jsonb_build_object('saved', saved);
end $$;

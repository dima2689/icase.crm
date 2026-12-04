-- Общий список конкурентов. Не выдаём прямой доступ на запись к таблице.
create table public.market_competitors (
  id text primary key,
  name text not null check(char_length(name) between 2 and 60),
  origin text not null unique check(char_length(origin) <= 261),
  kind text not null check(kind in ('builtin','woo-store')),
  enabled boolean not null default true,
  enabled_since timestamptz
);
create unique index market_competitors_name_ci on public.market_competitors(lower(name));
alter table public.market_competitors enable row level security;
revoke all on public.market_competitors from public, anon, authenticated, service_role;
insert into public.market_competitors(id,name,origin,kind) values
  ('iphoriya','iPhoriya','https://iphoriya.ru','builtin'),
  ('upgrade','Апгрейд Дзержинск','https://dzerzhinsk.upgrade33.ru','builtin'),
  ('histore','Hi Store (Самара)','https://hi-stores.ru','builtin'),
  ('gstore52','GStore52','https://t.me','builtin');

create function public.market_competitor_add(p_name text,p_origin text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare
  label text := btrim(coalesce(p_name,''));
  site text := lower(btrim(coalesce(p_origin,'')));
begin
  if not public.has_role('owner','manager') then raise insufficient_privilege using message='Нет доступа к настройке конкурентов'; end if;
  if char_length(label) not between 2 and 60 or label ~ '[[:cntrl:]]' then raise exception 'Укажи название от 2 до 60 символов'; end if;
  if char_length(site)>261 or site !~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$'
    or site ~ '\.(localhost|local|internal|invalid|test|onion|example)$' then raise exception 'Укажи публичный HTTPS-адрес магазина'; end if;
  perform 1 from public.market_collector_state where singleton for update;
  if exists(select 1 from public.market_competitors where lower(name)=lower(label) or origin=site) then
    raise exception 'Магазин с таким названием или адресом уже есть';
  end if;
  if (select count(*) from public.market_competitors where kind='woo-store' and enabled)>=3 then raise exception 'Можно отслеживать до трёх добавленных магазинов одновременно'; end if;
  insert into public.market_competitors(id,name,origin,kind,enabled_since) values('custom-'||gen_random_uuid(),label,site,'woo-store',now());
  update public.market_collector_state set run_id=null,started_at=null,failure_stage=null where singleton;
end $$;

create function public.market_competitor_set_enabled(p_id text,p_enabled boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare config public.market_competitors%rowtype;
begin
  if not public.has_role('owner','manager') then raise insufficient_privilege using message='Нет доступа к настройке конкурентов'; end if;
  perform 1 from public.market_collector_state where singleton for update;
  select * into config from public.market_competitors where id=p_id;
  if not found or p_enabled is null then raise exception 'Конкурент не найден'; end if;
  if config.enabled=p_enabled then return; end if;
  if p_enabled and config.kind='woo-store' and (select count(*) from public.market_competitors where kind='woo-store' and enabled)>=3 then
    raise exception 'Можно отслеживать до трёх добавленных магазинов одновременно';
  end if;
  update public.market_competitors set enabled=p_enabled,enabled_since=now() where id=p_id;
  update public.market_collector_state set run_id=null,started_at=null,failure_stage=null,
    sources=case when p_enabled then (select coalesce(jsonb_agg(s),'[]'::jsonb)
      from jsonb_array_elements(sources) s where s->>'id' is distinct from p_id) else sources end
    where singleton;
end $$;

revoke all on function public.market_competitor_add(text,text),public.market_competitor_set_enabled(text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.market_competitor_add(text,text),public.market_competitor_set_enabled(text,boolean) to authenticated;

create or replace function public.market_collect_begin(p_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare previous jsonb;
begin
  update public.market_collector_state set run_id=p_id,started_at=now(),failure_stage=null
    where singleton and p_id is not null and (started_at is null or started_at < now() - interval '5 minutes')
    returning sources into previous;
  if not found then return null; end if;
  return jsonb_build_object('sources',previous,'competitors',
    (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'origin',origin,'kind',kind) order by id),'[]'::jsonb)
      from public.market_competitors where enabled));
end
$$;

create or replace function public.market_collect_finish(p_id uuid,p_sources jsonb,p_variants jsonb,p_failed integer)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare
  stamp timestamptz;
  previous timestamptz;
  expected integer;
begin
  select started_at,collected_at into stamp,previous from public.market_collector_state
    where singleton and run_id=p_id and started_at>now()-interval '5 minutes' for update;
  if not found then return false; end if;
  select count(*) into expected from public.market_competitors where enabled;
  if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_typeof(p_variants) is distinct from 'array'
    or p_failed is null or p_failed not between 0 and expected then raise exception 'Некорректный срез'; end if;
  if jsonb_array_length(p_sources)<>expected or jsonb_array_length(p_variants)>8000 or
    (select count(distinct c.id) from jsonb_array_elements(p_sources) s join public.market_competitors c on c.id=s->>'id' and c.enabled)<>expected
    then raise exception 'Некорректный состав среза'; end if;
  update public.market_collector_state set run_id=null,sources=p_sources,
    collected_at=case when p_failed<expected then stamp else previous end where singleton;
  if expected>0 and (previous is not null or p_failed<expected) then
    insert into public.market_price_snapshot(singleton,source_at,failed_sources,variants)
      values(true,case when p_failed<expected then stamp else previous end,p_failed,p_variants)
      on conflict (singleton) do update set source_at=excluded.source_at,failed_sources=excluded.failed_sources,variants=excluded.variants;
  end if;
  return true;
end $$;

create or replace function public.market_collect_status()
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  state public.market_collector_state%rowtype;
  active boolean;
begin
  if not public.has_role('owner','manager','seller','storekeeper') then raise insufficient_privilege using message='Нет доступа к сбору цен'; end if;
  select * into state from public.market_collector_state where singleton;
  active:=state.run_id is not null and state.started_at>now()-interval '5 minutes';
  return jsonb_build_object('startedAt',state.started_at,'collectedAt',state.collected_at,'running',active,
    'failureStage',case when state.run_id is not null and not active then 'interrupted' else state.failure_stage end,
    'sources',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'enabled',c.enabled,'kind',c.kind,
      'origin',c.origin,'status',s->>'status',
      'checkedAt',s->>'checkedAt','error',s->>'error','count',
      case when jsonb_typeof(s->'rows')='array' then jsonb_array_length(s->'rows') else 0 end)
      order by not c.enabled,c.kind,lower(c.name)), '[]'::jsonb)
      from public.market_competitors c left join lateral (
        select s from jsonb_array_elements(state.sources) s where s->>'id'=c.id limit 1
      ) last_result on true));
end $$;

create or replace function public.market_prices_search(p_query text default '')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  snapshot public.market_price_snapshot%rowtype;
  query text := btrim(coalesce(p_query, ''));
  items jsonb := '[]'::jsonb;
  more boolean := false;
  failed integer := 0;
  no_sources boolean;
begin
  if not public.has_role('owner', 'manager', 'seller', 'storekeeper') then
    raise insufficient_privilege using message = 'Нет доступа к ценам конкурентов';
  end if;
  if length(query) > 100 then raise exception 'Слишком длинный запрос'; end if;
  select not exists(select 1 from public.market_competitors where enabled) into no_sources;
  select * into snapshot from public.market_price_snapshot where singleton;
  if not found then return jsonb_build_object('sourceAt', null, 'items', items, 'more', false, 'noSources', no_sources); end if;
  select case when jsonb_array_length(state.sources)=0 and not exists(select 1 from public.market_competitors where not enabled)
    then snapshot.failed_sources else (select count(*) from jsonb_array_elements(state.sources) s
    join public.market_competitors c on c.id=s->>'id' and c.enabled where s->>'status'='error') end
    into failed from public.market_collector_state state where singleton;
  if length(query) >= 2 and not no_sources then
    -- Слова ищутся как текст. 256 ГБ и 256GB совпадают, но 1 ТБ и 1 ГБ не смешиваются.
    with words as (
      select word from regexp_split_to_table(regexp_replace(regexp_replace(
        lower(translate(query, 'Ёё', 'Ее')), '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'
        ), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g'), '[[:space:][:punct:]]+') as word
      where word <> ''
    ), matching as (
      select jsonb_set(item,'{offers}',tracked.offers) as item
        from jsonb_array_elements(snapshot.variants) as item
        cross join lateral (select regexp_replace(regexp_replace(
          lower(translate(concat_ws(' ', item->>'model', item->>'memory', item->>'variant', item->>'color'), 'Ёё', 'Ее')),
          '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g') as value) as normalized
        cross join lateral (select jsonb_agg(offer order by ordinal) as offers
          from jsonb_array_elements(case when jsonb_typeof(item->'offers')='array' then item->'offers' else '[]'::jsonb end)
            with ordinality as available(offer,ordinal)
          join public.market_competitors c on c.enabled and (c.enabled_since is null or snapshot.source_at>=c.enabled_since)
            and (c.id=offer->>'sourceId' or (offer->>'sourceId' is null and lower(c.name)=lower(offer->>'shop')))
        ) tracked
       where tracked.offers is not null and exists (select 1 from words)
         and case
           when lower(query) ~ '\msim[[:space:]]*\+[[:space:]]*esim\M' then lower(item->>'variant') = 'sim+esim'
           when lower(query) ~ '\mesim\M' then lower(item->>'variant') = 'esim'
           else true
         end
         and not exists (select 1 from words where strpos(normalized.value, word) = 0)
       order by lower(item->>'model'), item->>'memory', item->>'variant', item->>'color'
       limit 41
    )
    select coalesce(jsonb_agg(item), '[]'::jsonb) into items from matching;
    if jsonb_array_length(items) > 40 then
      more := true;
      items := items - 40;
    end if;
  end if;
  return jsonb_build_object('sourceAt', snapshot.source_at, 'failedSources', failed,
    'items', items, 'more', more, 'noSources', no_sources);
end $$;

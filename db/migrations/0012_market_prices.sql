-- Срез розничных предложений бота. Не связан с изменением цен CRM.
create table public.market_price_snapshot (
  singleton boolean primary key default true check (singleton),
  source_at timestamptz not null,
  failed_sources integer not null check (failed_sources between 0 and 12),
  variants jsonb not null check (jsonb_typeof(variants) = 'array')
);
alter table public.market_price_snapshot enable row level security;
revoke all on public.market_price_snapshot from public, anon, authenticated, service_role;

create function public.bot_market_prices_publish(p_source_at timestamptz, p_failed_sources integer, p_variants jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare saved boolean;
begin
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
revoke all on function public.bot_market_prices_publish(timestamptz,integer,jsonb) from public, anon, authenticated;
grant execute on function public.bot_market_prices_publish(timestamptz,integer,jsonb) to service_role;

create function public.market_prices_search(p_query text default '')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  snapshot public.market_price_snapshot%rowtype;
  query text := btrim(coalesce(p_query, ''));
  items jsonb := '[]'::jsonb;
  more boolean := false;
begin
  if not public.has_role('owner', 'manager', 'seller', 'storekeeper') then
    raise insufficient_privilege using message = 'Нет доступа к ценам конкурентов';
  end if;
  if length(query) > 100 then raise exception 'Слишком длинный запрос'; end if;
  select * into snapshot from public.market_price_snapshot where singleton;
  if not found then return jsonb_build_object('sourceAt', null, 'items', items, 'more', false); end if;
  if length(query) >= 2 then
    -- Слова ищутся как текст. 256 ГБ и 256GB совпадают, но 1 ТБ и 1 ГБ не смешиваются.
    with words as (
      select word from regexp_split_to_table(regexp_replace(regexp_replace(
        lower(translate(query, 'Ёё', 'Ее')), '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'
        ), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g'), '[[:space:][:punct:]]+') as word
      where word <> ''
    ), matching as (
      select item
        from jsonb_array_elements(snapshot.variants) as item
        cross join lateral (select regexp_replace(regexp_replace(
          lower(translate(concat_ws(' ', item->>'model', item->>'memory', item->>'variant', item->>'color'), 'Ёё', 'Ее')),
          '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g') as value) as normalized
       where exists (select 1 from words)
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
  return jsonb_build_object('sourceAt', snapshot.source_at, 'failedSources', snapshot.failed_sources,
    'items', items, 'more', more);
end $$;
revoke all on function public.market_prices_search(text) from public, anon, authenticated, service_role;
grant execute on function public.market_prices_search(text) to authenticated;

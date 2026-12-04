begin;
insert into auth.users(id) values ('b1050000-0000-4000-8000-000000000001'),('b1050000-0000-4000-8000-000000000002');
insert into public.staff(id,full_name,role) values
  ('b1050000-0000-4000-8000-000000000001','Управляющий теста','manager'),
  ('b1050000-0000-4000-8000-000000000002','Продавец теста','seller');
delete from public.market_price_snapshot;
update public.market_collector_state set run_id=null,started_at=null,collected_at=null,sources='[]';
insert into public.market_price_snapshot(singleton,source_at,failed_sources,variants)
select true,now()-interval '1 minute',0,
  jsonb_agg(jsonb_build_object('model','iPhone A'||n,'offers','[{"sourceId":"upgrade","shop":"Апгрейд Дзержинск","price":98000}]'::jsonb))
  || '[{"model":"iPhone Z","offers":[{"shop":"iPhoriya","price":101000},{"sourceId":"upgrade","shop":"Апгрейд Дзержинск","price":99000}]}]'::jsonb
from generate_series(1,44) n;

do $$
begin
  if has_function_privilege('anon','public.market_competitor_add(text,text)','execute')
    or has_table_privilege('authenticated','public.market_competitors','insert') then
    raise exception 'Лишние права на настройки рынка'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1050000-0000-4000-8000-000000000002',true);
do $$ begin
  perform public.market_competitor_set_enabled('upgrade',false);
  raise exception 'Продавец смог изменить общий список';
exception when insufficient_privilege then null; end $$;
reset role;

set local role service_role;
select public.market_collect_begin('b1050000-0000-4000-8000-000000000003');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1050000-0000-4000-8000-000000000001',true);
select public.market_competitor_set_enabled('upgrade',false);
do $$
declare result jsonb := public.market_prices_search('iPhone');
begin
  if jsonb_array_length(result->'items')<>1 or (result->>'more')::boolean
    or result #>> '{items,0,model}' is distinct from 'iPhone Z'
    or jsonb_array_length(result #> '{items,0,offers}')<>1
    or result #>> '{items,0,offers,0,shop}' is distinct from 'iPhoriya' then
    raise exception 'Отбор активных магазинов не применён до ограничения выдачи'; end if;
end $$;
select public.market_competitor_add('Новый магазин','https://phones-shop.ru');
do $$ begin
  begin
    perform public.market_competitor_add('Дубликат','https://phones-shop.ru');
    raise exception 'Дубликат принят';
  exception when raise_exception then
    if sqlerrm <> 'Магазин с таким названием или адресом уже есть' then raise; end if;
  end;
  begin
    perform public.market_competitor_add('Частный адрес','https://127.0.0.1');
    raise exception 'Частный адрес принят';
  exception when raise_exception then
    if sqlerrm <> 'Укажи публичный HTTPS-адрес магазина' then raise; end if;
  end;
end $$;
reset role;

set local role service_role;
do $$
declare seed jsonb;
begin
  if public.market_collect_finish('b1050000-0000-4000-8000-000000000003','[]','[]',0) then
    raise exception 'Результат предыдущей настройки не отброшен'; end if;
  seed:=public.market_collect_begin('b1050000-0000-4000-8000-000000000004');
  if jsonb_array_length(seed->'competitors') is distinct from 4
    or seed->'competitors' @> '[{"id":"upgrade"}]'::jsonb
    or not (seed->'competitors' @> '[{"name":"Новый магазин","kind":"woo-store"}]'::jsonb) then
    raise exception 'Сборщик получил неправильный список'; end if;
end $$;
reset role;

set local role authenticated;
select public.market_competitor_set_enabled('upgrade',true);
do $$
declare result jsonb := public.market_prices_search('iPhone');
begin
  if jsonb_array_length(result->'items')<>1 or jsonb_array_length(result #> '{items,0,offers}')<>1 then
    raise exception 'Старая цена стала активной до нового сбора'; end if;
end $$;
do $$
declare store jsonb;
begin
  for store in select * from jsonb_array_elements(public.market_collect_status()->'sources') loop
    perform public.market_competitor_set_enabled(store->>'id',false);
  end loop;
  if public.market_prices_search('iPhone')->>'noSources' is distinct from 'true' then
    raise exception 'Пустой список не обработан'; end if;
end $$;
rollback;

-- psql -v ON_ERROR_STOP=1 -f db/tests/market_prices.sql после миграций.
-- Все тестовые данные и изменения среза откатываются.
begin;
insert into auth.users(id) values ('b1020000-0000-4000-8000-000000000001'), ('b1020000-0000-4000-8000-000000000002');
insert into public.staff(id, full_name, role) values
  ('b1020000-0000-4000-8000-000000000001', 'Тестовый продавец', 'seller'),
  ('b1020000-0000-4000-8000-000000000002', 'Тестовый мастер', 'master');

set local role service_role;
do $$
declare saved jsonb;
begin
  saved := public.bot_market_prices_publish(now(), 1, '[
    {"model":"iPhone 17 Pro","memory":"256GB","variant":"eSIM","color":"Синий","offers":[]},
    {"model":"iPhone 17 Pro","memory":"256GB","variant":"SIM+eSIM","color":"Синий","offers":[]},
    {"model":"iPhone 17 Pro","memory":"1 ТБ","variant":"SIM+eSIM","color":"Синий","offers":[]},
    {"model":"iPhone 17 Pro","memory":"1 ГБ","variant":"SIM+eSIM","color":"Синий","offers":[]},
    {"model":"Pixel 10","memory":"256GB","variant":"eSIM","color":"Белый","offers":[]}
  ]');
  if saved->>'saved' <> 'true' then raise exception 'Срез не принят'; end if;
  saved := public.bot_market_prices_publish(now() - interval '1 minute', 0, '[]');
  if saved->>'saved' <> 'false' then raise exception 'Старый срез перезаписал свежий'; end if;
end $$;
reset role;

do $$
begin
  if has_table_privilege('authenticated', 'public.market_price_snapshot', 'select')
    or has_function_privilege('anon', 'public.market_prices_search(text)', 'execute')
    or has_function_privilege('authenticated', 'public.bot_market_prices_publish(timestamptz,integer,jsonb)', 'execute') then
    raise exception 'Лишние права на снимок';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1020000-0000-4000-8000-000000000001', true);
do $$
declare result jsonb;
begin
  result := public.market_prices_search('*');
  if jsonb_array_length(result->'items') <> 5 or coalesce((result->>'more')::boolean, true) then
    raise exception 'Полная выгрузка среза (*) вернула неверный объём';
  end if;
  result := public.market_prices_search('iPhone 17 Pro 256 гб eSIM');
  if result->>'failedSources' <> '1' or jsonb_array_length(result->'items') <> 1
    or result #>> '{items,0,memory}' <> '256GB' or result #>> '{items,0,variant}' <> 'eSIM' then
    raise exception 'Не найдена точная память или SIM-версия';
  end if;
  result := public.market_prices_search('iphone 256GB SIM + eSIM');
  if jsonb_array_length(result->'items') <> 1 or result #>> '{items,0,variant}' <> 'SIM+eSIM' then
    raise exception 'SIM+eSIM смешана с eSIM';
  end if;
  result := public.market_prices_search('iphone 1tb');
  if jsonb_array_length(result->'items') <> 1 or result #>> '{items,0,memory}' <> '1 ТБ' then
    raise exception 'Поиск смешал терабайты и гигабайты';
  end if;
  if jsonb_array_length(public.market_prices_search('%%')->'items') <> 0 then
    raise exception 'Символы запроса обработаны как шаблон';
  end if;
end $$;
select set_config('request.jwt.claim.sub', 'b1020000-0000-4000-8000-000000000002', true);
do $$
begin
  perform public.market_prices_search('iphone');
  raise exception 'Пользователь не из торговой роли получил доступ';
exception when insufficient_privilege then
  null;
end $$;
-- Replacing the same file must not shift the supplier's validity interval.
reset role;
insert into auth.users(id) values ('b1020000-0000-4000-8000-000000000003');
insert into public.staff(id,full_name,role) values ('b1020000-0000-4000-8000-000000000003','QA прайс','manager');
insert into public.suppliers(id,name) values ('b1020000-0000-4000-8000-000000000004','QA прайс');
set local role authenticated;
select set_config('request.jwt.claim.sub','b1020000-0000-4000-8000-000000000003',true);
set local timezone='America/Los_Angeles';
do $$
declare sid uuid:='b1020000-0000-4000-8000-000000000004';
  rows_in jsonb:='[{"name":"QA","price":"105000","stock":"есть","published_at":"2026-02-01T11:00:00+03:00","valid_until":"2026-02-01T18:00:00+03:00"}]';
begin
  for i in 1..2 loop
    perform public.supplier_price_load(sid,rows_in);
    if (select count(*) from public.supplier_prices where supplier_id=sid)<>1 or not exists(
      select from public.supplier_prices where supplier_id=sid and published_at=rows_in->0->>'published_at'
        and valid_until=rows_in->0->>'valid_until' and valid_until::timestamptz='2026-02-01 15:00Z'::timestamptz
    ) then raise exception 'Срок прайса изменился при импорте'; end if;
  end loop;
  perform public.supplier_price_load(sid,'[{"name":"Старый файл","price":85000}]','append');
  if not exists(select from public.supplier_prices where supplier_id=sid and price=85000
    and published_at is null and valid_until is null) then raise exception 'Импорт подменил дату источника'; end if;
end $$;
rollback;

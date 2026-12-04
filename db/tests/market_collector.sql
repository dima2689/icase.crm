begin;
insert into auth.users(id) values ('b1030000-0000-4000-8000-000000000001'),('b1030000-0000-4000-8000-000000000002');
insert into public.staff(id,full_name,role) values
  ('b1030000-0000-4000-8000-000000000001','Продавец теста','seller'),
  ('b1030000-0000-4000-8000-000000000002','Мастер теста','master');
delete from public.market_price_snapshot;
update public.market_collector_state set run_id=null,started_at=null,collected_at=null,sources='[]';

do $$
begin
  if has_table_privilege('authenticated','public.market_collector_state','select')
    or has_function_privilege('authenticated','public.market_collect_begin(uuid)','execute')
    or has_function_privilege('authenticated','public.market_collect_abort(uuid,text)','execute')
    or has_function_privilege('anon','public.market_collect_status()','execute') then
    raise exception 'У сборщика лишние права';
  end if;
end $$;

set local role service_role;
do $$
declare
  job uuid := 'b1030000-0000-4000-8000-000000000003';
  other uuid := 'b1030000-0000-4000-8000-000000000004';
  sources jsonb := '[{"id":"upgrade","name":"Апгрейд","status":"ok","rows":[{"price":100000}],"checkedAt":"2026-01-01"},{"id":"iphoriya","status":"error"},{"id":"histore","status":"error"},{"id":"gstore52","status":"error"}]';
  variants jsonb := '[{"model":"iPhone 17 Pro","memory":"256GB","variant":"eSIM","color":"Синий","offers":[]}]';
begin
  if public.market_collect_begin(job)->'sources' is distinct from '[]'::jsonb then raise exception 'Не начался сбор'; end if;
  if public.market_collect_begin(other) is not null then raise exception 'Начался повторный сбор'; end if;
  if public.market_collect_finish(other,sources,variants,0) then raise exception 'Принят устаревший результат'; end if;
  if not public.market_collect_finish(job,sources,variants,3) then raise exception 'Частичный результат не сохранён'; end if;
  if (public.bot_market_prices_publish(now()+interval '1 second',0,'[]')->>'saved')::boolean then
    raise exception 'Бот перезаписал самостоятельный срез';
  end if;
end $$;
reset role;

update public.market_collector_state set started_at=now()-interval '6 minutes';
set local role service_role;
do $$
declare job uuid := 'b1030000-0000-4000-8000-000000000005';
begin
  if public.market_collect_begin(job) is null then raise exception 'Ограничение не истекло'; end if;
  if not public.market_collect_finish(job,'[{"id":"upgrade","name":"Апгрейд","status":"error","rows":[{"price":100000}]},{"id":"iphoriya","status":"error"},{"id":"histore","status":"error"},{"id":"gstore52","status":"error"}]',
    '[{"model":"iPhone 17 Pro","memory":"256GB","variant":"eSIM","offers":[{"sourceId":"upgrade","shop":"Апгрейд Дзержинск","price":100000,"eligible":false}]}]',4) then
    raise exception 'Состояние источников не сохранено';
  end if;
end $$;
reset role;

update public.market_collector_state set started_at=now()-interval '6 minutes';
set local role service_role;
do $$
declare job uuid := 'b1030000-0000-4000-8000-000000000006';
begin
  if public.market_collect_begin(job) is null then raise exception 'Не начался пробный сбор'; end if;
  if public.market_collect_abort('b1030000-0000-4000-8000-000000000007','save') then
    raise exception 'Чужой сбор отменён';
  end if;
  if not public.market_collect_abort(job,'save') then raise exception 'Ошибка не сохранена'; end if;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','b1030000-0000-4000-8000-000000000001',true);
do $$
declare state jsonb; snapshot jsonb; upgrade jsonb;
begin
  state:=public.market_collect_status();
  snapshot:=public.market_prices_search('iPhone 17 Pro');
  select item into upgrade from jsonb_array_elements(state->'sources') item where item->>'id'='upgrade';
  if state->>'failureStage' is distinct from 'save' or (state->>'running')::boolean is distinct from false
    or upgrade->>'status' is distinct from 'error' or upgrade->'rows' is not null
    or snapshot->>'failedSources'<>'4' or jsonb_array_length(snapshot->'items')<>1
    or snapshot #>> '{items,0,offers,0,eligible}'<>'false' then
    raise exception 'Старая цена потеряна, признана новой или раскрыты сырые данные';
  end if;
end $$;
select set_config('request.jwt.claim.sub','b1030000-0000-4000-8000-000000000002',true);
do $$
begin
  perform public.market_collect_status();
  raise exception 'Мастер получил доступ';
exception when insufficient_privilege then
  null;
end $$;
rollback;

-- Disposable CI only. Roll back unless the backup test explicitly keeps this fixture.
begin;
insert into auth.users(id) values ('e0180000-0000-4000-8000-000000000001'),('e0180000-0000-4000-8000-000000000002');
insert into public.staff(id,full_name,role) values
  ('e0180000-0000-4000-8000-000000000001','Сотрудник теста повтора','owner'),
  ('e0180000-0000-4000-8000-000000000002','Другой сотрудник теста повтора','owner');
insert into public.points(id,name) values ('e0180000-0000-4000-8000-000000000010','Тест повтора оплаты');
insert into public.warehouses(id,name,point_id) values
  ('e0180000-0000-4000-8000-000000000020','Тест повтора — первый склад','e0180000-0000-4000-8000-000000000010'),
  ('e0180000-0000-4000-8000-000000000021','Тест повтора — второй склад','e0180000-0000-4000-8000-000000000010');
update public.points set cash_wh='e0180000-0000-4000-8000-000000000020' where id='e0180000-0000-4000-8000-000000000010';
insert into public.products(id,name,sku,price,track_serial)
  values ('e0180000-0000-4000-8000-000000000030','Синтетический кабель','CI-POS-RETRY',100,false);
insert into public.stock(product_id,warehouse_id,qty) values
  ('e0180000-0000-4000-8000-000000000030','e0180000-0000-4000-8000-000000000020',5);
insert into public.shifts(point_id,num,open_cash) values ('e0180000-0000-4000-8000-000000000010','Смена теста повтора',0);
set local role authenticated;
select set_config('request.jwt.claim.sub','e0180000-0000-4000-8000-000000000001',true);

do $assert$
declare
  point constant uuid := 'e0180000-0000-4000-8000-000000000010';
  request constant uuid := 'e0180000-0000-4000-8000-000000000041';
  next_try constant uuid := 'e0180000-0000-4000-8000-000000000042';
  payload constant jsonb := '{
    "p_wh":"e0180000-0000-4000-8000-000000000020",
    "p_items":[{"product_id":"e0180000-0000-4000-8000-000000000030","qty":1,"price":100,"discount":0}],
    "p_payments":[{"method":"card","amount":100}]
  }';
  found_result jsonb;
  actual_id uuid;
  receipt text; returned uuid; sale_line bigint;
begin
  if public.pos_checkout_result(point, request) <> '{"state":"missing"}'::jsonb then raise exception 'Новый ID уже занят'; end if;
  -- Deliberately ignore the first RPC response; look up the posted receipt.
  perform public.create_pos_sale_once(point,request,payload);
  found_result := public.pos_checkout_result(point,request);
  actual_id := (found_result->>'sale_id')::uuid;
  if found_result->>'state' is distinct from 'committed' or actual_id is null then raise exception 'Результат не сохранён'; end if;
  update public.points set cash_wh='e0180000-0000-4000-8000-000000000021' where id=point;
  if public.create_pos_sale_once(point,request,payload) is distinct from actual_id then raise exception 'Создан второй чек'; end if;
  if public.pos_checkout_cancel_pending(point,request) <> found_result then raise exception 'Проведённый чек нельзя отменить как попытку'; end if;
  begin
    perform public.create_pos_sale_once(point,request,payload || '{"p_discount":1}');
    raise exception 'Приняли изменённый состав';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_pos_sale_once(point,next_try,payload);
    raise exception 'Новый чек прошёл со старым складом';
  exception when check_violation then null;
  end;
  if public.pos_checkout_cancel_pending(point,next_try) <> '{"state":"cancelled"}'::jsonb then raise exception 'Попытка не отменена'; end if;
  begin
    perform public.create_pos_sale_once(point,next_try,payload || '{"p_wh":"e0180000-0000-4000-8000-000000000021"}');
    raise exception 'Отменённая попытка провела запоздалую продажу';
  exception when invalid_parameter_value then null;
  end;
  select s.num into strict receipt from public.sales s where s.id=actual_id;
  if (select count(*) from public.sales s where s.point_id=point)<>1
    or (select qty from public.stock where product_id='e0180000-0000-4000-8000-000000000030' and warehouse_id='e0180000-0000-4000-8000-000000000020') is distinct from 4
    or (select count(*) from public.stock_movements where ref=receipt and type='sale')<>1
    or (select count(*) from public.sale_payments where sale_id=actual_id)<>1
    or (select count(*) from public.cash_ops where ref=receipt and type='sale')<>1
    or (select count(*) from public.audit_log where ref=receipt and action='Продажа')<>1
    or (select count(*) from public.integration_jobs j where j.target='kassa' and j.action='sale_receipt' and j.payload->>'sale_id'=actual_id::text)<>1 then
    raise exception 'Повтор оставил лишнюю запись по продаже, остатку или оплате';
  end if;
  -- Returning a posted receipt still uses its historical warehouse, not
  -- the replacement cash warehouse introduced after the original sale.
  select i.id into strict sale_line from public.sale_items i where i.sale_id=actual_id;
  returned := public.create_return(actual_id,jsonb_build_array(jsonb_build_object('sale_item_id',sale_line,'qty',1)),
    100,'card','Синтетический возврат после смены склада');
  if not exists (select from public.returns r where r.id=returned and r.warehouse_id='e0180000-0000-4000-8000-000000000020')
    or (select qty from public.stock where product_id='e0180000-0000-4000-8000-000000000030' and warehouse_id='e0180000-0000-4000-8000-000000000020') is distinct from 5
    or public.create_pos_sale_once(point,request,payload) is distinct from actual_id then
    raise exception 'Возврат перестал работать или повтор создал новую продажу после возврата';
  end if;
  perform set_config('request.jwt.claim.sub','e0180000-0000-4000-8000-000000000002',true);
  if public.pos_checkout_result(point,request) <> '{"state":"missing"}'::jsonb then raise exception 'Чужая кассовая попытка видна'; end if;
  if has_table_privilege('authenticated','public.pos_checkout_recovery','select')
    or has_function_privilege('anon','public.create_pos_sale_once(uuid,uuid,jsonb,numeric)','execute') then
    raise exception 'Лишний доступ к кассовой попытке';
  end if;
end;
$assert$;
\if :{?keep_recovery_fixture}
  \if :keep_recovery_fixture
    commit;
  \else
    rollback;
  \endif
\else
  rollback;
\endif

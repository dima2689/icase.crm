begin;

insert into auth.users(id) values
  ('b1070000-0000-4000-8000-000000000001'),
  ('b1070000-0000-4000-8000-000000000002');
insert into public.points(id, name, is_active) values
  ('b1070000-0000-4000-8000-000000000010', 'Тест: касса с действующим складом', true),
  ('b1070000-0000-4000-8000-000000000011', 'Тест: касса с отключённым складом', true),
  ('b1070000-0000-4000-8000-000000000012', 'Тест: касса с чужим складом', true),
  ('b1070000-0000-4000-8000-000000000013', 'Тест: закрытая точка', false);
insert into public.staff(id, full_name, role, point_id) values
  ('b1070000-0000-4000-8000-000000000001', 'Тестовый владелец кассы', 'owner', null),
  ('b1070000-0000-4000-8000-000000000002', 'Тестовый продавец кассы', 'seller', 'b1070000-0000-4000-8000-000000000011');
insert into public.warehouses(id, name, point_id, is_active) values
  ('b1070000-0000-4000-8000-000000000020', 'Тест: склад кассы', 'b1070000-0000-4000-8000-000000000010', true),
  ('b1070000-0000-4000-8000-000000000021', 'Тест: отключённый склад', 'b1070000-0000-4000-8000-000000000011', false),
  ('b1070000-0000-4000-8000-000000000022', 'Тест: второй склад точки', 'b1070000-0000-4000-8000-000000000010', true),
  ('b1070000-0000-4000-8000-000000000023', 'Тест: склад закрытой точки', 'b1070000-0000-4000-8000-000000000013', true);
update public.points p set cash_wh = w.id
from public.warehouses w
where w.point_id = p.id and w.id in (
  'b1070000-0000-4000-8000-000000000020',
  'b1070000-0000-4000-8000-000000000021',
  'b1070000-0000-4000-8000-000000000023'
);
update public.points set cash_wh = 'b1070000-0000-4000-8000-000000000020'
where id = 'b1070000-0000-4000-8000-000000000012';

insert into public.shifts(point_id, num, open_cash)
values ('b1070000-0000-4000-8000-000000000010', 'Тест: смена кассы', 0);
update public.settings set loyalty = '{"on":true,"earn_pct":0,"max_pay_pct":100,"welcome":50}' where id = 1;
insert into public.customers(id, name, phone)
values ('b1070000-0000-4000-8000-000000000030', 'Тестовый покупатель кассы', '9900001070');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1070000-0000-4000-8000-000000000001', true);

do $$
declare
  checkout_point constant uuid := 'b1070000-0000-4000-8000-000000000010';
  checkout_warehouse constant uuid := 'b1070000-0000-4000-8000-000000000020';
  checkout constant jsonb := '{
    "p_wh":"b1070000-0000-4000-8000-000000000020",
    "p_customer":"b1070000-0000-4000-8000-000000000030",
    "p_items":[{"name":"Тест: услуга кассы","kind":"service","qty":1,"price":100}],
    "p_payments":[{"method":"card","amount":100}]
  }';
  request_id constant uuid := 'b1070000-0000-4000-8000-000000000091';
  shift_id uuid := (select id from public.shifts where point_id=checkout_point and status='open');
  operator_id uuid := auth.uid();
  invalid record;
  checkout_sale uuid;
begin
  for invalid in select * from (values
    (checkout_point, null::uuid),
    (checkout_point, 'b1070000-0000-4000-8000-000000000022'::uuid),
    ('b1070000-0000-4000-8000-000000000011'::uuid, 'b1070000-0000-4000-8000-000000000021'::uuid),
    ('b1070000-0000-4000-8000-000000000012'::uuid, checkout_warehouse),
    ('b1070000-0000-4000-8000-000000000013'::uuid, 'b1070000-0000-4000-8000-000000000023'::uuid)
  ) as checks(point, warehouse) loop
    begin
      perform public.create_pos_sale(invalid.point, checkout || jsonb_build_object('p_wh', invalid.warehouse));
      raise exception 'Проведена продажа с недопустимым складом: %', invalid;
    exception when check_violation then
      if sqlerrm <> 'Для точки нужен действующий склад кассы' then raise; end if;
    end;
  end loop;

  if exists (select 1 from public.sales s where s.customer_id = (checkout->>'p_customer')::uuid) then
    raise exception 'Неверное назначение склада оставило чек';
  end if;

  checkout_sale := public.create_pos_sale(checkout_point, checkout || '{"p_payments":[{"method":"card","amount":70},{"method":"cash","amount":30}]}');
  if not exists (select 1 from public.sales s where s.id = checkout_sale and s.warehouse_id = checkout_warehouse
    and s.point_id = checkout_point and s.total = 100) then
    raise exception 'Смешанная оплата не проведена на выбранной точке';
  end if;

  checkout_sale := public.create_pos_sale(checkout_point, checkout || '{"p_payments":[{"method":"debt","amount":100}]}');
  if not exists (select 1 from public.debts d where d.sale_id = checkout_sale and d.amount = 100) then
    raise exception 'Продажа в долг не создала задолженность';
  end if;

  checkout_sale := public.create_pos_sale(checkout_point, checkout || '{"p_payments":[{"method":"card","amount":80}]}', 20);
  if not exists (select 1 from public.bonus_ops b where b.sale_id = checkout_sale and b.kind = 'spend' and b.amount = -20) then
    raise exception 'Продажа с бонусами не списала бонусы';
  end if;

  checkout_sale := public.sync_pos_sale(request_id, operator_id, checkout_point, shift_id, now(), checkout);
  if public.sync_pos_sale(request_id, operator_id, checkout_point, shift_id, now(), checkout) is distinct from checkout_sale
    or (select count(*) from public.sales s where s.customer_id = (checkout->>'p_customer')::uuid) <> 4 then
    raise exception 'Повтор создал второй чек';
  end if;
  begin
    perform public.sync_pos_sale(request_id, operator_id, checkout_point, shift_id, now(), checkout || '{"p_discount":1}');
    raise exception 'Принято изменение проведённого чека';
  exception when unique_violation then null;
  end;
  begin
    perform public.sync_pos_sale(gen_random_uuid(), operator_id, checkout_point, gen_random_uuid(), now(), checkout);
    raise exception 'Принята чужая смена';
  exception when check_violation then null;
  end;
  begin
    perform public.sync_pos_sale(gen_random_uuid(), gen_random_uuid(), checkout_point, shift_id, now(), checkout);
    raise exception 'Подмена кассира';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('anon','public.sync_pos_sale(uuid,uuid,uuid,uuid,timestamptz,jsonb)','execute')
    or has_table_privilege('authenticated','public.pos_receipt_requests','insert') then
    raise exception 'Нарушены права очереди';
  end if;

  if has_function_privilege('anon', 'public.create_pos_sale(uuid,jsonb,numeric)', 'execute') then
    raise exception 'Анонимный пользователь может вызвать продажу';
  end if;
end $$;

-- Same mixed receipt after the register reopens and loses a committed response.
savepoint offline_mixed;
reset role;
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  cashier uuid := 'b1070000-0000-4000-8000-000000000002';
  sh uuid := current_shift(pt);
  sku uuid; receipt uuid; req uuid := gen_random_uuid(); payload jsonb;
begin
  update staff set point_id=pt where id=cashier;
  insert into products(name,price,cost) values ('QA mixed',500,100) returning id into sku;
  insert into stock(product_id,warehouse_id,qty) values (sku,wh,2);
  payload:=jsonb_build_object('p_wh',wh,'p_items',jsonb_build_array(
      jsonb_build_object('product_id',sku,'qty',1,'price',500,'discount',0),
      jsonb_build_object('name','Наклейка стекла','kind','service','qty',1,'price',990,'discount',0)),
    'p_payments',jsonb_build_array(jsonb_build_object('method','cash','amount',1490)));
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',cashier::text,true);
  receipt:=sync_pos_sale(req,cashier,pt,sh,now(),payload);
  assert receipt=sync_pos_sale(req,cashier,pt,sh,now(),payload);
  reset role;
  assert (select count(*)=1 from pos_receipt_requests where request_id=req and sale_id=receipt);
  assert (select total=1490 from sales where id=receipt);
  assert (select count(*)=2 and count(*) filter(where kind='service' and price=990)=1 from sale_items where sale_id=receipt);
  assert (select count(*)=1 and sum(amount)=1490 from sale_payments where sale_id=receipt);
  assert (select count(*)=1 and sum(amount)=1490 from cash_ops where shift_id=sh and ref=(select num from sales where id=receipt));
  assert (select count(*)=1 from stock_movements where product_id=sku and qty=-1);
  assert (select qty=1 from stock where product_id=sku and warehouse_id=wh);
  assert (select count(*)=1 from audit_log where action='Продажа' and ref=(select num from sales where id=receipt));
end $$;
rollback to offline_mixed;

-- Cash checkout on a register upgraded from the removed 0043 body.
savepoint sale_upgrade;
reset role;
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  sh uuid := current_shift(pt);
  sku uuid; receipt uuid; req uuid := gen_random_uuid(); payload jsonb;
begin
  insert into products(name,price,cost) values ('QA cash',22900,12000) returning id into sku;
  insert into stock(product_id,warehouse_id,qty) values (sku,wh,1);
  payload:=jsonb_build_object('p_wh',wh,'p_discount',0,
    'p_items',jsonb_build_array(jsonb_build_object('product_id',sku,'qty',1,'price',22900,'discount',0)),
    'p_payments',jsonb_build_array(jsonb_build_object('method','cash','amount',22900)));
  set local role authenticated;
  receipt:=sync_pos_sale(req,auth.uid(),pt,sh,now(),payload);
  assert receipt=sync_pos_sale(req,auth.uid(),pt,sh,now(),payload);
  assert (select total from sales where id=receipt)=22900;
  assert (select count(*) from sale_payments where sale_id=receipt and method='cash' and amount=22900)=1;
  assert (select count(*) from cash_ops where ref=(select num from sales where id=receipt) and amount=22900)=1;
  assert (select count(*) from stock_movements where product_id=sku and qty=-1)=1;
  assert coalesce((select qty from stock where product_id=sku and warehouse_id=wh),0)=0;
end $$;
rollback to sale_upgrade;

-- Each tender is posted and refunded twice with the same request IDs.
savepoint register_tenders;
reset role;
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  sh uuid := current_shift(pt);
  sku uuid; receipt uuid; req uuid; payload jsonb; payments jsonb; lines jsonb;
  refund uuid; method pay_method; scenario text; before_cash numeric;
begin
  insert into products(name,price,cost) values ('QA tenders',500,100) returning id into sku;
  insert into stock(product_id,warehouse_id,qty) values (sku,wh,2);
  set local role authenticated;
  foreach scenario in array array['cash','card','sbp','transfer','mixed'] loop
    before_cash:=shift_expected_cash(sh);
    req:=gen_random_uuid();
    payments:=case when scenario='mixed' then '[{"method":"cash","amount":500},{"method":"card","amount":500}]'::jsonb
      else jsonb_build_array(jsonb_build_object('method',scenario,'amount',1000)) end;
    payload:=jsonb_build_object('p_wh',wh,'p_discount',0,
      'p_items',jsonb_build_array(jsonb_build_object('product_id',sku,'qty',2,'price',500,'discount',0)),
      'p_payments',payments);
    if scenario='transfer' then
      receipt:=create_pos_sale_once(req,pt,sh,payload);
      assert receipt=create_pos_sale_once(req,pt,sh,payload);
    else
      receipt:=sync_pos_sale(req,auth.uid(),pt,sh,now(),payload);
      assert receipt=sync_pos_sale(req,auth.uid(),pt,sh,now(),payload);
    end if;
    assert (select total from sales where id=receipt)=1000;
    assert (select sum(amount) from sale_payments where sale_id=receipt)=1000;
    assert (select count(*) from sale_payments where sale_id=receipt)=jsonb_array_length(payments);
    assert coalesce((select qty from stock where product_id=sku and warehouse_id=wh),0)=0;
    assert shift_expected_cash(sh)=before_cash+(case scenario when 'mixed' then 500 when 'cash' then 1000 else 0 end);
    lines:=jsonb_build_array(jsonb_build_object('sale_item_id',(select id from sale_items where sale_id=receipt),'qty',1));
    for n in 1..2 loop
      method:=(payments->(case when scenario='mixed' then n-1 else 0 end)->>'method')::pay_method;
      req:=gen_random_uuid();
      refund:=pos_return_once(req,sh,receipt,lines,500,method,'Возврат',wh,false,null);
      assert refund=pos_return_once(req,sh,receipt,lines,500,method,'Возврат',wh,false,null);
      assert (select sum(amount) from returns where sale_id=receipt)=500*n;
      assert (select qty from stock where product_id=sku and warehouse_id=wh)=n;
    end loop;
    assert shift_expected_cash(sh)=before_cash;
    assert (select count(*) from returns where sale_id=receipt)=2;
    assert not exists(
      select p.method,sum(p.amount) from sale_payments p where sale_id=receipt group by p.method
      except select p.method,sum(p.amount) from returns p where sale_id=receipt group by p.method
    );
    raise notice 'PASS checkout and refund %',scenario;
  end loop;
end $$;
rollback to register_tenders;

-- A later receipt must not replace the historical cost of the item being returned.
savepoint weighted_refunds;
reset role;
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  sh uuid := current_shift(pt);
  v_sku uuid; receipt uuid; req uuid; refund uuid; payments jsonb; lines jsonb;
  paid numeric; actual numeric;
begin
  foreach paid in array array[1000,0,300] loop
    insert into products(name,price,cost) values ('QA weighted refund',1000,70.25) returning id into v_sku;
    insert into stock(product_id,warehouse_id,qty) values (v_sku,wh,1);
    payments:='[]'::jsonb;
    if paid>0 then payments:=payments||jsonb_build_array(jsonb_build_object('method','card','amount',paid)); end if;
    if paid<1000 then payments:=payments||jsonb_build_array(jsonb_build_object('method','debt','amount',1000-paid)); end if;
    set local role authenticated;
    receipt:=create_pos_sale_once(gen_random_uuid(),pt,sh,jsonb_build_object('p_wh',wh,
      'p_customer','b1070000-0000-4000-8000-000000000030',
      'p_items',jsonb_build_array(jsonb_build_object('product_id',v_sku,'qty',1,'price',1000)),
      'p_payments',payments));
    perform save_stock_document(null,jsonb_build_object('type','in','wh_to',wh),
      jsonb_build_array(jsonb_build_object('product_id',v_sku,'qty',2,'cost',130.25)),true);
    reset role;
    assert (select cost=70.25 from sale_items where sale_id=receipt);
    assert (select cost=130.25 from products where id=v_sku);
    assert (select qty=2 from stock where product_id=v_sku and warehouse_id=wh);
    lines:=jsonb_build_array(jsonb_build_object('sale_item_id',(select id from sale_items where sale_id=receipt),'qty',1));
    req:=gen_random_uuid();
    set local role authenticated;
    refund:=pos_return_once(req,sh,receipt,lines,paid,'card','QA',wh,false,null);
    assert refund=pos_return_once(req,sh,receipt,lines,paid,'card','QA',wh,false,null);
    reset role;
    select cost into strict actual from products where id=v_sku;
    assert actual=110.25,format('weighted cost %s expected 110.25, paid %s',actual,paid);
    assert (select last_cost=130.25 from products where id=v_sku);
    assert (select cost=70.25 from sale_items where sale_id=receipt);
    assert (select qty=3 from stock where product_id=v_sku and warehouse_id=wh);
    assert (select count(*)=1 and sum(qty)=1 from stock_movements where product_id=v_sku and type='return');
    assert (select count(*)=1 and sum(amount)=1000 and sum(debt_offset)=1000-paid from returns where sale_id=receipt);
    assert (select coalesce(sum(amount),0)=1000-paid from debts where sale_id=receipt and status='cancelled');
    assert not exists(select from debts where sale_id=receipt and status='open');
    assert (select count(*)=case when paid=0 then 0 else 1 end and coalesce(sum(amount),0)=-paid
            from cash_ops where ref=(select num from returns where id=refund));
    raise notice 'PASS weighted full refund: paid=% cancelled=% cost=% qty=3 retry=unchanged',paid,1000-paid,actual;
  end loop;
end $$;
rollback to weighted_refunds;

-- A debt tender is not money received. Try the old full-price payout first.
savepoint debt_refunds;
reset role;
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  sh uuid := current_shift(pt);
  sku uuid; receipt uuid; req uuid; refund uuid; payments jsonb; lines jsonb;
  paid numeric; payout numeric; balance numeric; failures int:=0;
begin
  insert into products(name,price,cost) values ('QA debt refund',1000,100) returning id into sku;
  insert into stock(product_id,warehouse_id,qty) values (sku,wh,1);
  set local role authenticated;
  foreach paid in array array[0,300] loop
    payments:=jsonb_build_array(jsonb_build_object('method','debt','amount',1000-paid));
    if paid>0 then payments:=payments||jsonb_build_array(jsonb_build_object('method','card','amount',paid)); end if;
    receipt:=create_pos_sale_once(gen_random_uuid(),pt,sh,jsonb_build_object('p_wh',wh,
      'p_customer','b1070000-0000-4000-8000-000000000030',
      'p_items',jsonb_build_array(jsonb_build_object('product_id',sku,'qty',1,'price',1000,'discount',0)),
      'p_payments',payments));
    lines:=jsonb_build_array(jsonb_build_object('sale_item_id',(select id from sale_items where sale_id=receipt),'qty',1));
    assert (select sum(amount) from debts where sale_id=receipt and status='open')=1000-paid;
    assert coalesce((select sum(amount) from cash_ops where ref=(select num from sales where id=receipt)),0)=paid;
    req:=gen_random_uuid();
    begin
      refund:=pos_return_once(req,sh,receipt,lines,1000,'card','QA',wh,false,null);
      select -sum(amount) into payout from cash_ops where ref=(select num from returns where id=refund);
      select coalesce(sum(amount),0) into balance from debts where sale_id=receipt and status='open';
      raise notice 'UNSAFE paid=% refunded=% outstanding=%',paid,payout,balance;
      failures:=failures+1;
      continue;
    exception when check_violation then
      if sqlerrm not like 'Проверьте выплату по чеку с долгом%' then raise; end if;
    end;
    assert not exists(select from returns where sale_id=receipt);
    assert coalesce((select qty from stock where product_id=sku and warehouse_id=wh),0)=0;
    assert (select amount from debts where sale_id=receipt and status='open')=1000-paid;
    if paid>0 then
      begin
        perform pos_return_once(req,sh,receipt,lines,paid,'cash','QA',wh,false,null);
        raise exception 'Wrong refund tender accepted';
      exception when check_violation then
        if sqlerrm not like 'Проверьте выплату по чеку с долгом%' then raise; end if;
      end;
    end if;
    refund:=pos_return_once(req,sh,receipt,lines,paid,'card','QA',wh,false,null);
    assert refund=pos_return_once(req,sh,receipt,lines,paid,'card','QA',wh,false,null);
    assert (select count(*)=1 and sum(amount)=1000 and sum(debt_offset)=1000-paid from returns where sale_id=receipt);
    assert (select count(*)=1 and bool_and(status='cancelled') from debts where sale_id=receipt);
    assert (select count(*)=case when paid=0 then 0 else 1 end and coalesce(sum(amount),0)=-paid
            from cash_ops where ref=(select num from returns where id=refund));
    assert (select qty from stock where product_id=sku and warehouse_id=wh)=1;
    raise notice 'PASS debt return: paid=% cancelled=% stock=1 retry=unchanged',paid,1000-paid;
  end loop;
  if failures>0 then raise exception 'Debt overpayment in % cases',failures; end if;
end $$;
rollback to debt_refunds;

-- Exercise the legacy RPC payload and cases that require manual reconciliation.
savepoint debt_refusal;
reset role;
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  sh uuid := current_shift(pt);
  sku uuid; account uuid; receipt uuid; obligation uuid; req uuid; lines jsonb;
  scenario text; payments jsonb; before_debt jsonb; before_sale jsonb; counters bigint[];
begin
  insert into fin_accounts(name,kind) values ('QA only','bank') returning id into account;
  foreach scenario in array array['legacy','partial','repayment','settled','split'] loop
    reset role;
    insert into products(name,price,cost) values ('QA refusal '||scenario,500,100) returning id into sku;
    insert into stock(product_id,warehouse_id,qty) values (sku,wh,2);
    set local role authenticated;
    payments:=case when scenario='split'
      then '[{"method":"card","amount":200},{"method":"cash","amount":100},{"method":"debt","amount":700}]'::jsonb
      else '[{"method":"card","amount":300},{"method":"debt","amount":700}]'::jsonb end;
    receipt:=create_pos_sale_once(gen_random_uuid(),pt,sh,jsonb_build_object('p_wh',wh,
      'p_customer','b1070000-0000-4000-8000-000000000030',
      'p_items',jsonb_build_array(jsonb_build_object('product_id',sku,'qty',2,'price',500,'discount',0)),
      'p_payments',payments));
    select id into strict obligation from debts where sale_id=receipt;
    if scenario in ('repayment','settled') then
      perform fin_op_create(jsonb_build_object('account_id',account,'kind','in','debt_id',obligation,
        'amount',case when scenario='settled' then 700 else 100 end));
    end if;
    lines:=jsonb_build_array(jsonb_build_object('sale_item_id',(select id from sale_items where sale_id=receipt),
      'qty',case when scenario='partial' then 1 else 2 end));
    req:=gen_random_uuid();
    select to_jsonb(d) into before_debt from debts d where id=obligation;
    select to_jsonb(s) into before_sale from sales s where id=receipt;
    counters:=array[(select count(*) from cash_ops),(select count(*) from fin_ops),(select count(*) from stock_movements)];
    begin
      perform pos_return_once(req,sh,receipt,lines,case when scenario='legacy' then 1000 else 300 end,'card','QA',wh,false,null);
      raise exception 'Unsafe debt refund accepted for %',scenario;
    exception when check_violation then
      if sqlerrm not like 'Проверьте выплату по чеку с долгом%' or
         (scenario='legacy' and sqlerrm not like '%К выплате 300%') or
         (scenario<>'legacy' and sqlerrm not like '%управляющему%') then raise; end if;
    end;
    assert before_debt=(select to_jsonb(d) from debts d where id=obligation);
    assert before_sale=(select to_jsonb(s) from sales s where id=receipt);
    assert counters=array[(select count(*) from cash_ops),(select count(*) from fin_ops),(select count(*) from stock_movements)];
    assert not exists(select from returns where sale_id=receipt);
    assert coalesce((select qty from stock where product_id=sku and warehouse_id=wh),0)=0;
    assert pos_register_result(req) is null;
    raise notice 'PASS debt refusal % unchanged',scenario;
  end loop;
end $$;
rollback to debt_refusal;



-- Return amounts must match the discounted entitlement down to one kopek.
do $$
declare
  pt uuid := 'b1070000-0000-4000-8000-000000000010';
  wh uuid := 'b1070000-0000-4000-8000-000000000020';
  sale uuid; line_id bigint; item jsonb; bad jsonb; paid numeric;
begin
  sale:=create_pos_sale(pt,jsonb_build_object('p_wh',wh,
      'p_items','[{"name":"Кабель","price":100.25,"qty":2}]'::jsonb,
      'p_payments','[{"method":"card","amount":200.50}]'::jsonb));
  select id into line_id from sale_items where sale_id=sale;
  item:=jsonb_build_object('sale_item_id',line_id,'qty',1);
  foreach paid in array array[100.26,100.251,-1] loop
    begin
      perform create_return(sale,jsonb_build_array(item),paid,'card','Проверка');
      raise exception 'Неверная сумма принята %',paid;
    exception when check_violation then null;
    end;
  end loop;
  foreach bad in array array[jsonb_build_array(item,item),jsonb_build_array(item||'{"qty":1.5}'),
        jsonb_build_array(item||'{"qty":0}'),jsonb_build_array(item||'{"qty":-1}')] loop
    begin
      perform create_return(sale,bad,0,'card','Проверка');
      raise exception 'Неверная строка принята %',bad;
    exception when check_violation then null;
    end;
  end loop;
  perform create_return(sale,jsonb_build_array(item),100.25,'card','Частичный');
  perform create_return(sale,jsonb_build_array(item),100.25,'card','Остаток');
  assert (select sum(amount)=200.50 from returns where sale_id=sale);
  sale:=create_pos_sale(pt,jsonb_build_object('p_wh',wh,'p_discount',1,
      'p_items','[{"name":"Кабель","price":1,"qty":3}]'::jsonb,
      'p_payments','[{"method":"card","amount":2}]'::jsonb));
  select id into line_id from sale_items where sale_id=sale;
  item:=jsonb_build_array(jsonb_build_object('sale_item_id',line_id,'qty',1));
  perform create_return(sale,item,0.67,'card','Первый');
  begin
    perform create_return(sale,item,0.67,'card','Неверный');
    raise exception 'Лишняя копейка';
  exception when check_violation then null;
  end;
  perform create_return(sale,item,0.66,'card','Второй');
  perform create_return(sale,item,0.67,'card','Последний');
  assert (select sum(amount)=2 from returns where sale_id=sale);
end $$;

select set_config('request.jwt.claim.sub', 'b1070000-0000-4000-8000-000000000002', true);
do $$
begin
  begin
    perform public.create_pos_sale('b1070000-0000-4000-8000-000000000010',
      '{"p_wh":"b1070000-0000-4000-8000-000000000020"}');
    raise exception 'Продавец получил доступ к чужой точке';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- A seller can settle the exact split of a receipt, in any line order.
reset role;
update staff set point_id='b1070000-0000-4000-8000-000000000010'
  where id='b1070000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare
  sale uuid; lines bigint[]; item jsonb;
begin
  sale:=create_pos_sale('b1070000-0000-4000-8000-000000000010',
    '{"p_wh":"b1070000-0000-4000-8000-000000000020","p_discount":1,
      "p_items":[{"name":"A","price":1,"qty":1},{"name":"B","price":1,"qty":1},{"name":"C","price":1,"qty":1}],
      "p_payments":[{"method":"card","amount":2}]}');
  select array_agg(id order by id) into lines from sale_items where sale_id=sale;
  item:=jsonb_build_array(jsonb_build_object('sale_item_id',lines[2],'qty',1));
  begin
    perform create_return(sale,item,0.65,'card','Попытка изменить сумму');
    raise exception 'Продавец уменьшил возврат';
  exception when check_violation then null;
  end;
  perform create_return(sale,item,0.66,'card','Средняя строка');
  perform create_return(sale,jsonb_build_array(jsonb_build_object('sale_item_id',lines[3],'qty',1),
    jsonb_build_object('sale_item_id',lines[1],'qty',1)),1.34,'card','Крайние строки');
  assert (select sum(amount)=2 from returns where sale_id=sale);
end $$;

-- Missing point assignment must not authorize returns.
select set_config('test.returns_sale',create_pos_sale('b1070000-0000-4000-8000-000000000010',
  '{"p_wh":"b1070000-0000-4000-8000-000000000020",
    "p_items":[{"name":"Товар","price":1,"qty":1}],"p_payments":[{"method":"card","amount":1}]}')::text,true);
select set_config('test.returns_line',id::text,true) from sale_items where sale_id=current_setting('test.returns_sale')::uuid;
reset role;
update staff set point_id=null where id='b1070000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
begin
  perform create_return(current_setting('test.returns_sale')::uuid,
    jsonb_build_array(jsonb_build_object('sale_item_id',current_setting('test.returns_line')::bigint,'qty',1)),
    1,'card','Без точки');
  raise exception 'Требуется назначенная точка';
exception when insufficient_privilege then null;
end $$;

rollback;
-- Disposable data, including the authenticated operator. Never run against the live database.
begin;
insert into auth.users(id) values ('ca770000-0000-4000-8000-000000000001');
insert into staff(id,full_name,role) values ('ca770000-0000-4000-8000-000000000001','CRM QA','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','ca770000-0000-4000-8000-000000000001',true);
do $$
declare
  pt uuid; wh uuid; sh uuid; req uuid:=gen_random_uuid(); payload jsonb; sale uuid; closing uuid:=gen_random_uuid();
begin
  insert into points(name) values('POS QA') returning id into pt;
  insert into warehouses(name,point_id) values('POS QA',pt) returning id into wh;
  update points set cash_wh=wh where id=pt;
  perform pos_shift_operation(req,pt,null,'open',100.25,'Начало');
  perform pos_shift_operation(req,pt,null,'open',100.25,'Начало');
  select id into strict sh from shifts where point_id=pt;
  assert exists(select 1 from audit_log where ref=(select num from shifts where id=sh) and details like '%Начало%');
  req:=gen_random_uuid();
  perform pos_shift_operation(req,pt,sh,'in',10.20,'Размен');
  perform pos_shift_operation(req,pt,sh,'in',10.20,'Размен');
  assert shift_expected_cash(sh)=110.45;
  begin
    perform pos_shift_operation(req,pt,sh,'in',11,'Размен');
    raise exception 'Conflicting retry accepted';
  exception when unique_violation then null; end;
  begin
    perform pos_shift_operation(gen_random_uuid(),pt,sh,'out',110.46,'Изъятие');
    raise exception 'Overdraft accepted';
  exception when check_violation then null; end;
  begin
    perform pos_shift_operation(gen_random_uuid(),pt,sh,'in',1.001,'Размен');
    raise exception 'Fractional kopeks accepted';
  exception when check_violation then null; end;
  perform pos_shift_operation(gen_random_uuid(),pt,sh,'out',10.45,'Изъятие');
  req:=gen_random_uuid();
  payload:=jsonb_build_object('p_wh',wh,
    'p_items','[{"name":"Чехол","price":1.25,"qty":2}]'::jsonb,
    'p_payments','[{"method":"cash","amount":2.50}]'::jsonb);
  sale:=create_pos_sale_once(req,pt,sh,payload);
  assert sale=create_pos_sale_once(req,pt,sh,payload);
  assert shift_expected_cash(sh)=102.50;
  begin
    perform pos_shift_operation(gen_random_uuid(),pt,sh,'close',100,'',100);
    raise exception 'Stale total accepted';
  exception when check_violation then null; end;
  perform pos_shift_operation(closing,pt,sh,'close',102.50,'',102.50);
  perform pos_shift_operation(gen_random_uuid(),pt,null,'open',30,'');
  perform pos_shift_operation(closing,pt,sh,'close',102.50,'',102.50);
  assert sale=create_pos_sale_once(req,pt,sh,payload);
  begin
    perform create_pos_sale_once(gen_random_uuid(),pt,sh,payload);
    raise exception 'Sale for replacement shift accepted';
  exception when check_violation then null; end;
  begin
    perform pos_shift_operation(gen_random_uuid(),pt,sh,'in',1,'Размен');
    raise exception 'Stale shift accepted';
  exception when check_violation then null; end;
  assert pos_register_result(req)=sale::text;
  assert pos_register_result(gen_random_uuid()) is null;
  sh:=current_shift(pt);
  req:=gen_random_uuid();
  payload:=jsonb_build_array(jsonb_build_object('sale_item_id',(select id from sale_items where sale_id=sale),'qty',1));
  perform pos_return_once(req,sh,sale,payload,1.25,'cash','Возврат',wh,false,null);
  assert pos_return_once(req,sh,sale,payload,1.25,'cash','Возврат',wh,false,null)::text=pos_register_result(req);
  assert shift_expected_cash(sh)=28.75;
end $$;
rollback;

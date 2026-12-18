-- Uses the synthetic device received in pilot_integrity.sql.
begin;
do $$
declare
  unit uuid; prod uuid; wh uuid; pt uuid; sh uuid; sale uuid; request_id uuid:=gen_random_uuid();
  seller uuid:='bad50000-0000-4000-8000-000000000002';
  other uuid; other_wh uuid; payload jsonb; items jsonb; refund uuid;
begin
  select id,product_id,warehouse_id into strict unit,prod,wh from units where imei='359999999999998';
  select point_id into strict pt from warehouses where id=wh;
  select id into strict sh from shifts where point_id=pt;
  select id,cash_wh into strict other,other_wh from points where id<>pt;
  update products set price=99.50,cost=31 where id=prod;
  update units set price=99.50 where id=unit;
  update staff set point_id=pt where id=seller;
  perform set_config('request.jwt.claim.sub',seller::text,true);
  set local role authenticated;
  payload:=jsonb_build_object('p_wh',wh,
    'p_items',jsonb_build_array(jsonb_build_object('product_id',prod,'price',99.50,'qty',1,'unit_id',unit)),
    'p_payments','[{"method":"card","amount":99.50}]'::jsonb);
  sale:=create_pos_sale_once(request_id,pt,sh,payload);
  assert sale=create_pos_sale_once(request_id,pt,sh,payload);
  select jsonb_build_array(jsonb_build_object('sale_item_id',id,'qty',1))
    into strict items from sale_items where sale_id=sale;
  assert not exists(select from units where id=unit);
  assert exists(select from local_sold_devices() where id=unit and product_id=prod
    and sale_item_id=(items->0->>'sale_item_id')::bigint and imei='359999999999998');
  assert not has_function_privilege('anon','public.local_sold_devices()','EXECUTE');
  reset role;
  assert (select cost=20 from sale_items where sale_id=sale);
  assert (select warehouse_id is null and status='sold' from units where id=unit);
  update staff set point_id=other where id=seller;
  set local role authenticated;
  assert not exists(select from local_sold_devices() where id=unit);
  begin
    perform create_return(sale,items,99.50,'card','QA',other_wh);
    raise exception 'Foreign sale returned';
  exception when insufficient_privilege then null; end;
  reset role;
  update staff set point_id=pt where id=seller;
  set local role authenticated;
  begin
    perform create_return(sale,items,99.50,'card','QA',other_wh);
    raise exception 'Foreign destination accepted';
  exception when insufficient_privilege then null; end;
  request_id:=gen_random_uuid();
  refund:=pos_return_once(request_id,sh,sale,items,99.50,'card','QA',wh,false,null);
  assert refund=pos_return_once(request_id,sh,sale,items,99.50,'card','QA',wh,false,null);
  assert (select count(*)=1 from returns where sale_id=sale);
  assert (select qty=1 from stock where warehouse_id=wh and product_id=prod);
  assert (select status='in_stock' and warehouse_id=wh and sale_item_id is null from units where id=unit);
  assert not exists(select from local_sold_devices() where id=unit);
  assert (select count(*)=3 from stock_movements where product_id=prod);
  -- Sell the same, now returned unit. Close the original shift before the refund.
  sale:=create_pos_sale_once(gen_random_uuid(),pt,sh,payload);
  assert exists(select from local_sold_devices() d join sale_items i on i.id=d.sale_item_id
    where d.id=unit and i.sale_id=sale);
  select jsonb_build_array(jsonb_build_object('sale_item_id',id,'qty',1))
    into strict items from sale_items where sale_id=sale;
  reset role;
  perform set_config('request.jwt.claim.sub','bad50000-0000-4000-8000-000000000001',true);
  perform close_shift(pt,shift_expected_cash(sh),'QA');
  perform set_config('request.jwt.claim.sub',seller::text,true);
  set local role authenticated;
  request_id:=gen_random_uuid();
  refund:=pos_return_once(request_id,null,sale,items,99.50,'card','QA',wh,true,null);
  assert refund=pos_return_once(request_id,null,sale,items,99.50,'card','QA',wh,true,null);
  assert not exists(select from local_sold_devices() where id=unit);
  assert coalesce((select qty from stock where warehouse_id=wh and product_id=prod),0)=0;
  assert (select count(*)=1 from cash_ops where ref=(select num from returns where id=refund)
    and amount=-99.50 and point_id=pt and shift_id is null);
  reset role;
  assert (select status='written_off' and warehouse_id is null and sale_item_id is not null from units where id=unit);
  assert (select count(*)=6 from stock_movements where product_id=prod);
end $$;
rollback;

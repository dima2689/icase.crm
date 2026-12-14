-- Run on the synthetic data committed by pilot_integrity.sql, then roll back.
begin;
do $$
declare
  s sales; item sale_items; lines jsonb; r uuid; refund uuid; req uuid:=gen_random_uuid();
  seller uuid:='bad50000-0000-4000-8000-000000000002';
  manager uuid:='bad50000-0000-4000-8000-000000000004';
  other_wh uuid; service uuid;
begin
  select * into strict s from sales where tradein_amount=20;
  select * into strict item from sale_items where sale_id=s.id;
  assert item.cost=70;
  update products set cost=80 where id=item.product_id;
  assert (select cost=70 from sale_items where id=item.id);
  select service_wh into strict service from points where id=s.point_id;
  select cash_wh into strict other_wh from points where id<>s.point_id;
  lines:=jsonb_build_array(jsonb_build_object('sale_item_id',item.id,'qty',1));
  update staff set point_id=s.point_id where id=seller;
  perform set_config('request.jwt.claim.sub',seller::text,true);
  set local role authenticated;
  assert (select count(*)=2 from sales);
  begin
    perform create_return(s.id,lines,120,'card','QA',s.warehouse_id,false,'QA');
    raise exception 'Seller completed a trade-in refund';
  exception when insufficient_privilege then null; end;
  begin
    perform create_return(s.id,lines,100,'card','QA',other_wh,false,'QA');
    raise exception 'Seller used foreign warehouse';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',manager::text,true);
  begin
    perform pos_return_once(req,s.shift_id,s.id,lines,120,'card','QA',s.warehouse_id,false,'  ');
    raise exception 'Missing decision accepted';
  exception when check_violation then null; end;
  begin
    perform create_return(s.id,lines,100,'card','QA',service,false,'QA');
    raise exception 'Retail return accepted by service';
  exception when check_violation then null; end;
  assert not exists(select from returns where sale_id=s.id);
  r:=pos_return_once(req,s.shift_id,s.id,lines,100,'card','QA',s.warehouse_id,false,'Проверено QA');
  refund:=pos_return_once(req,s.shift_id,s.id,lines,100,'card','QA',s.warehouse_id,false,'Проверено QA');
  assert r=refund;
  assert (select count(*)=1 from returns where sale_id=s.id and amount=100 and note='Проверено QA');
  assert (select count(*)=1 from cash_ops where ref=(select num from returns where id=r) and amount=-100 and point_id=s.point_id);
  assert (select status='returned' from sales where id=s.id);
  assert (select qty=4 from stock where product_id=item.product_id and warehouse_id=s.warehouse_id);
  assert (select count(*)=1 from units where imei='359999999999998' and warehouse_id=s.warehouse_id and status='in_stock');
  assert (select count(*)=1 from stock_movements where product_id=(select product_id from units where imei='359999999999998'));
end $$;
rollback;

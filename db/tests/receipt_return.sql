-- Synthetic pilot_integrity fixture only.
begin;
set local request.jwt.claim.sub='bad50000-0000-4000-8000-000000000001';
do $$
declare
  p uuid; w uuid; pt uuid; sh uuid; s uuid; r uuid; k uuid;
  head jsonb; line jsonb; payload jsonb; items jsonb;
begin
  select id,point_id into strict sh,pt from shifts where status='open' and point_id=(select point_id from warehouses where id=(select warehouse_id from units where imei='359999999999998'));
  select cash_wh into strict w from points where id=pt;
  set local role authenticated;
  insert into products(name,price,cost) values ('QA weighted',160.50,0) returning id into p;
  head:=jsonb_build_object('type','in','wh_to',w);
  line:=jsonb_build_object('product_id',p,'qty',2);
  perform save_stock_document(null,head,jsonb_build_array(line||'{"cost":70.25}'),true);
  assert (select qty=2 from stock where product_id=p and warehouse_id=w);
  payload:=jsonb_build_object('p_wh',w,'p_items',jsonb_build_array(line||'{"price":160.50}'),
    'p_payments','[{"method":"card","amount":321}]'::jsonb);
  k:=gen_random_uuid();
  s:=create_pos_sale_once(k,pt,sh,payload);
  assert s=create_pos_sale_once(k,pt,sh,payload);
  reset role;
  assert (select cost=70.25 and qty*(price-cost)=180.50 from sale_items where sale_id=s);
  assert coalesce((select qty from stock where product_id=p and warehouse_id=w),0)=0;
  select jsonb_build_array(jsonb_build_object('sale_item_id',id,'qty',1)) into strict items from sale_items where sale_id=s;
  set local role authenticated;
  perform save_stock_document(null,head,jsonb_build_array(line||'{"cost":130.25}'),true);
  for n in 1..2 loop
    k:=gen_random_uuid();
    r:=pos_return_once(k,sh,s,items,160.50,'card','QA',w,false,null);
    assert r=pos_return_once(k,sh,s,items,160.50,'card','QA',w,false,null);
    reset role;
    assert (select qty=2+n from stock where product_id=p and warehouse_id=w);
    assert (select cost=70.25 from sale_items where sale_id=s);
    assert (select cost=case n when 1 then 110.25 else 100.25 end and last_cost=130.25 from products where id=p),'return cost';
    set local role authenticated;
  end loop;
  assert (select sum(amount)=321 from returns where sale_id=s);
  s:=create_pos_sale_once(gen_random_uuid(),pt,sh,payload);
  reset role;
  assert (select cost=100.25 and qty*(price-cost)=120.50 from sale_items where sale_id=s);
  assert (select qty=2 from stock where product_id=p and warehouse_id=w);
  select jsonb_build_array(jsonb_build_object('sale_item_id',id,'qty',1)) into strict items from sale_items where sale_id=s;
  set local role authenticated;
  perform save_stock_document(null,head,jsonb_build_array(line||'{"cost":140.25}'),true);
  r:=pos_return_once(gen_random_uuid(),sh,s,items,160.50,'card','QA',w,true,null);
  reset role;
  assert (select qty=4 from stock where product_id=p and warehouse_id=w);
  assert (select cost=120.25 from products where id=p);
  assert (select cost=100.25 from sale_items where sale_id=s);
  assert (select sum(qty)=0 and count(*)=2 from stock_movements where ref=(select num from returns where id=r) and product_id=p);
end $$;
rollback;

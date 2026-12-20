-- Only disposable databases. Exercise the same roles and RPCs as the shop.
begin;
insert into auth.users(id) select ('ca740000-0000-4000-8000-00000000000'||i)::uuid from generate_series(1,3) i;
insert into staff(id,full_name,role) values
 ('ca740000-0000-4000-8000-000000000001','QA','owner'),
 ('ca740000-0000-4000-8000-000000000002','QA','manager'),
 ('ca740000-0000-4000-8000-000000000003','QA','seller');
insert into customers(id,name) values('ca740000-0000-4000-8000-000000000004','QA bonus');
insert into bonus_ops(customer_id,kind,amount) values('ca740000-0000-4000-8000-000000000004','manual',1.25);
set local role authenticated;
select set_config('request.jwt.claim.sub','ca740000-0000-4000-8000-000000000001',true);
do $$
declare pt uuid; wh uuid; prod uuid; receipt uuid; d uuid; c uuid; h jsonb; l jsonb; n int;
begin
  insert into points(name) values('QA shop') returning id into pt;
  insert into warehouses(point_id,name) values(pt,'QA warehouse') returning id into wh;
  update points set cash_wh=wh where id=pt;
  insert into products(name,price,cost) values('QA cable',100.10,30.50) returning id into prod;
  h:=jsonb_build_object('type','in','wh_to',wh,'request_id',gen_random_uuid());
  l:=jsonb_build_object('product_id',prod,'qty',3,'cost',30.50);
  receipt:=(save_stock_document(null,h,jsonb_build_array(l),true)->>'id')::uuid;
  begin
    perform save_stock_document(null,h,jsonb_build_array(l),true);
    assert false,'duplicate document accepted';
  exception when unique_violation then null; end;
  assert exists(select from stock where product_id=prod and warehouse_id=wh and qty=3);
  update products set name='QA edited',price=1250.50 where id=prod;
  assert exists(select from products join costs_products() pc using(id) where id=prod and name='QA edited' and price=1250.50 and pc.cost=30.50);
  assert exists(select from stock_doc_lines join costs_doc_lines() dc using(id) where doc_id=receipt and dc.cost=30.50 and qty=3);
  h:=jsonb_build_object('type','writeoff','wh_from',wh,'request_id',gen_random_uuid());
  l:=l||'{"qty":2}';
  d:=(save_stock_document(null,h,jsonb_build_array(l),true)->>'id')::uuid;
  begin
    perform save_stock_document(null,h,jsonb_build_array(l),true);
    assert false,'duplicate document accepted';
  exception when unique_violation then null; end;
  assert exists(select from stock where product_id=prod and warehouse_id=wh and qty=1);
  select count(*) into n from stock_movements where product_id=prod;
  assert n=2;
  begin
    perform save_stock_document(null,h||jsonb_build_object('request_id',gen_random_uuid()),jsonb_build_array(l),true);
    assert false,'overselling accepted';
  exception when check_violation or raise_exception then null; end;
  assert (select count(*) from stock_movements where product_id=prod)=n;
  perform cancel_doc(d);
  assert exists(select from stock where product_id=prod and warehouse_id=wh and qty=3);
  assert (select sum(qty) from stock_movements where product_id=prod)=3;
  insert into customers(name,point_id) values('QA unused',pt) returning id into c;
  update customers set name='QA edited',phone='9112223344' where id=c;
  assert exists(select from customers where id=c and name='QA edited' and phone='9112223344');
  perform set_config('request.jwt.claim.sub','ca740000-0000-4000-8000-000000000003',true);
  delete from customers where id=c;
  assert not found;
  perform set_config('request.jwt.claim.sub','ca740000-0000-4000-8000-000000000002',true);
  delete from customers where id=c;
  assert found;
  insert into customers(name) values('QA linked') returning id into c;
  insert into tasks(title,customer_id) values('QA history',c);
  begin
    delete from customers where id=c;
    assert false,'customer with task deleted';
  exception when foreign_key_violation then null; end;
  assert exists(select from tasks where customer_id=c);
  perform set_config('request.jwt.claim.sub','ca740000-0000-4000-8000-000000000001',true);
  c:='ca740000-0000-4000-8000-000000000004';
  begin
    delete from customers where id=c;
    assert false,'customer with bonus deleted';
  exception when foreign_key_violation then null; end;
  assert exists(select from bonus_ops where customer_id=c and amount=1.25);
end $$;
rollback;

-- Woo photo claims survive worker retries, without exposing the ledger to staff.
begin;
do $$begin
  assert not has_function_privilege('authenticated','public.site_photo_state(text,boolean,bigint,bigint[])','execute');
  assert not has_table_privilege('anon','public.site_photo_deliveries','select');
end$$;
set local role service_role;
do $$declare k text:=repeat('a',64);begin
  assert site_photo_state(k)='{}'::jsonb;
  assert site_photo_state(k,true)->>'first'='true';
  assert site_photo_state(k,true)->>'pending'='true';
  perform site_photo_state(k,false,42,array[81]::bigint[]);
  assert site_photo_state(k,true) @> '{"woo":42,"media":[81],"pending":false}'::jsonb;
  begin
    perform site_photo_state(k,false,43,array[81]::bigint[]);
    assert false,'attachment reassigned';
  exception when raise_exception then assert sqlerrm='Сверьте привязку фото'; end;
end$$;
rollback;

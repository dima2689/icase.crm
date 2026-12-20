-- Disposable CRM only. Real RPCs and RLS, no external services.
begin;
insert into auth.users(id) values ('bad50000-0000-4000-8000-000000000001'),('bad50000-0000-4000-8000-000000000002'),
 ('bad50000-0000-4000-8000-000000000003'),('bad50000-0000-4000-8000-000000000004');
update auth.users set email='owner@shop.test',email_confirmed_at=now(),raw_app_meta_data='{"icase_owner":true}'
where id='bad50000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','bad50000-0000-4000-8000-000000000002',true);
do $$
begin
  perform claim_owner('Staff');
  raise exception 'Uninvited account became owner';
exception when insufficient_privilege then null;
end $$;
select set_config('request.jwt.claim.sub','bad50000-0000-4000-8000-000000000001',true);
do $$
declare
  pt uuid:=gen_random_uuid(); wh uuid;
begin
  if not staff_exists() then
    assert claim_owner('QA')='owner';
  else
    raise exception 'Only run on a fresh test install before owner creation';
  end if;
  assert setup_first_point(pt,'Компания QA','Пилот QA');
  assert not setup_first_point(pt,'Компания QA','Пилот QA');
  assert (select shop_name='Компания QA' from settings where id=1);
  begin
    perform setup_first_point(pt,'Ошибка','Другая');
    raise exception 'Unexpected company rename';
  exception when check_violation then null; end;
  assert (select shop_name='Компания QA' from settings where id=1);
  assert not create_point_with_warehouse(pt,'Пилот QA',null,null,null,null,true);
  select cash_wh into strict wh from points where id=pt and cash_wh<>service_wh;
  perform set_config('qa.point',pt::text,true);
end$$;
reset role;
lock table points,warehouses,settings in share row exclusive mode;
insert into products(name,price,on_site) values('Part QA',100,true);
set local role authenticated;
select save_stock_document(null,jsonb_build_object('type','in','wh_to',pt.service_wh),
  jsonb_build_array(jsonb_build_object('product_id',p.id,'cost',50,'qty',2)),true)
  from products p,points pt where p.name='Part QA';
reset role;
create temp table docs_copy as select * from stock_docs;
create temp table history_copy as select * from stock_movements;
update points set single_shop=true where id=current_setting('qa.point')::uuid;
update points set single_shop=true where id=current_setting('qa.point')::uuid;
do $$
declare pt points; pid uuid;
begin
  select * into strict pt from points where single_shop;
  select id into strict pid from products where name='Part QA';
  assert (select qty=2 from stock where product_id=pid and warehouse_id=pt.service_wh);
  assert site_feed(array[pid])='[]'::jsonb;
  assert (select count(*)=1 from docs_copy);
  assert not exists(table docs_copy except all table stock_docs);
  assert not exists(table stock_docs except all table docs_copy);
  assert not exists(table history_copy except all table stock_movements);
  assert not exists(table stock_movements except all table history_copy);
  begin
    insert into warehouses(name,point_id) values('Extra',pt.id);
    raise exception 'Extra warehouse accepted';
  exception when raise_exception or check_violation then assert sqlerrm like 'Нужны одна%' or sqlerrm like 'Сначала переместите%'; end;
  begin
    update warehouses set is_active=false where id=pt.service_wh;
    raise exception 'Disabled service';
  exception when raise_exception or check_violation then assert sqlerrm like 'Нужны одна%' or sqlerrm like 'Сначала переместите%'; end;
  begin
    update points set single_shop=false where id=pt.id;
    raise exception 'Disabled shop';
  exception when raise_exception then assert sqlerrm like 'Нельзя отключить%'; end;
  assert not has_function_privilege('authenticated','public.shop_holds()','execute');
end$$;
set local role authenticated;
do $$
declare pt points; pid uuid; cust uuid; a uuid; b uuid; rq uuid; installed bigint;
begin
  select * into strict pt from points where single_shop;
  select id into strict pid from products where name='Part QA';
  insert into customers(name) values('Test shop') returning id into cust;
  insert into repairs(point_id,device,customer_id,problem,status) values(pt.id,'QA',cust,'Экран','work') returning id into a;
  insert into repairs(point_id,device,customer_id,problem,status) values(pt.id,'QA2',cust,'Экран','work') returning id into b;
  rq:=repair_part_request(a,pid,null,2,null);
  perform repair_part_request_set(rq,'arrived');
  set constraints all immediate;
  begin
    perform install_repair_part(gen_random_uuid(),b,pid,pt.service_wh,100);
    raise exception 'Another repair used a reserved part';
  exception when check_violation then assert sqlerrm like 'Запчасть в резерве%'; end;
  assert (select qty=2 from service_holds() where product_id=pid);
  installed:=install_repair_part(gen_random_uuid(),a,pid,pt.service_wh,100);
  assert (select qty=1 from service_holds() where product_id=pid);
  assert (select qty=1 from stock where product_id=pid and warehouse_id=pt.service_wh);
  update repair_parts set returned=true where id=installed;
  assert (select qty=2 from stock where product_id=pid and warehouse_id=pt.service_wh);
end $$;
reset role;
update settings set site_orders=true,site_warehouses=array[(select cash_wh from points where single_shop)] where id=1;
do $$
declare pt points; pid uuid; message jsonb; web uuid; row_data jsonb; cust uuid; hold uuid;
begin
  select * into strict pt from points where single_shop;
  assert jsonb_array_length(site_provider_lookups()->'stores')=1,'Leaked service zone';
  assert (site_provider_catalog(0,100)->>'size')::integer=0,'Exposed service item';
  insert into products(name,price,on_site) values('Shop QA',500,true) returning id into pid;
  insert into stock_movements(product_id,warehouse_id,type,qty,ref) values(pid,pt.cash_wh,'in',2,'QA');
  insert into customers(name) values('QA shop hold') returning id into cust;
  hold:=preorder_create(jsonb_build_object('point_id',pt.id,'product_id',pid,'customer_id',cust,'price',500));
  assert (site_feed(array[pid])->0->>'qty')::int=1;
  message:=jsonb_build_object('source','site','ext_id','qa-one','total',500,'billing','{"phone":"9900000031"}'::jsonb,
    'line_items',jsonb_build_array(jsonb_build_object('crm_product_id',pid,'quantity',1,'name','Shop QA','total',500)));
  web:=site_order_upsert(message);
  assert web=site_order_upsert(message);
  assert (site_feed(array[pid])->0->>'qty')::int=0;
  row_data:=site_provider_stock(array[pid])->0;
  assert (row_data->>'stock')::int=2 and (row_data->>'reserve')::int=2,'Provider double counted or ignored holds';
  perform site_order_upsert(message||'{"ext_id":"qa-two"}'::jsonb);
  assert (select qty=1 from stock where product_id=pid and warehouse_id=pt.cash_wh);
  perform site_order_release(web,'QA');
  assert (site_feed(array[pid])->0->>'qty')::int=1;
  perform preorder_cancel(hold,0,'cash','QA');
  assert (site_feed(array[pid])->0->>'qty')::int=2;
end$$;
set local role authenticated;
do $$
declare part uuid; item uuid; web uuid; payload jsonb;
begin
  select id into strict part from products where name='Part QA';
  select id into strict item from products where name='Shop QA';
  select site_reserve_wh into strict web from settings where id=1;
  update products set on_site=false where id=part;
  begin
    update products set on_site=true where id=part;
    raise exception 'Service part publication was accepted';
  exception when check_violation then assert sqlerrm like 'Запчасть%'; end;
  begin
    perform save_stock_document(null,jsonb_build_object('type','in','wh_to',web),
      jsonb_build_array(jsonb_build_object('product_id',item,'cost',50,'qty',1)),true);
    raise exception 'Website reserve accepted a receipt';
  exception when check_violation then assert sqlerrm like 'Резерв сайта%'; end;
  payload:=shop_publication(item,false);
  assert payload->>'selected'='false' and payload->>'visible'='false';
  payload:=shop_publication(item,true);
  assert payload->>'selected'='true' and payload->>'visible'='true' and payload->>'qty'='2';
  assert payload->>'queue'='pending';
  assert shop_publication(item,true)=payload;
  assert not has_function_privilege('anon','public.shop_publication(uuid,boolean)','execute');
end$$;
reset role;
insert into staff(id,full_name,role,point_id)
select 'bad50000-0000-4000-8000-000000000002','Seller','seller',id from points where single_shop;
set local role authenticated;
set local request.jwt.claim.sub='bad50000-0000-4000-8000-000000000002';
do $$
begin
  perform shop_publication((select id from products where name='Shop QA'),false);
  raise exception 'Seller changed publication';
exception when insufficient_privilege then null;
end$$;
reset role;
set local request.jwt.claim.sub='';
update settings set site_sync=true,site_orders=true where id=1;
do $$
declare pid uuid; batch jsonb; next_batch jsonb; request jsonb; cart jsonb; res jsonb; again jsonb;
begin
  assert not has_function_privilege('authenticated','public.site_checkout(jsonb,jsonb)','execute');
  select id into strict pid from products where name='Shop QA';
  batch:=site_jobs_take(100);
  assert jsonb_array_length(batch)>0 and site_jobs_take(100)='[]'::jsonb;
  update products set price=501.25 where id=pid;
  perform site_jobs_ack((batch->0->>'delivery')::uuid,array(select (j->>'id')::bigint from jsonb_array_elements(batch) j),'[]');
  batch:=site_jobs_take(100);
  assert batch->0->'payload'->>'product_id'=pid::text;
  update integration_jobs set leased_until=now()-interval '1 second' where status='pending';
  next_batch:=site_jobs_take(100);
  assert batch->0->>'delivery'<>next_batch->0->>'delivery';
  perform site_jobs_ack((batch->0->>'delivery')::uuid,array[(batch->0->>'id')::bigint],'[]');
  assert (select status='pending' from integration_jobs where id=(batch->0->>'id')::bigint);
  perform site_jobs_ack((next_batch->0->>'delivery')::uuid,array[(batch->0->>'id')::bigint],'[]');
  request:='{"ext_id":"shop-197","source":"site","billing":{"phone":"9900000031"}}';
  cart:=jsonb_build_array(jsonb_build_object('product_id',pid,'qty',1,'price',501.25));
  begin
    perform site_checkout(request,cart||cart||cart);
    raise exception 'partial checkout';
  exception when raise_exception then assert sqlerrm like 'Товар недоступен%'; end;
  assert (site_feed(array[pid])->0->>'qty')::int=2;
  res:=site_checkout(request,cart);
  again:=site_checkout(request,cart);
  assert res=again and (res->>'total')::numeric=501.25;
  assert (site_feed(array[pid])->0->>'qty')::int=1;
  assert exists(select from integration_jobs where status='pending' and payload->>'product_id'=pid::text);
  perform site_order_cancel_ext('site','shop-197','QA');
  assert (site_feed(array[pid])->0->>'qty')::int=2;
  assert site_checkout(request,cart)->>'status'='cancelled';
end $$;
do $$
declare pid uuid; uid uuid; wh uuid; cat uuid; request jsonb; cart jsonb; res jsonb;
begin
  select cash_wh into strict wh from points where single_shop;
  insert into categories(name,is_used,is_device) values('Used QA',true,true) returning id into cat;
  insert into products(name,category_id,track_serial,price,on_site) values('Device QA',cat,true,100,true) returning id into pid;
  insert into stock_movements(product_id,warehouse_id,type,qty,ref) values(pid,wh,'in',1,'QA');
  insert into units(product_id,warehouse_id,serial_no,status,on_site,price)
    values(pid,wh,'QA197TEST','in_stock',true,105.55) returning id into uid;
  request:='{"ext_id":"unit-197","source":"site","billing":{"phone":"9900000031"}}';
  cart:=jsonb_build_array(jsonb_build_object('product_id',uid,'qty',1,'price',105.55));
  res:=site_checkout(request,cart);
  assert (res->>'total')::numeric=105.55;
  assert (select status='reserved' and warehouse_id=(select site_reserve_wh from settings where id=1) from units where id=uid);
  assert site_checkout(request,cart)=res;
  perform site_order_cancel_ext('site','unit-197','QA');
  assert (select status='in_stock' and warehouse_id=wh from units where id=uid);
end $$;
-- An order total and a fulfillment status are not a payment.
do $$
declare
  prod uuid; wh uuid; reserve uuid; msg jsonb; id1 uuid; id2 uuid;
  before_ops bigint:=(select count(*) from cash_ops);
  before_pays bigint:=(select count(*) from sale_payments);
begin
  select site_warehouses[1],site_reserve_wh into strict wh,reserve from settings where id=1;
  insert into products(name,price,on_site) values ('QA COD',500,true) returning id into prod;
  insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (prod,wh,'in',3,'QA COD');
  msg:=jsonb_build_object('source','woocommerce','id',9999100701,'status','processing',
    'payment_method','cod','payment_method_title','COD','paid',false,'total',500,'billing','{"phone":"9900000031"}'::jsonb,
    'line_items',jsonb_build_array(jsonb_build_object('crm_product_id',prod,'quantity',1,'name','QA COD','total',500)));
  id1:=site_order_upsert(msg);
  assert (select not paid from site_orders where id=id1),'processing overrode paid=false';
  assert site_order_upsert(msg)=id1;
  assert site_order_upsert(msg||'{"status":"completed"}')=id1;
  assert (select not paid and not payment_review from site_orders where id=id1);
  assert (select qty=1 from stock where warehouse_id=reserve and product_id=prod);
  assert (select qty=2 from stock where warehouse_id=wh and product_id=prod);
  perform site_order_set_paid('woocommerce','9999100701',true,'QA');
  assert site_order_upsert(msg)=id1;
  perform site_order_set_paid('woocommerce','9999100701',false,'late');
  assert (select paid and payment='QA' from site_orders where id=id1);
  id2:=site_order_upsert((msg-'paid')||'{"id":9999100702}');
  assert (select not paid and payment_review from site_orders where id=id2);
  assert site_order_upsert(msg||'{"id":9999100702}')=id2;
  assert (select not paid and payment_review from site_orders where id=id2);
  id2:=site_order_upsert(msg||'{"id":9999100703,"date_paid_gmt":"2026-01-01T11:00:00"}');
  assert (select not paid and payment_review from site_orders where id=id2);
  assert site_order_upsert(msg||'{"id":9999100703,"paid":"false"}')=id2;
  assert (select not paid and payment_review from site_orders where id=id2);
  assert site_order_upsert(msg||'{"id":9999100703,"paid":true}')=id2;
  assert (select paid and payment_review from site_orders where id=id2);
  assert (select count(*)=before_ops from cash_ops);
  assert (select count(*)=before_pays from sale_payments);
  assert (select count(*)=3 and bool_and(sale_id is null) from site_orders where woo_id between 9999100701 and 9999100703);
end $$;
rollback;

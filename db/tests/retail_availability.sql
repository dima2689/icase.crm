begin;
insert into auth.users(id) values ('bad55000-0000-4000-8000-000000000001'),('bad55000-0000-4000-8000-000000000002'),('bad55000-0000-4000-8000-000000000003');
insert into points(id,name) values ('bad55000-0000-4000-8000-000000000010','QA retail'),('bad55000-0000-4000-8000-000000000011','QA other');
insert into staff(id,full_name,role,point_id) values
  ('bad55000-0000-4000-8000-000000000001','QA admin','owner',null),
  ('bad55000-0000-4000-8000-000000000003','QA colleague','seller','bad55000-0000-4000-8000-000000000010'),
  ('bad55000-0000-4000-8000-000000000002','QA seller','seller','bad55000-0000-4000-8000-000000000010');
insert into warehouses(id,name,point_id) values
  ('bad55000-0000-4000-8000-000000000020','QA cash','bad55000-0000-4000-8000-000000000010'),
  ('bad55000-0000-4000-8000-000000000021','QA web','bad55000-0000-4000-8000-000000000010');
update points set cash_wh='bad55000-0000-4000-8000-000000000020' where id='bad55000-0000-4000-8000-000000000010';
update settings set site_reserve_wh='bad55000-0000-4000-8000-000000000021' where id=1;
insert into shifts(point_id,num,open_cash) values ('bad55000-0000-4000-8000-000000000010','QA reserve',0);
insert into products(id,name,price) values ('bad55000-0000-4000-8000-000000000030','QAhold',100);
insert into customers(id,name) values ('bad55000-0000-4000-8000-000000000040','QA hold');
insert into stock_movements(product_id,warehouse_id,type,qty,ref) values ('bad55000-0000-4000-8000-000000000030','bad55000-0000-4000-8000-000000000021','in',4,'QA web');
set local role authenticated;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000001';
select preorder_create('{"product_id":"bad55000-0000-4000-8000-000000000030","point_id":"bad55000-0000-4000-8000-000000000011","customer_id":"bad55000-0000-4000-8000-000000000040","price":100}');
do $$begin assert (select status='waiting' from preorders where product_id='bad55000-0000-4000-8000-000000000030'); end$$;
reset role;
insert into stock_movements(product_id,warehouse_id,type,qty,ref) values ('bad55000-0000-4000-8000-000000000030','bad55000-0000-4000-8000-000000000020','in',1,'QA incoming');
update settings set site_warehouses=array['bad55000-0000-4000-8000-000000000020'::uuid] where id=1;
update products set on_site=true where name='QAhold';
do $$begin
  assert (site_feed(array['bad55000-0000-4000-8000-000000000030'::uuid])->0->>'qty')='0','Web offered a held item';
end$$;
set local role authenticated;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000002';
do $$
declare pid uuid:='bad55000-0000-4000-8000-000000000030'; wh uuid:='bad55000-0000-4000-8000-000000000020';
begin
  assert not exists(select from preorders where product_id=pid);
  assert (select qty=1 from retail_holds() where product_id=pid);
  assert (pos_opening_search('QAhold','bad55000-0000-4000-8000-000000000010')->0->>'qty')='0';
  begin
    perform create_sale(wh,null,jsonb_build_array(jsonb_build_object('product_id',pid,'price',100,'qty',1)),'[{"method":"cash","amount":100}]');
    set constraints check_retail_holds immediate;
    raise exception 'sold reserved stock';
  exception when check_violation then
    if sqlerrm not like '%в резерве по предзаказу%' then raise; end if;
  end;
  assert (select qty=1 from stock where product_id=pid and warehouse_id=wh);
  insert into audit_log(staff_id,action,ref,details) values(auth.uid(),'Касса: очищен неоплаченный чек','QA cash · QA reserve','1'||chr(160)||'100,35 ₽');
  begin
    perform cashier_history(null,now()-interval '1 day',now()+interval '1 day',null,null,null,null,null);
    raise exception 'seller opened management history';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000003';
do $$begin
  assert not exists(select from audit_log where action='Касса: очищен неоплаченный чек' and ref='QA cash · QA reserve');
end $$;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000001';
do $$
declare o preorders; sale uuid;
begin
  assert exists(select from audit_log where action='Касса: очищен неоплаченный чек' and ref='QA cash · QA reserve');
  declare sh uuid:=(select id from shifts where num='QA reserve'); cursor_id bigint;
  begin
    insert into audit_log(staff_id,action,ref,details,entity,entity_id)
      select auth.uid(),'Касса: изменена цена','QA renamed','Кабель '||n,'shift',sh from generate_series(1,52) n;
    insert into audit_log(staff_id,action,ref) select auth.uid(),'QA noise','QA cash' from generate_series(1,501);
    assert (select count(*)=1 from cashier_history(sh,null,null,'bad55000-0000-4000-8000-000000000002',null,'1100.35',null,null));
    assert (select count(*)=51 from cashier_history(sh,null,null,null,null,null,null,null));
    select event_id::bigint into strict cursor_id from cashier_history(sh,null,null,null,null,null,null,null) offset 49 limit 1;
    assert (select count(*)=2 from cashier_history(sh,null,null,null,'Касса: изменена цена','кабель',now(),cursor_id));
    assert not exists(select from cashier_history(null,now()-interval '1 day',now(),null,null,'Кабель',null,null));
  end;
  select * into strict o from preorders where product_id='bad55000-0000-4000-8000-000000000030';
  assert o.status='arrived';
  sale:=preorder_sell(o.id,'[{"method":"cash","amount":100}]');
  set constraints check_retail_holds immediate;
  assert (select status='done' and sale_id=sale from preorders where id=o.id);
  assert (select qty=4 from stock where product_id=o.product_id and warehouse_id='bad55000-0000-4000-8000-000000000021');
end $$;
reset role;
insert into products(id,name,price,track_serial) values ('bad55000-0000-4000-8000-000000000031','QAserial',100,true);
insert into suppliers(id,name) values ('bad55000-0000-4000-8000-000000000050','QA supplier');
insert into site_orders(id,num,status,point_id,reserve_point_at_import,reserve_wh_at_import,items) values ('bad55000-0000-4000-8000-000000000060','QA web','confirmed','bad55000-0000-4000-8000-000000000010','bad55000-0000-4000-8000-000000000010','bad55000-0000-4000-8000-000000000021',
  '[{"product_id":"bad55000-0000-4000-8000-000000000030","qty":1,"price":100,"from":[{"wh":"bad55000-0000-4000-8000-000000000020","qty":1}]}]');
insert into site_orders(id,num,source,paid,payment_review,status,total,items) values
  ('bad55000-0000-4000-8000-000000000062','QA unclear web','site',false,true,'confirmed',100,'[]');
-- An external paid flag does not prove the settled amount or register a payment.
insert into site_orders(id,num,source,paid,status,total,items) values
  ('bad55000-0000-4000-8000-000000000061','QA paid web','site',true,'confirmed',100,
   '[{"product_id":"bad55000-0000-4000-8000-000000000030","qty":1,"price":100,"from":[{"wh":"bad55000-0000-4000-8000-000000000020","qty":1}]}]');
set local role authenticated;
do $$
declare
  web uuid:='bad55000-0000-4000-8000-000000000061';
  tender jsonb;
  ops bigint:=(select count(*) from cash_ops);
  moves bigint:=(select count(*) from stock_movements);
  receipts bigint:=(select count(*) from sales);
begin
  for attempt in 1..2 loop
    begin
      perform site_order_complete('bad55000-0000-4000-8000-000000000062','[{"method":"cash","amount":100}]');
      raise exception 'Ambiguous payment accepted';
    exception when check_violation then assert sqlerrm like '%Не принимайте оплату повторно%'; end;
  end loop;
  assert (select payment_review and not paid and status='confirmed' and sale_id is null
          from site_orders where id='bad55000-0000-4000-8000-000000000062');
  for tender in select value from jsonb_array_elements('[[{"method":"transfer","amount":100}],[{"method":"cash","amount":100}],[]]') loop
    begin
      perform site_order_complete(web,tender);
      raise exception 'Paid web order recorded a second payment';
    exception when check_violation then assert sqlerrm like '%Не принимайте оплату повторно%'; end;
  end loop;
  begin
    perform crm_order_save(jsonb_build_object('id',web,'paid',false,'items','[{"qty":1}]'::jsonb));
    raise exception 'Stale form cleared payment flag';
  exception when check_violation then assert sqlerrm like '%отметку об оплате%'; end;
  assert (select paid and status='confirmed' and sale_id is null from site_orders where id=web);
  assert (select count(*)=ops from cash_ops);
  assert (select count(*)=moves from stock_movements);
  assert (select count(*)=receipts from sales);
end $$;
reset role;
set local role authenticated;
do $$
declare wh uuid:='bad55000-0000-4000-8000-000000000020'; web uuid:='bad55000-0000-4000-8000-000000000021';
  pid uuid:='bad55000-0000-4000-8000-000000000030'; sn uuid:='bad55000-0000-4000-8000-000000000031';
  args jsonb; a uuid; b uuid; first_order jsonb; second_order jsonb;
begin
  begin
    perform create_sale(web,null,jsonb_build_array(jsonb_build_object('product_id',pid,'price',100,'qty',1)),
      '[{"method":"card","amount":100}]',0,null,0,null,'site');
    raise exception 'Direct sale from web reserve';
  exception when check_violation then
    if sqlerrm not like '%склад магазина%' then raise; end if;
  end;
  perform site_order_complete('bad55000-0000-4000-8000-000000000060','[{"method":"card","amount":100}]');
  begin
    perform site_order_complete('bad55000-0000-4000-8000-000000000060','[{"method":"card","amount":100}]');
    raise exception 'Repeated collection succeeded';
  exception when raise_exception then assert sqlerrm like '%уже проведён%'; end;
  assert (select o.status='done' and o.paid and s.channel='site' and s.total=100
                 and (select count(*)=1 and sum(amount)=100 from sale_payments where sale_id=s.id and method='card')
                 and (select count(*)=1 and sum(amount)=100 from cash_ops where ref=s.num and type='sale' and method='card')
          from site_orders o join sales s on s.id=o.sale_id where o.id='bad55000-0000-4000-8000-000000000060');
  -- A second call in the very same transaction must no longer be trusted.
  begin
    perform create_sale(web,null,jsonb_build_array(jsonb_build_object('product_id',pid,'price',100,'qty',1)),
      '[{"method":"card","amount":100}]',0,null,0,null,'site');
    raise exception 'Site checkout leaked into next sale';
  exception when check_violation then
    if sqlerrm not like '%склад магазина%' then raise; end if;
  end;
  assert (select qty=3 from stock where product_id=pid and warehouse_id=web);
  args:=jsonb_build_object('point_id','bad55000-0000-4000-8000-000000000010','customer_id','bad55000-0000-4000-8000-000000000040','product_id',sn,'price',100);
  a:=preorder_create(args);
  perform save_stock_document(null,jsonb_build_object('type','in','wh_to',wh,'request_id',gen_random_uuid()),
    jsonb_build_array(jsonb_build_object('product_id',sn,'qty',1,'cost',50,'new_units',jsonb_build_array(jsonb_build_object('serial_no','QAHOLD1234')))),true);
  b:=preorder_create(args);
  assert (select status='arrived' from preorders where id=a);
  assert (select status='waiting' from preorders where id=b);
  perform preorder_cancel(a,0,'cash','QA');
  assert (select status='arrived' from preorders where id=b);
  perform preorder_sell(b,'[{"method":"cash","amount":100}]');
  assert (select status='sold' from units where serial_no='QAHOLD1234');
  first_order:=jsonb_build_object('p_head',jsonb_build_object('request_id',a,'supplier_id','bad55000-0000-4000-8000-000000000050','wh_id',wh,'status','draft'),
    'p_lines',jsonb_build_array(jsonb_build_object('product_id',pid,'qty',2,'cost',12.55)));
  second_order:=jsonb_set(first_order,'{p_head,request_id}',to_jsonb(b));
  begin
    perform save_purchase_drafts(jsonb_build_array(first_order,jsonb_set(second_order,'{p_lines,0,qty}','0')));
    raise exception 'Invalid draft accepted';
  exception when check_violation then null; end;
  assert not exists(select from purchase_orders where id in (a,b));
  assert save_purchase_drafts(jsonb_build_array(first_order,second_order))=array[a,b];
  begin
    perform save_purchase_drafts(jsonb_build_array(first_order,second_order));
    raise exception 'Duplicate drafts accepted';
  exception when unique_violation then null; end;
  assert (select count(*)=2 and sum(qty*cost)=50.20 from purchase_order_lines where po_id in (a,b));
end $$;
-- A cashier receiving a SKU wanted by both points must not read or write
-- another point's order. The receipt should satisfy the local queue.
reset role;
insert into customers(id,name,point_id) values ('bad55000-0000-4000-8000-000000000041','QA local','bad55000-0000-4000-8000-000000000010');
set local role authenticated;
select preorder_create('{"product_id":"bad55000-0000-4000-8000-000000000030","point_id":"bad55000-0000-4000-8000-000000000011","customer_id":"bad55000-0000-4000-8000-000000000040","price":100}');
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000002';
do $$
declare pid uuid:='bad55000-0000-4000-8000-000000000030'; wh uuid:='bad55000-0000-4000-8000-000000000020'; local_id uuid;
begin
  local_id:=preorder_create(jsonb_build_object('product_id',pid,'point_id',my_point(),'customer_id','bad55000-0000-4000-8000-000000000041','price',100));
  perform save_stock_document(null,jsonb_build_object('type','in','wh_to',wh,'request_id',gen_random_uuid(),'note','Быстрая приёмка'),
    jsonb_build_array(jsonb_build_object('product_id',pid,'qty',1,'new_units','[]'::jsonb)),true);
  assert (select status='arrived' from preorders where id=local_id);
  assert not exists(select from preorders where point_id<>my_point());
  assert (select qty=1 from retail_holds() where product_id=pid);
  declare next_id uuid;
  begin
    next_id:=preorder_create(jsonb_build_object('product_id',pid,'point_id',my_point(),'customer_id','bad55000-0000-4000-8000-000000000041','price',100));
    assert (select status='waiting' from preorders where id=next_id);
    perform preorder_cancel(local_id,0,'cash','QA');
    assert (select status='arrived' from preorders where id=next_id);
    local_id:=next_id;
  end;
  perform preorder_cancel(local_id,0,'cash','QA');
  assert not exists(select from retail_holds() where product_id=pid);
end $$;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000001';
do $$begin assert exists(select from preorders where status='waiting' and point_id='bad55000-0000-4000-8000-000000000011'); end$$;
set constraints check_retail_holds deferred;
do $$
declare pid uuid:='bad55000-0000-4000-8000-000000000030'; wh uuid:='bad55000-0000-4000-8000-000000000020';
  web uuid:='bad55000-0000-4000-8000-000000000021'; spare uuid;
  lines jsonb:=jsonb_build_array(jsonb_build_object('product_id',pid,'qty',1));
begin
  insert into warehouses(name,kind) values ('QA retail spare','Склад') returning id into spare;
  perform save_stock_document(null,jsonb_build_object('type','transfer','wh_from',wh,'wh_to',spare),lines,true);
  set constraints check_retail_holds immediate;
  assert (select qty=1 from stock where product_id=pid and warehouse_id=spare);
  assert (select qty=1 from retail_holds() where product_id=pid);
  set constraints check_retail_holds deferred;
  begin
    perform save_stock_document(null,jsonb_build_object('type','transfer','wh_from',spare,'wh_to',web),lines,true);
    set constraints check_retail_holds immediate;
    raise exception 'Moved a preorder to site stock';
  exception when check_violation then
    if sqlerrm not like '%в резерве по предзаказу%' then raise; end if;
  end;
  assert (select qty=1 from stock where product_id=pid and warehouse_id=spare);
  assert (select qty=3 from stock where product_id=pid and warehouse_id=web);
end $$;
-- Reopening the importer, changing the destination or retrying after a lost
-- reply must not add the same opening balance again. Normal receipts still work.
do $$
declare
  wh uuid:='bad55000-0000-4000-8000-000000000020'; other_wh uuid;
  pid uuid; label text:='Перенос из МойСклад'; h jsonb; lines jsonb; first_doc uuid;
begin
  insert into products(name,price) values ('QA opening balance',100) returning id into pid;
  insert into warehouses(name) values ('QA import') returning id into other_wh;
  lines:=jsonb_build_array(jsonb_build_object('product_id',pid,'qty',3,'cost',12.55));
  h:=jsonb_build_object('type','in','wh_to',wh,'note',label||' · '||gen_random_uuid());
  first_doc:=(save_stock_document(null,h,lines,true)->>'id')::uuid;
  begin
    perform save_stock_document(null,h||jsonb_build_object('wh_to',other_wh),lines,true);
    raise exception 'Moved opening balance duplicated';
  exception when unique_violation then
    if sqlerrm not like 'Остатки уже перенесены%' then raise; end if;
  end;
  assert (select sum(qty)=3 from stock where product_id=pid);
  perform save_stock_document(null,h||jsonb_build_object('note',label||' · '||gen_random_uuid()),lines,true);
  perform save_stock_document(null,h||jsonb_build_object('note','Обычная приёмка'),lines,true);
  assert (select sum(qty)=9 from stock where product_id=pid);
  perform cancel_doc(first_doc);
  perform save_stock_document(null,h,lines,true);
  assert (select sum(qty)=9 from stock where product_id=pid);
  perform save_stock_document(null,jsonb_build_object('type','in','wh_to',other_wh,'note',label),lines,true);
  begin
    perform save_stock_document(null,jsonb_build_object('type','in','wh_to',other_wh,'note',label||' · '||gen_random_uuid()),lines,true);
    raise exception 'Legacy opening balance duplicated';
  exception when unique_violation then
    if sqlerrm not like 'Остатки уже перенесены%' then raise; end if;
  end;
  assert (select qty=3 from stock where product_id=pid and warehouse_id=other_wh);
end $$;
rollback;
-- New external orders follow the configured stock sources, never a payload point.
begin;
insert into auth.users(id) select ('bad58000-0000-4000-8000-00000000000'||n)::uuid from generate_series(1,3) n;
insert into points(id,name) values ('bad58000-0000-4000-8000-000000000011','QA A'),('bad58000-0000-4000-8000-000000000012','QA B');
insert into staff(id,full_name,role,point_id) values
 ('bad58000-0000-4000-8000-000000000001','A','seller','bad58000-0000-4000-8000-000000000011'),
 ('bad58000-0000-4000-8000-000000000002','B','seller','bad58000-0000-4000-8000-000000000012'),
 ('bad58000-0000-4000-8000-000000000003','M','manager',null);
insert into warehouses(id,name,point_id) values
 ('bad58000-0000-4000-8000-000000000021','QA stock A','bad58000-0000-4000-8000-000000000011'),
 ('bad58000-0000-4000-8000-000000000022','QA stock B','bad58000-0000-4000-8000-000000000012'),
 ('bad58000-0000-4000-8000-000000000023','QA no point',null),
 ('bad58000-0000-4000-8000-000000000024','QA web',null);
insert into products(id,name,price,on_site) values ('bad58000-0000-4000-8000-000000000030','QA route',500,true);
insert into stock_movements(product_id,warehouse_id,type,qty,ref)
 select 'bad58000-0000-4000-8000-000000000030',id,'in',5,'QA route' from warehouses
 where id::text like 'bad58000-%' and name<>'QA web';
update settings set site_orders=true,site_reserve_wh='bad58000-0000-4000-8000-000000000024',
 site_warehouses=array['bad58000-0000-4000-8000-000000000021'::uuid] where id=1;
set local request.jwt.claim.sub='';
set local qa.msg='{"source":"woocommerce","status":"processing","paid":false,"point_id":"bad58000-0000-4000-8000-000000000012","total":500,"line_items":[{"name":"QA route","crm_product_id":"bad58000-0000-4000-8000-000000000030","quantity":1,"total":500}]}';
set local role service_role;
select site_order_upsert(current_setting('qa.msg')::jsonb||'{"id":9999110001}');
reset role;
do $$begin
 assert exists(select from site_orders where woo_id=9999110001 and point_id='bad58000-0000-4000-8000-000000000011'),'order not assigned to A';
end$$;
do $$
declare
 a uuid:='bad58000-0000-4000-8000-000000000021';
 b uuid:='bad58000-0000-4000-8000-000000000022';
 msg jsonb:=current_setting('qa.msg')::jsonb;
 original uuid:=(select id from site_orders where woo_id=9999110001);
begin
 update settings set site_warehouses=array[b] where id=1;
 assert site_order_upsert(msg||'{"id":9999110001}')=original;
 perform site_order_upsert(msg||'{"id":9999110002}');
 update settings set site_warehouses=array[a,b] where id=1;
 perform site_order_upsert(msg||'{"id":9999110003}');
 update settings set site_warehouses='{}' where id=1;
 perform site_order_upsert(msg||'{"id":9999110004}');
 update settings set site_warehouses=array[a],site_orders=false where id=1;
 perform site_order_upsert(msg||'{"id":9999110005}');
 update settings set site_orders=true,site_warehouses=array['bad58000-0000-4000-8000-000000000023'::uuid] where id=1;
 perform site_order_upsert(msg||'{"id":9999110006}');
 insert into warehouses(id,name,point_id,is_active)
 values ('bad58000-0000-4000-8000-000000000025','QA inactive','bad58000-0000-4000-8000-000000000011',false);
 update settings set site_warehouses=array[a,'bad58000-0000-4000-8000-000000000025'::uuid] where id=1;
 perform site_order_upsert(msg||'{"id":9999110007}');
 update settings set site_warehouses=array[a] where id=1;
 perform site_order_upsert(msg||'{"id":9999110003}');
 assert (select count(*)=5 and bool_and(point_id is null and route_blocked and problems is not null and items->0->'from'='[]'::jsonb)
         from site_orders where woo_id between 9999110003 and 9999110007);
 assert (select count(*)=2 and bool_and(qty=4) from stock where product_id='bad58000-0000-4000-8000-000000000030' and warehouse_id in(a,b));
 assert (select qty=2 from stock where product_id='bad58000-0000-4000-8000-000000000030' and warehouse_id='bad58000-0000-4000-8000-000000000024');
end$$;
set local role authenticated;
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000001';
do $$begin
 assert (select count(*)=1 and min(woo_id)=9999110001 from site_orders where woo_id between 9999110001 and 9999110007);
end$$;
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000002';
do $$begin
 assert (select count(*)=1 and min(woo_id)=9999110002 from site_orders where woo_id between 9999110001 and 9999110007);
end$$;
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000003';
do $$declare blocked uuid;begin
 assert (select count(*)=7 from site_orders where woo_id between 9999110001 and 9999110007);
 select id into strict blocked from site_orders where woo_id=9999110003;
 begin
   perform site_order_confirm(blocked);
   raise exception 'Missing point accepted';
 exception when check_violation then assert sqlerrm like '%точк%'; end;
 begin
   perform site_order_complete(blocked,'[{"method":"card","amount":500}]');
   raise exception 'Unassigned order sold';
 exception when check_violation then assert sqlerrm like '%точк%'; end;
 begin
   perform crm_order_save(jsonb_build_object('id',blocked,'items','[{"qty":1}]'::jsonb));
   raise exception 'Unassigned order edited';
 exception when check_violation then assert sqlerrm like '%точк%'; end;
end$$;
reset role;
-- A shared reserve cannot be sold even by a manager.
do $$declare shared uuid:=(select id from site_orders where woo_id=9999110001);
begin
 begin
  perform site_order_complete(shared,'[{"method":"card","amount":500}]');
  raise exception 'Shared reserve accepted';
 exception when check_violation then assert sqlerrm like '%Управляющ%'; end;
end$$;
set local request.jwt.claim.sub='';
insert into warehouses(id,name,point_id) values
 ('bad58000-0000-4000-8000-000000000026','QA local reserve','bad58000-0000-4000-8000-000000000011');
update settings set site_reserve_wh='bad58000-0000-4000-8000-000000000026' where id=1;
insert into shifts(point_id,num,open_cash) values ('bad58000-0000-4000-8000-000000000011','QA local',0);
insert into products(id,name,price,on_site,track_serial)
 values('bad58000-0000-4000-8000-000000000031','QA serial',500,true,true);
insert into stock_movements(product_id,warehouse_id,type,qty,ref)
 values('bad58000-0000-4000-8000-000000000031','bad58000-0000-4000-8000-000000000021','in',2,'QA');
insert into units(product_id,warehouse_id,serial_no,status,on_site,price)
 select 'bad58000-0000-4000-8000-000000000031','bad58000-0000-4000-8000-000000000021','QA-RES-'||n,'in_stock',true,500 from generate_series(1,2) n;
do $$declare msg jsonb:=current_setting('qa.msg')::jsonb; u uuid;
begin
 perform site_order_upsert(msg||'{"id":9999110020}');
 perform site_order_upsert(msg||'{"id":9999110021}');
 msg:=jsonb_set(msg,'{line_items,0,crm_product_id}','"bad58000-0000-4000-8000-000000000031"');
 for i in 1..2 loop
  select id into strict u from units where serial_no='QA-RES-'||i;
  perform site_order_upsert(jsonb_set(msg,'{line_items,0,crm_unit_id}',to_jsonb(u))||jsonb_build_object('id',9999110021+i));
 end loop;
end$$;
select set_config('qa.order',(select id::text from site_orders where woo_id=9999110020),true);
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000003';
do $$declare ordinary uuid:=current_setting('qa.order')::uuid;
begin
 begin
  update site_orders set reserve_point_at_import=null,reserve_wh_at_import=null where id=ordinary;
  perform site_order_complete(ordinary,'[{"method":"card","amount":500}]');
  raise exception 'Legacy hold accepted';
 exception when check_violation then assert sqlerrm like '%Управляющ%'; end;
 begin
  update site_orders set items=jsonb_set(items,'{0,from,0,wh}','"bad58000-0000-4000-8000-000000000022"') where id=ordinary;
  perform site_order_complete(ordinary,'[{"method":"card","amount":500}]');
  raise exception 'Foreign source accepted';
 exception when check_violation then assert sqlerrm like '%Управляющ%'; end;
 begin
  update settings set site_reserve_wh='bad58000-0000-4000-8000-000000000024' where id=1;
  perform site_order_cancel(ordinary,'QA');
  raise exception 'Released from wrong warehouse';
 exception when check_violation then assert sqlerrm like '%Управляющ%'; end;
end$$;
set local role authenticated;
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000002';
do $$begin
 begin
  perform site_order_complete(current_setting('qa.order')::uuid,'[{"method":"card","amount":500}]');
  raise exception 'Other seller accepted';
 exception when insufficient_privilege then null; end;
end$$;
reset role;
set local request.jwt.claim.sub='';
update units set last_ref='QA OTHER' where serial_no='QA-RES-1';
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000003';
do $$begin
 begin
  perform site_order_complete((select id from site_orders where woo_id=9999110022),'[{"method":"card","amount":500}]');
  raise exception 'Wrong serial accepted';
 exception when check_violation then assert sqlerrm like '%Управляющ%'; end;
end$$;
update units set last_ref=(select num from site_orders where woo_id=9999110022) where serial_no='QA-RES-1';
set local role authenticated;
set local request.jwt.claim.sub='bad58000-0000-4000-8000-000000000001';
do $$declare row_data site_orders; receipt uuid;
begin
 for row_data in select * from site_orders where woo_id between 9999110020 and 9999110023 order by woo_id loop
  if row_data.woo_id in (9999110021,9999110023) then
   perform site_order_cancel(row_data.id,'QA');
   assert (select status='cancelled' and sale_id is null from site_orders where id=row_data.id);
  else
   receipt:=site_order_complete(row_data.id,'[{"method":"card","amount":500}]');
   begin
    perform site_order_complete(row_data.id,'[{"method":"card","amount":500}]');
    raise exception 'Duplicate issue';
   exception when raise_exception then assert sqlerrm like '%уже проведён%'; end;
   assert (select count(*)=1 and sum(amount)=500 from sale_payments where sale_id=receipt);
   assert (select point_id=row_data.point_id and channel='site' from sales where id=receipt);
  end if;
 end loop;
end$$;
reset role;
do $$begin
 assert (select count(*)=2 and sum(amount)=1000 from cash_ops where type='sale' and ref in
   (select s.num from sales s join site_orders o on s.id=o.sale_id where o.woo_id between 9999110020 and 9999110023));
 assert (select status='sold' from units where serial_no='QA-RES-1');
 assert (select status='in_stock' and warehouse_id='bad58000-0000-4000-8000-000000000021' from units where serial_no='QA-RES-2');
 assert (select qty=3 from stock where warehouse_id='bad58000-0000-4000-8000-000000000021' and product_id='bad58000-0000-4000-8000-000000000030');
end$$;
rollback;

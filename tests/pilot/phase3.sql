insert into auth.users(id) values ('bad55000-0000-4000-8000-000000000001'),('bad55000-0000-4000-8000-000000000002'),('bad55000-0000-4000-8000-000000000003');
insert into points(id,name) values ('bad55000-0000-4000-8000-000000000010','QA retail'),('bad55000-0000-4000-8000-000000000011','QA other');
insert into staff(id,full_name,role,point_id) values
  ('bad55000-0000-4000-8000-000000000001','QA admin','owner',null),
  ('bad55000-0000-4000-8000-000000000003','QA colleague','seller','bad55000-0000-4000-8000-000000000010'),
  ('bad55000-0000-4000-8000-000000000002','QA seller','seller','bad55000-0000-4000-8000-000000000010');
insert into warehouses(id,name,point_id) values
  ('bad55000-0000-4000-8000-000000000020','QA cash','bad55000-0000-4000-8000-000000000010'),
  ('bad55000-0000-4000-8000-000000000021','QA web',null);
update points set cash_wh='bad55000-0000-4000-8000-000000000020' where id='bad55000-0000-4000-8000-000000000010';
update settings set site_reserve_wh='bad55000-0000-4000-8000-000000000021' where id=1;
insert into shifts(point_id,num,open_cash) values ('bad55000-0000-4000-8000-000000000010','QA reserve',0);
insert into products(id,name,price) values ('bad55000-0000-4000-8000-000000000030','QAhold',100);
insert into customers(id,name) values ('bad55000-0000-4000-8000-000000000040','QA hold');
insert into products(id,name,price,track_serial) values ('bad55000-0000-4000-8000-000000000031','QAserial',100,true);
insert into storage.objects(bucket_id,name) values('repair-photos','intake/mock-11.jpg');
insert into stock_movements(product_id,warehouse_id,type,qty,ref)
  values ('bad55000-0000-4000-8000-000000000030','bad55000-0000-4000-8000-000000000020','in',3,'QA');
set local role authenticated;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000001';
-- Check real read models for the journal and the device history as a signed-in user.
select r.id,r.unit_id,r.imei,r.point_id,r.closed_at,r.final_price,r.status from repairs r limit 0;
select s.id,s.num,s.shift_id,s.tradein_amount,s.total,i.id,i.serial,i.unit_id,i.line_discount,i.warranty_months,
       ri.id,ri.sale_item_id,ri.qty,ret.id,ret.num,ret.shift_id,ret.sale_id,ret.amount,ret.method,ret.reason,ret.is_defect
  from sales s join sale_items i on i.sale_id=s.id join return_items ri on ri.sale_item_id=i.id
  join returns ret on ret.id=ri.return_id limit 0;
select d.id,d.type,d.status,d.posted_at,l.product_id,l.unit_ids,l.new_units,p.path
  from stock_docs d join stock_doc_lines l on l.doc_id=d.id join stock_doc_photos p on p.doc_id=d.id limit 0;
do $
declare pt uuid:='bad55000-0000-4000-8000-000000000010'; wh uuid:='bad55000-0000-4000-8000-000000000020';
 pid uuid:='bad55000-0000-4000-8000-000000000030'; sn uuid:='bad55000-0000-4000-8000-000000000031';
 cid uuid:='bad55000-0000-4000-8000-000000000040'; sh uuid:=current_shift(pt); uid uuid; po uuid;
 req uuid:=gen_random_uuid(); sale uuid; args jsonb; lines jsonb; rid uuid:=gen_random_uuid();
 reply jsonb; issue_id uuid:=gen_random_uuid(); price_rows jsonb;
begin
  assert sh is not null;
  assert not has_function_privilege('anon','icase3_checkout(uuid,uuid,uuid,jsonb)','execute');
  assert not has_function_privilege('authenticated','icase3_customer(uuid,jsonb,text)','execute');
  po:=preorder_create(jsonb_build_object('point_id',pt,'customer_id',cid,'product_id',sn,'price',100,'deposit',20));
  perform save_stock_document(null,jsonb_build_object('type','in','wh_to',wh,'request_id',gen_random_uuid()),
    jsonb_build_array(jsonb_build_object('product_id',sn,'qty',1,'cost',50,'new_units',jsonb_build_array(jsonb_build_object('serial_no','QAFLOW12345')))),true);
  select unit_id into strict uid from preorders where id=po and status='arrived';
  lines:=jsonb_build_array(jsonb_build_object('product_id',sn,'unit_id',uid,'qty',1,'price',100),
                           jsonb_build_object('product_id',pid,'qty',1,'price',100,'serial','QA-MANUAL'));
  args:=jsonb_build_object('p_wh',wh,'p_items',lines,'p_payments','[{"method":"cash","amount":79.99},{"method":"card","amount":100.01}]'::jsonb,
    'preorder',jsonb_build_object('index',0,'id',po,'product_id',sn,'unit_id',uid,'customer_id',cid,'price',100,'deposit',20));
  begin
    perform icase3_checkout(req,pt,sh,jsonb_set(jsonb_set(args,'{p_payments,0,amount}','79.995'),'{p_payments,1,amount}','100.005'));
    raise exception 'payment fractions below one kopek were accepted';
  exception when check_violation then null; end;
  begin
    perform icase3_checkout(req,pt,sh,jsonb_set(args,'{preorder,deposit}','10'));
    raise exception 'stale deposit accepted';
  exception when check_violation then null; end;
  begin
    perform icase3_checkout(req,pt,sh,jsonb_set(args,'{p_payments,0,amount}','79.98'));
    raise exception 'unbalanced checkout accepted';
  exception when check_violation then null; end;
  begin
    perform icase3_checkout(req,pt,sh,jsonb_set(jsonb_set(args,'{p_items,1,qty}','4'),'{p_payments,0,amount}','379.99'));
    raise exception 'oversold';
  exception when others then
    if sqlerrm='oversold' then raise; end if;
  end;
  assert (select status='arrived' and sale_id is null from preorders where id=po);
  assert (select status='reserved' from units where id=uid);
  assert (select count(*)=0 from sales);
  assert pos_register_result(req) is null;
  sale:=icase3_checkout(req,pt,sh,args);
  assert sale=icase3_checkout(req,pt,sh,args);
  assert (select status='done' and sale_id=sale from preorders where id=po);
  assert (select count(*)=1 and sum(total)=200 from sales);
  assert (select count(*)=2 from sale_items where sale_id=sale);
  assert (select serial='QA-MANUAL' from sale_items where sale_id=sale and product_id=pid);
  assert (select sum(amount)=200 from cash_ops where shift_id=sh);
  assert (select count(*)=1 from sale_payments where sale_id=sale and method='prepaid' and amount=20);
  assert (select status='sold' from units where id=uid);
  begin
    perform icase3_checkout(req,pt,sh,args||'{"changed":true}');
    raise exception 'request reused';
  exception when unique_violation then null; end;
  raise notice 'PASS combined receipt, deposit, rollback of reserved unit, duplicate and stale request';

  args:=jsonb_build_object('request_id',rid,'point_id',pt,'customer','{"name":"QA customer","phone":"9011234567"}'::jsonb,
    'device','QA phone','problem','QA test','estimate',150,'prepay',25,'warranty_days',90,
    'works','[{"name":"one","price":50,"qty":1},{"name":"two","price":50,"qty":2}]'::jsonb,
    'photos','["intake/mock-11.jpg"]'::jsonb);
  begin
    perform icase3_intake(jsonb_set(args,'{works,1,qty}','0'));
    raise exception 'invalid second service accepted';
  exception when check_violation then null; end;
  begin
    perform icase3_intake(jsonb_set(args,'{photos,0}','"intake/missing.jpg"'));
    raise exception 'missing photo accepted';
  exception when check_violation then null; end;
  assert not exists(select from repairs where id=rid);
  assert not exists(select from customers where phone='9011234567');
  assert (select sum(amount)=200 from cash_ops where shift_id=sh);
  reply:=icase3_intake(args);
  assert reply=icase3_intake(args);
  assert (reply->>'paid')::numeric=25 and jsonb_array_length(reply->'works')=2;
  assert (select count(*)=1 from repair_photos where repair_id=rid);
  assert (select count(*)=2 from repair_services where repair_id=rid);
  begin
    perform icase3_issue(issue_id,rid,150,'[{"method":"cash","amount":124.99}]',30);
    raise exception 'partial settlement accepted';
  exception when check_violation then null; end;
  assert (select status<>'done' and warranty_days=90 from repairs where id=rid);
  assert repair_paid(rid)=25;
  assert icase3_issue(issue_id,rid,150,'[{"method":"cash","amount":125}]',30)=rid;
  assert icase3_issue(issue_id,rid,150,'[{"method":"cash","amount":125}]',30)=rid;
  assert (select status='done' and warranty_days=30 from repairs where id=rid);
  assert repair_paid(rid)=150;
  raise notice 'PASS atomic intake, rollback after work or photo failure, warranty and settlement';

  price_rows:=jsonb_build_array(jsonb_build_object('product_id',pid,'before',100,'after',200),
    jsonb_build_object('product_id',sn,'unit_id',uid,'warehouse_id',wh,'before',100,'after',200));
  begin
    perform icase3_reprice(price_rows);
    raise exception 'sold serial repriced';
  exception when check_violation then null; end;
  assert (select price=100 from products where id=pid);
  assert icase3_reprice(price_rows-1)=1;
  assert (select price=200 from products where id=pid);
  raise notice 'PASS stale batch fully rolled back and valid reprice applied';
  perform save_stock_document(null,jsonb_build_object('type','in','wh_to',wh,'request_id',gen_random_uuid()),
    jsonb_build_array(jsonb_build_object('product_id',sn,'qty',1,'cost',50,'new_units',jsonb_build_array(jsonb_build_object('serial_no','QAFLOW54321')))),true);
  select id into strict uid from units where serial_no='QAFLOW54321';
  price_rows:=jsonb_build_array(jsonb_build_object('product_id',sn,'unit_id',uid,'warehouse_id',wh,'before',100,'after',150.99));
  assert icase3_reprice(price_rows)=1;
  assert (select price=150.99 from units where id=uid);
  assert (select price=100 from products where id=sn);
  begin
    perform icase3_reprice(price_rows);
    raise exception 'stale price overwritten';
  exception when check_violation then null; end;
  raise notice 'PASS unit price isolated from product and stale value rejected';

  req:=gen_random_uuid();
  args:=jsonb_build_object('p_wh',wh,'customer','{"name":"QA retail","phone":"9011234568"}'::jsonb,
    'p_items',jsonb_build_array(jsonb_build_object('product_id',pid,'qty',1,'price',200)),
    'p_payments','[{"method":"cash","amount":200}]'::jsonb);
  begin
    perform icase3_checkout(req,pt,sh,jsonb_set(args,'{p_payments,0,amount}','199.99'));
    raise exception 'missing kopek';
  exception when check_violation then null; end;
  begin
    perform icase3_checkout(req,pt,sh,args||'{"p_tradein_amount":201,"p_payments":[]}'::jsonb);
    raise exception 'trade-in above order total accepted';
  exception when check_violation then null; end;
  assert not exists(select from customers where phone='9011234568');
  assert (select qty=2 from stock where product_id=pid and warehouse_id=wh);
  sale:=icase3_checkout(req,pt,sh,args);
  assert (select count(*)=1 from customers where phone='9011234568');
  assert (select qty=1 from stock where product_id=pid and warehouse_id=wh);
  perform pos_shift_operation(gen_random_uuid(),pt,sh,'close',shift_expected_cash(sh),'QA',shift_expected_cash(sh));
  assert sale=icase3_checkout(req,pt,sh,args);
  assert (select count(*)=2 from sales);
  begin
    perform icase3_checkout(gen_random_uuid(),pt,sh,args);
    raise exception 'new sale on old shift';
  exception when check_violation then null; end;
  begin
    perform icase3_intake(jsonb_build_object('request_id',gen_random_uuid(),'point_id',pt,'device','QA test',
      'problem','QA problem','estimate',10,'prepay',5,'works','[]'::jsonb,'photos','[]'::jsonb));
    raise exception 'intake without requested prepayment';
  exception when others then
    if sqlerrm not like '%смен%' then raise; end if;
  end;
  assert (select count(*)=1 from repairs);
  raise notice 'PASS rollback customer, sale retry after close and no silent intake without payment';
  set constraints all immediate;
end $$;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000002';
do $$
begin
  begin
    perform icase3_reprice('[]');
    raise exception 'seller repriced stock';
  exception when insufficient_privilege then null; end;
  begin
    perform icase3_intake(jsonb_build_object('request_id',gen_random_uuid(),'point_id','bad55000-0000-4000-8000-000000000011'));
    raise exception 'foreign point accepted';
  exception when insufficient_privilege then null; end;
end $$;
rollback;

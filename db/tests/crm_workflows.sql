-- Disposable data, including the authenticated operator. Never run against the live database.
begin;
insert into auth.users(id) values ('ca720000-0000-4000-8000-000000000001');
insert into staff(id,full_name,role) values ('ca720000-0000-4000-8000-000000000001','CRM QA','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','ca720000-0000-4000-8000-000000000001',true);
do $$
declare
  pt uuid; wh uuid; sw uuid; other_sw uuid; cid uuid; prod uuid; sup uuid; acct uuid; doc uuid;
  rp uuid; po uuid; web uuid; op uuid; dbt uuid; pz uuid; tid uuid; alt uuid;
  pay_request uuid:=gen_random_uuid(); model uuid; svc uuid; req uuid;
  serial_id uuid; item jsonb; base jsonb; payload jsonb; bad numeric; sale uuid;
begin
  insert into points(name) values ('CRM QA') returning id into pt;
  insert into warehouses(name,point_id) values ('CRM QA',pt) returning id into wh;
  insert into warehouses(name,point_id) values ('Сервис QA',pt) returning id into sw;
  update points set cash_wh=wh,service_wh=sw where id=pt;
  insert into points(name) values ('Другая точка QA') returning id into alt;
  insert into warehouses(name,point_id) values ('Сервис другой точки QA',alt) returning id into other_sw;
  update points set service_wh=other_sw where id=alt;
  begin
    update points set service_wh=other_sw where id=pt;
    raise exception 'Foreign service warehouse accepted';
  exception when check_violation then null; end;
  begin
    update settings set site_warehouses=array[sw] where id=1;
    raise exception 'Published service stock';
  exception when check_violation then null; end;
  insert into shifts(point_id,num,open_cash) values(pt,'QA-72',1000);
  insert into customers(name,phone) values ('Клиент','9900000072') returning id into cid;
  insert into customers(name,phone) values ('Дубль','9900000073') returning id into alt;
  insert into tasks(title,customer_id) values('Позвонить',alt) returning id into tid;
  insert into waitlist(customer_id,request) values(alt,'CRM QA');
  perform merge_customers(alt,cid);
  assert exists(select 1 from waitlist where request='CRM QA' and customer_id=cid);
  assert (select customer_id=cid from tasks where id=tid), 'Customer task lost on merge';
  update tasks set status='done' where id=tid;
  insert into suppliers(name) values ('CRM QA') returning id into sup;
  insert into products(name,price,cost) values ('Кабель',100.25,40.25) returning id into prod;
  insert into stock_docs(num,type,wh_to) values('QA-72','in',wh) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,10,40.25);
  perform post_doc(doc);
  assert (select qty=10 from stock where product_id=prod and warehouse_id=wh);
  perform cancel_doc(doc);
  assert coalesce((select qty from stock where product_id=prod and warehouse_id=wh),0)=0;
  insert into stock_docs(num,type,wh_to) values('QA-73','in',wh) returning id into doc;  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,10,40.25);  perform post_doc(doc);
  insert into fin_accounts(name,kind) values('QA','bank') returning id into acct;
  dbt:=debt_create(jsonb_build_object('customer_id',cid,'direction','in','amount',100.25,'counterparty','Клиент'));
  op:=fin_op_create(jsonb_build_object('account_id',acct,'amount',100.25,'kind','in','debt_id',dbt));
  assert (select status='closed' from debts where id=dbt);
  perform fin_op_cancel(op);
  assert (select status='open' from debts where id=dbt);
  base:=jsonb_build_object('point_id',pt,'customer_id',cid);
  pz:=preorder_create(base||jsonb_build_object('product_id',prod,'deposit',0.1,'price',100.35,'method','card'));
  perform preorder_pay(pz,100.25,'card');
  perform preorder_cancel(pz,100.35,'card','QA');
  assert (select sum(amount)=0 from cash_ops where ref=(select num from preorders where id=pz));
  item:=jsonb_build_object('product_id',prod,'qty',1,'price',100.25,'name','Кабель');
  begin
    perform crm_order_save(base||jsonb_build_object('warehouse_id',sw,'items',jsonb_build_array(item),'name','Клиент','phone','9900000072'));
    raise exception 'Reserved service stock';
  exception when check_violation then null; end;
  web:=crm_order_save(base||jsonb_build_object('warehouse_id',wh,'items',jsonb_build_array(item),'name','Клиент','phone','9900000072'));
  perform site_order_cancel(web,'QA');
  assert (select qty=10 from stock where product_id=prod and warehouse_id=wh);
  rp:=repair_create(base||'{"estimate":100.35,"device":"Телефон","problem":"Экран","prepay":0.10,"prepay_method":"card"}');
  assert (select sum(amount)=0.10 from cash_ops where ref=(select num from repairs where id=rp));
  foreach bad in array array[100.24,100.26,100.249] loop
    begin
      perform repair_issue(rp,100.35,jsonb_build_array(jsonb_build_object('amount',bad,'method','card')));
      raise exception 'Mismatch accepted for repair %',bad;
    exception when check_violation then null;
    end;
    begin
      perform create_sale(wh,cid,jsonb_build_array(item),jsonb_build_array(jsonb_build_object('amount',bad,'method','card')));
      raise exception 'Mismatch accepted for order %',bad;
    exception when check_violation then null;
    end;
  end loop;
  perform repair_issue(rp,100.35,'[{"method":"cash","amount":10.1},{"method":"card","amount":90.15}]');
  assert (select sum(amount)=100.35 from cash_ops where ref=(select num from repairs where id=rp));
  sale:=create_sale(wh,cid,jsonb_build_array(item),'[{"method":"card","amount":100.25}]');
  begin
    perform create_return(sale,jsonb_build_array(jsonb_build_object('sale_item_id',
      (select id from sale_items where sale_id=sale),'qty',1)),100.25,'card','Брак',sw,true);
    raise exception 'Retail return accepted by service';
  exception when check_violation then null; end;
  assert not exists(select 1 from returns where sale_id=sale);
  assert (select total=100.25 from sales where id=sale);
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
  -- Intake through diagnostics, spare parts, settlement and a warranty return.
  insert into apple_models(family,name) values('iPhone','Repair QA 76') returning id into model;
  insert into services(name,price) values('Диагностика',100) returning id into svc;
  insert into service_prices(model_id,service_id,price) values(model,svc,100.35);
  payload:=base||jsonb_build_object('request_id',gen_random_uuid(),'model_id',model,'device','QA',
    'problem','Экран','estimate',100.35,'prepay',0.1,'prepay_method','card',
    'checklist','{"intake":{"Экран":"bad"}}'::jsonb,
    'services',jsonb_build_array(jsonb_build_object('service_id',svc,'price',100.35)));
  begin
    perform repair_create(payload||'{"estimate":200,"prepay":150}');
    raise exception 'Advance exceeds selected work';
  exception when check_violation then null; end;
  rp:=repair_create(payload);
  assert exists(select 1 from repairs where id=rp and model_id=model and checklist#>>'{intake,Экран}'='bad'),'missing model/checklist';
  assert (select count(*)=1 from repair_services where repair_id=rp and price=100.35),'missing work';
  begin
    perform repair_create(payload);
    raise exception 'Duplicate intake accepted';
  exception when unique_violation then null; end;
  assert repair_paid(rp)=0.1;
  perform repair_update(rp,'{"status":"diag","diagnosis":"Экран","warranty_days":0}');
  perform repair_update(rp,'{"status":"approve"}');
  perform repair_update(rp,'{"status":"work","approved":true,"approved_sum":100.35}');
  insert into stock_docs(num,type,wh_to) values('QA-sw-1','in',sw) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,1,40.25);
  perform post_doc(doc);
  insert into stock_docs(num,type,wh_to) values('QA-other_sw-2','in',other_sw) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,2,40.25);
  perform post_doc(doc);
  begin
    insert into repair_parts(repair_id,product_id,warehouse_id,name,qty) values(rp,prod,other_sw,'Кабель',1);
    raise exception 'Wrong service warehouse';
  exception when check_violation then null; end;
  insert into repair_parts(repair_id,product_id,warehouse_id,name,price,qty) values (rp,prod,sw,'Кабель',0,1);
  assert (select qty=0 from stock where product_id=prod and warehouse_id=sw);
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
  begin
    update repair_parts set warehouse_id=wh where repair_id=rp;
    raise exception 'Redirected return';
  exception when check_violation then null; end;
  perform repair_pay_once(pay_request,rp,10,'card');
  perform repair_pay_once(pay_request,rp,10,'card');
  assert repair_paid(rp)=10.10;
  begin
    perform repair_pay_once(pay_request,rp,11,'card');
    raise exception 'Changed payment accepted';
  exception when check_violation then null; end;
  perform repair_pay(rp,90.25,'card');
  begin
    perform repair_pay(rp,0.01,'card');
    raise exception 'Overpayment accepted';
  exception when check_violation then null; end;
  req:=repair_part_request(rp,prod,null,1,null);
  begin
    perform repair_update(rp,'{"status":"ready"}');
    raise exception 'Pending part ignored';
  exception when check_violation then null; end;
  begin
    perform repair_cancel(rp,'QA',-0.01,'card');
    raise exception 'Negative diagnostic fee accepted';
  exception when check_violation then null; end;
  perform repair_cancel(rp,'QA',10.10,'card');
  assert repair_paid(rp)=10.10;
  assert (select status='cancelled' from repair_part_requests where id=req);
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
  assert (select count(*)=1 from cash_ops where ref=(select num from repairs where id=rp) and type='refund' and amount=-90.25 and method='card');
  payload:=payload||jsonb_build_object('request_id',gen_random_uuid());
  rp:=repair_create(payload);
  req:=repair_part_request(rp,prod,null,1,null);
  perform repair_part_request_set(req,'arrived');
  assert (select status='work' from repairs where id=rp);
  perform repair_update(rp,'{"status":"ready"}');
  perform repair_issue(rp,0,'[{"method":"card","amount":-0.10}]');
  assert (select status='done' and final_price=0 from repairs where id=rp);
  assert repair_paid(rp)=0;
  req:=repair_create(base||jsonb_build_object('device','QA','problem','Гарантия','warranty_of',rp));
  assert (select warranty_of=rp from repairs where id=req);
  -- Linked work must not be left behind by a failed warehouse move.
  update service_prices set part_product_id=prod where model_id=model and service_id=svc;
  payload:=jsonb_build_object('model_id',model,'model_service',svc,'price',100.35);
  begin
    perform repair_set(req,payload||jsonb_build_object('warehouse_id',wh));
    raise exception 'Changed part accepted';
  exception when check_violation then null; end;
  payload:=payload||jsonb_build_object('part_id',prod);
  begin
    perform repair_set(req,payload||jsonb_build_object('warehouse_id',gen_random_uuid()));
    raise exception 'Unknown warehouse accepted';
  exception when raise_exception then
    if sqlerrm not like 'Проверьте склад%' then raise; end if;
  end;
  assert not exists(select 1 from repair_services where repair_id=req);
  begin
    perform repair_set(req,payload||jsonb_build_object('warehouse_id',wh));
    raise exception 'Retail source accepted';
  exception when check_violation then null; end;
  assert not exists(select 1 from repair_services where repair_id=req);
  assert (select qty=1 from stock where product_id=prod and warehouse_id=sw);
  perform repair_set(req,payload||jsonb_build_object('warehouse_id',sw));
  assert (select count(*)=1 from repair_services where repair_id=req);
  assert (select count(*)=1 from repair_parts where repair_id=req and not returned);
  assert (select qty=0 from stock where product_id=prod and warehouse_id=sw);
  perform repair_cancel(req,'QA',0,'cash');
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
  req:=repair_create(base||'{"device":"QA","problem":"Заявка сервиса"}');
  perform repair_set(req,payload);
  insert into stock_docs(num,type,wh_to) values('QA-wh-1','in',wh) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,1,40.25);
  perform post_doc(doc);
  insert into stock_docs(num,type,wh_to) values('QA-other_sw-1','in',other_sw) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,1,40.25);
  perform post_doc(doc);
  assert exists(select 1 from repair_part_requests where repair_id=req and status='ordered');
  insert into stock_docs(num,type,wh_from,wh_to) values('QA-transfer','transfer',wh,sw) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,1,40.25);
  perform post_doc(doc);
  assert exists(select 1 from repair_part_requests where repair_id=req and status='arrived');

  perform repair_cancel(req,'QA',0,'cash');
  req:=repair_create(base||'{"device":"QA","problem":"Проверка заказа"}');
  perform repair_set(req,payload);
  assert exists(select 1 from repair_part_requests where repair_id=req and status='ordered');
  perform repair_cancel(req,'QA',0,'cash');
  assert not exists(select 1 from repair_part_requests where repair_id=req and status='ordered');
  payload:=jsonb_build_object('supplier_id',sup,'wh_id',wh,'status','draft','note','v1');
  po:=save_purchase_order(null,payload,jsonb_build_array(item||'{"cost":10.25}'));
  begin
    perform save_purchase_order(po,payload||'{"note":"v2"}',jsonb_build_array(item||'{"qty":1.5}'));
    raise exception 'Noninteger quantity accepted';
  exception when check_violation then null;
  end;
  begin
    perform save_purchase_order(po,payload||'{"note":"v2"}',jsonb_build_array(item||jsonb_build_object('product_id',gen_random_uuid())));
    raise exception 'Invalid purchase item accepted';
  exception when foreign_key_violation then null;
  end;
  assert (select note='v1' from purchase_orders where id=po);
  assert (select count(*)=1 and sum(cost)=10.25 from purchase_order_lines where po_id=po);
  perform save_purchase_order(po,payload||'{"status":"sent"}',jsonb_build_array(item||'{"qty":2,"cost":10.25}'));
  begin
    perform save_purchase_order(po,payload,jsonb_build_array(item));
    raise exception 'Sent purchase reopened';
  exception when check_violation then null;
  end;

  payload:=jsonb_build_object('type','in','wh_to',wh,'supplier_id',sup,'invoice','v1');
  doc:=(save_stock_document(null,payload,jsonb_build_array(item||'{"cost":11.25}'),false)->>'id')::uuid;
  begin
    perform save_stock_document(doc,payload||'{"invoice":"v2"}',jsonb_build_array(item||jsonb_build_object('product_id',gen_random_uuid())),false);
    raise exception 'Invalid stock item accepted';
  exception when foreign_key_violation then null;
  end;
  assert (select invoice='v1' from stock_docs where id=doc);
  assert (select count(*)=1 and sum(qty)=1 from stock_doc_lines where doc_id=doc);
  perform save_stock_document(doc,payload,jsonb_build_array(item||'{"qty":2,"cost":11.25}'),true);
  assert (select qty=11 from stock where product_id=prod and warehouse_id=wh);
  begin
    perform save_stock_document(doc,payload,jsonb_build_array(item),true);
    raise exception 'Already posted document was reposted';
  exception when check_violation then null;
  end;
  perform cancel_doc(doc);
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
  begin
    perform crm_order_save(base||jsonb_build_object('warehouse_id',sw,'items',jsonb_build_array(item),'name','Клиент','phone','9900000072'));
    raise exception 'Reserved service stock';
  exception when check_violation then null; end;
  web:=crm_order_save(base||jsonb_build_object('warehouse_id',wh,'items',jsonb_build_array(item),'name','Клиент','phone','9900000072'));
  begin
    perform site_order_complete(web,'[{"method":"card","amount":100.24}]');
    raise exception 'Underpaid order completed';
  exception when check_violation then null;
  end;
  sale:=site_order_complete(web,'[{"method":"card","amount":100.25}]');
  assert (select total=100.25 from sales where id=sale);
  assert (select qty=8 from stock where product_id=prod and warehouse_id=wh);

  -- A posting error must roll back the price, line replacement and document status.
  payload:=jsonb_build_object('type','in','wh_to',wh,'supplier_id',sup,'invoice','saved');
  doc:=(save_stock_document(null,payload,jsonb_build_array(item),false)->>'id')::uuid;
  begin
    perform save_stock_document(doc,payload||'{"invoice":"invalid"}',jsonb_build_array(item||'{"qty":0,"sale_price":125.5}'),true);
    raise exception 'Zero quantity accepted';
  exception when check_violation then null;
  end;
  assert (select status='draft' and invoice='saved' from stock_docs where id=doc);
  assert (select price=100.25 from products where id=prod);

  insert into products(name,price,cost,track_serial) values ('Серийный',100,50,true) returning id into serial_id;
  begin
    perform save_stock_document(doc,payload||'{"invoice":"v2"}',
      jsonb_build_array(item||'{"qty":2,"sale_price":125.50}',jsonb_build_object('product_id',serial_id,'qty',1)),true);
    raise exception 'Missing serial accepted';
  exception when raise_exception then
    if sqlerrm not like '%IMEI%' then raise; end if;
  end;
  assert (select price=100.25 from products where id=prod);
  assert (select qty=8 from stock where product_id=prod and warehouse_id=wh);
  assert (select status='draft' and invoice='saved' from stock_docs where id=doc);
  assert (select count(*)=1 and sum(qty)=1 from stock_doc_lines where doc_id=doc);

  -- An acknowledged commit can lose its response. The next click must not post again.
  payload:=payload||jsonb_build_object('invoice','retry','request_id',gen_random_uuid());
  foreach bad in array array[-1,10.251] loop
    begin
      perform save_stock_document(null,payload||jsonb_build_object('payments',
        jsonb_build_array(jsonb_build_object('account_id',acct,'amount',bad))),jsonb_build_array(item||'{"cost":10.25}'),true);
      raise exception 'Invalid supplier payment accepted';
    exception when check_violation then null;
    end;
  end loop;
  payload:=payload||jsonb_build_object('payments',jsonb_build_array(jsonb_build_object('account_id',acct,'amount',10.25)));
  doc:=(save_stock_document(null,payload,jsonb_build_array(item||'{"cost":10.25}'),true)->>'id')::uuid;
  begin
    perform save_stock_document(null,payload,jsonb_build_array(item||'{"cost":10.25}'),true);
    raise exception 'Duplicate receipt accepted';
  exception when unique_violation then null;
  end;
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
  assert (select count(*)=1 and sum(f.amount)=10.25 from fin_ops f join debts d on d.id=f.debt_id where d.doc_id=doc);
  payload:=jsonb_build_object('supplier_id',sup,'wh_id',wh,'status','sent','request_id',gen_random_uuid());
  po:=save_purchase_order(null,payload,jsonb_build_array(item));
  begin
    perform save_purchase_order(null,payload,jsonb_build_array(item));
    raise exception 'Duplicate purchase order accepted';
  exception when unique_violation then null;
  end;

  -- Reassigning the same customer or merging into an old duplicate must not create a cycle.
  begin
    perform merge_customers(cid,alt);
    raise exception 'Merged customer accepted';
  exception when check_violation then null;
  end;
end $$;
-- The seller may resume only their own receiving draft at their assigned point.
reset role;
insert into auth.users(id) values ('ca720000-0000-4000-8000-000000000002');
insert into staff(id,full_name,role,point_id)
  select 'ca720000-0000-4000-8000-000000000002','Продавец','seller',id from points where name='CRM QA';
update settings set approvals=coalesce(approvals,'{}')||'{"sellerReceive":true}' where id=1;
set local role authenticated;
select set_config('request.jwt.claim.sub','ca720000-0000-4000-8000-000000000002',true);
do $$
declare
  wh uuid := (select id from warehouses where name='CRM QA');
  prod uuid := (select id from products where name='Кабель' and price=100.25 limit 1);
  payload jsonb := jsonb_build_object('type','in','wh_to',wh);
  lines jsonb := jsonb_build_array(jsonb_build_object('product_id',prod,'qty',1));
  did uuid;
begin
  begin
    perform save_stock_document((select id from stock_docs where invoice='saved' and wh_to=wh),payload,lines,false);
    raise exception 'Another employee draft updated';
  exception when insufficient_privilege then null;
  end;
  did:=(save_stock_document(null,payload,lines,false)->>'id')::uuid;
  perform save_stock_document(did,payload||'{"invoice":"updated"}',lines,true);
  assert (select status='posted' and invoice='updated' from stock_docs where id=did);
  begin
    perform save_stock_document(null,payload||'{"type":"writeoff"}',lines,true);
    raise exception 'Seller posted write-off';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- Private comments never enter the shared order timeline.
begin;
insert into auth.users(id) select ('ca780000-0000-4000-8000-00000000000'||i)::uuid from generate_series(1,4) i;
insert into points(id,name) values('ca780000-0000-4000-8000-000000000010','Service QA');
insert into staff(id,full_name,role,point_id)
 select ('ca780000-0000-4000-8000-00000000000'||i)::uuid,'QA '||i,
 (array['owner','master','manager','seller'])[i]::staff_role,'ca780000-0000-4000-8000-000000000010'
 from generate_series(1,4) i;
set local role authenticated;
select set_config('request.jwt.claim.sub','ca780000-0000-4000-8000-000000000001',true);
do $$
declare cid uuid; rid uuid; req uuid:=gen_random_uuid(); i int;
begin
  insert into customers(name,phone) values ('QA','9900000078') returning id into cid;
  rid:=repair_create(jsonb_build_object('point_id','ca780000-0000-4000-8000-000000000010','customer_id',cid,'device','Ноутбук','problem','Диагностика'));
  perform set_config('request.jwt.claim.sub','ca780000-0000-4000-8000-000000000002',true);
  perform repair_private_add(rid,req,'Личная запись');
  perform repair_private_add(rid,req,'Личная запись');
  assert (select count(*)=1 from repair_private_list(rid) where body='Личная запись');
  assert not exists(select from repair_history where repair_id=rid and note like '%Личная запись%');
  for i in 1..4 loop
    perform set_config('request.jwt.claim.sub','ca780000-0000-4000-8000-00000000000'||i,true);
    assert (select count(*) from repair_private_list(rid))=case when i in (1,2) then 1 else 0 end;
    begin
      perform 1 from repair_private_comments;
      raise exception 'Raw private table accessible';
    exception when insufficient_privilege then null; end;
  end loop;
  perform repair_cancel(rid,'QA',0,'cash');
  for i in 2..4 by 2 loop
    perform set_config('request.jwt.claim.sub','ca780000-0000-4000-8000-00000000000'||i,true);
    if i=2 then perform repair_private_add(rid,req,'Личная запись'); end if;
    begin
      perform repair_private_add(rid,gen_random_uuid(),'Закрытый заказ');
      raise exception 'Private write on closed order';
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
rollback;

-- Shared mentions are durable, recipient-specific and distinct from private notes.
begin;
insert into auth.users(id) select ('ca790000-0000-4000-8000-00000000000'||i)::uuid from generate_series(1,6) i;
insert into points(id,name) values('ca790000-0000-4000-8000-000000000010','QA A'),('ca790000-0000-4000-8000-000000000011','QA B');
insert into staff(id,full_name,role,point_id,is_active)
 select ('ca790000-0000-4000-8000-00000000000'||i)::uuid,'QA '||i,
 (array['owner','master','manager','seller','storekeeper','seller'])[i]::staff_role,
 ('ca790000-0000-4000-8000-00000000001'||case when i=4 then 1 else 0 end)::uuid,i<>6
 from generate_series(1,6) i;
set local role authenticated;
select set_config('request.jwt.claim.sub','ca790000-0000-4000-8000-000000000001',true);
do $$
declare
  cid uuid; rid uuid; req uuid:=gen_random_uuid(); mid uuid; i int;
  tech uuid:='ca790000-0000-4000-8000-000000000002';
  mgr uuid:='ca790000-0000-4000-8000-000000000003';
  msg text:='@QA 2 проверьте, @QA 3, @QA 2';
begin
  insert into customers(name,phone) values ('QA','9900000079') returning id into cid;
  rid:=repair_create(jsonb_build_object('point_id','ca790000-0000-4000-8000-000000000010','customer_id',cid,'device','QA','problem','QA'));
  perform repair_private_add(rid,gen_random_uuid(),'@QA 2 личное');
  perform repair_mention_add(rid,req,msg,array[tech,mgr,tech]);
  perform repair_mention_add(rid,req,msg,array[mgr,tech]);
  assert (select count(*) from repair_history where repair_id=rid and note=msg)=1;
  assert not exists(select from repair_mention_list());
  for i in 4..6 loop
    begin
      perform repair_mention_add(rid,gen_random_uuid(),'@QA '||i,array[('ca790000-0000-4000-8000-00000000000'||i)::uuid]);
      raise exception 'Notified ineligible member';
    exception when check_violation then null; end;
  end loop;
  assert not exists(select from repair_history where repair_id=rid and note like '@QA %' and note<>msg);
  perform set_config('request.jwt.claim.sub',tech::text,true);
  assert (select count(*) from repair_mention_list())=1;
  select id into strict mid from repair_mention_list() where repair_id=rid and unread=1 and excerpt=msg;
  begin
    perform 1 from repair_mentions;
    raise exception 'Raw inbox accessible';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',mgr::text,true);
  assert repair_mention_read(mid) is null;
  assert (select count(*) from repair_mention_list() where id<>mid and unread=1)=1;
  perform set_config('request.jwt.claim.sub',tech::text,true);
  assert repair_mention_read(mid)=rid;
  assert repair_mention_read(mid)=rid;
  assert (select unread from repair_mention_list())=0;
  perform set_config('request.jwt.claim.sub','ca790000-0000-4000-8000-000000000001',true);
  update staff set point_id='ca790000-0000-4000-8000-000000000011' where id=tech;
  perform set_config('request.jwt.claim.sub',tech::text,true);
  assert not exists(select from repair_mention_list());
  assert repair_mention_read(mid) is null;
end $$;
rollback;

-- Disposable data, including the authenticated operator. Never run against the live database.
begin;
insert into auth.users(id) values ('ca720000-0000-4000-8000-000000000001');
insert into staff(id,full_name,role) values ('ca720000-0000-4000-8000-000000000001','CRM QA','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','ca720000-0000-4000-8000-000000000001',true);
do $$
declare
  pt uuid; wh uuid; cid uuid; prod uuid; sup uuid; acct uuid; doc uuid;
  rp uuid; po uuid; web uuid; op uuid; dbt uuid; pz uuid; tid uuid; alt uuid;
  serial_id uuid; item jsonb; base jsonb; payload jsonb; bad numeric; sale uuid;
begin
  insert into points(name) values ('CRM QA') returning id into pt;
  insert into warehouses(name,point_id) values ('CRM QA',pt) returning id into wh;
  update points set cash_wh=wh where id=pt;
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
  assert (select total=100.25 from sales where id=sale);
  assert (select qty=9 from stock where product_id=prod and warehouse_id=wh);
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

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
  cid uuid; rp uuid; person uuid; trade uuid; traded uuid; code text; local_rp uuid; local_c uuid;
  pt uuid:=gen_random_uuid(); wh uuid; sh uuid; prod uuid; doc uuid; sale uuid;
  req uuid:=gen_random_uuid(); payload jsonb; refno text; second uuid:=gen_random_uuid();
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
  perform pos_shift_operation(gen_random_uuid(),pt,null,'open',0,'Тест');
  select id into strict sh from shifts where point_id=pt;
  insert into products(name,price,cost) values ('Тестовый кабель',500,70) returning id into prod;
  insert into stock_docs(num,type,wh_to) values('QA-001','in',wh) returning id into doc;
  insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,prod,5,70);
  perform post_doc(doc);
  payload:=jsonb_build_object('p_wh',wh,
    'p_items',jsonb_build_array(jsonb_build_object('product_id',prod,'price',123.45,'qty',1)),
    'p_payments','[{"method":"cash","amount":100},{"method":"card","amount":23.45}]'::jsonb);
  sale:=create_pos_sale_once(req,pt,sh,payload);
  assert sale=create_pos_sale_once(req,pt,sh,payload);
  assert pos_register_result(req)=sale::text;
  assert pos_resolve_sale(req,pt)=sale::text;
  declare late uuid:=gen_random_uuid();
  begin
    assert pos_register_result(late) is null;
    assert pos_resolve_sale(late,pt)='closed';
    assert pos_resolve_sale(late,pt)='closed';
    assert pos_register_result(late)='closed';
    begin
      perform create_pos_sale_once(late,pt,sh,payload);
      raise exception 'Late sale recorded after resolution';
    exception when unique_violation then null; end;
  end;
  select num into strict refno from sales where id=sale and total=123.45;
  assert (select count(*)=2 and sum(amount)=123.45 from sale_payments where sale_id=sale);
  assert (select count(*)=2 and sum(amount)=123.45 from cash_ops where ref=refno);
  assert (select count(*)=1 from stock_movements where product_id=prod and ref=refno);
  assert (select price=500 from products where id=prod);
  assert (select qty=4 from stock where warehouse_id=wh and product_id=prod);
  payload:=jsonb_build_object('p_wh',wh,'p_tradein_device','Телефон QA','p_tradein_imei','359999999999998',
    'p_tradein_amount',20,'p_items',jsonb_build_array(jsonb_build_object('product_id',prod,'price',120,'qty',1)),
    'p_payments','[{"method":"card","amount":100}]'::jsonb);
  req:=gen_random_uuid();
  trade:=create_pos_sale_once(req,pt,sh,payload);
  assert trade=create_pos_sale_once(req,pt,sh,payload);
  select num into strict code from sales where id=trade and total=100 and tradein_amount=20;
  select product_id into strict traded from units where imei='359999999999998' and warehouse_id=wh and status='in_stock';
  assert (select qty=1 from stock where warehouse_id=wh and product_id=traded);
  assert (select count(*)=1 from stock_movements where product_id=traded and ref=code and type='tradein');
  assert (select qty=3 from stock where warehouse_id=wh and product_id=prod);
  assert create_point_with_warehouse(second,'Другая QA',null,null,null,null,true);
  insert into customers(name) values('Клиент первой') returning id into cid;
  rp:=repair_create(jsonb_build_object('customer_id',cid,'point_id',pt,'device','QA','problem','QA','estimate',50));
  insert into repair_photos(repair_id,path,kind,created_by)
    values (rp,rp::text||'/intake-1.jpg','intake',auth.uid());
  insert into customers(name) values('Клиент второй') returning id into local_c;
  local_rp:=repair_create(jsonb_build_object('customer_id',local_c,'point_id',second,'device','QA','problem','QA','estimate',80));
  insert into staff(id,role,point_id,full_name) values('bad50000-0000-4000-8000-000000000002','seller',second,'QA');
  perform set_config('request.jwt.claim.sub','bad50000-0000-4000-8000-000000000002',true);
  assert not can_work_at(pt);
  assert pos_register_result(req) is null;
  begin
    perform create_pos_sale_once(gen_random_uuid(),pt,sh,payload);
    raise exception 'Cross-point sale allowed';
  exception when insufficient_privilege then null; end;
  assert not exists(select from sales where id=sale),'Foreign sale visible';
  assert not exists(select from sale_items where sale_id=sale);
  assert not exists(select from sale_payments where sale_id=sale);
  assert not exists(select from stock_movements where warehouse_id=wh);
  assert not exists(select from stock_doc_lines where doc_id=doc);
  assert not exists(select from cash_ops where point_id=pt);
  assert not exists(select from points where id=pt);
  perform set_config('request.jwt.claim.sub','bad50000-0000-4000-8000-000000000001',true);
  insert into staff(id,role,point_id,full_name)
    values('bad50000-0000-4000-8000-000000000003','master',second,'QA3'),
          ('bad50000-0000-4000-8000-000000000004','manager',second,'QA4');
  foreach person in array array['bad50000-0000-4000-8000-000000000002'::uuid,'bad50000-0000-4000-8000-000000000003'::uuid] loop
    perform set_config('request.jwt.claim.sub',person::text,true);
    assert exists(select from repairs where id=local_rp);
    assert exists(select from customers where id=local_c);
    assert not exists(select from customers where id=cid);
    assert not exists(select from repairs where id=rp);
    assert not exists(select from repair_history where repair_id=rp);
    assert not exists(select from sales where id=sale);
    assert repair_total(rp) is null;
    assert not exists(select from repair_photos where repair_id=rp);
    assert not exists(select from units where product_id=traded);
    assert device_lookup('359999999999998')->'unit' is null;
    assert not exists(select from integration_jobs j where j.payload->>'sale_id'=sale::text);
    begin
      perform repair_create(jsonb_build_object('point_id',second,'customer_id',cid,'device','QA','problem','QA'));
      raise exception 'Foreign customer linked';
    exception when insufficient_privilege then null; end;
    begin
      perform repair_update(rp,'{"diagnosis":"foreign"}');
      raise exception 'Foreign repair changed';
    exception when insufficient_privilege then null; end;
    perform repair_update(local_rp,'{"diagnosis":"local"}');
    assert (select diagnosis='local' from repairs where id=local_rp);
  end loop;
  perform set_config('request.jwt.claim.sub','bad50000-0000-4000-8000-000000000004',true);
  assert (select count(*)=2 from repairs where id in (rp,local_rp));
  assert (select count(*)=2 from customers where id in (cid,local_c));
  assert exists(select from sales where id=sale);
  assert (select diagnosis is distinct from 'foreign' from repairs where id=rp);
end $$;
rollback;

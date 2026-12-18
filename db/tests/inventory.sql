begin;
insert into auth.users(id) values ('bad61000-0000-4000-8000-000000000001'),('bad61000-0000-4000-8000-000000000002');
insert into staff(id,full_name,role) values ('bad61000-0000-4000-8000-000000000001','QA count','storekeeper'),('bad61000-0000-4000-8000-000000000002','QA approve','manager');
insert into warehouses(id,name) values ('bad61000-0000-4000-8000-000000000010','QA count');
insert into products(id,name,cost,price,track_serial) values
  ('bad61000-0000-4000-8000-000000000020','QA case',100.45,200,false),
  ('bad61000-0000-4000-8000-000000000021','QA device',100.25,300,true);
insert into stock_movements(product_id,warehouse_id,type,qty,ref)
  select id,'bad61000-0000-4000-8000-000000000010','in',2,'QA count' from products where id::text like 'bad61000-%';
insert into units(id,product_id,warehouse_id,imei,imei2,serial_no,status) values
  ('bad61000-0000-4000-8000-000000000031','bad61000-0000-4000-8000-000000000021','bad61000-0000-4000-8000-000000000010','123456789012347','490154203237518','QA-SN-61','reserved'),
  ('bad61000-0000-4000-8000-000000000032','bad61000-0000-4000-8000-000000000021','bad61000-0000-4000-8000-000000000010',null,null,'QA-SN-62','in_stock');
set local role authenticated;
set local request.jwt.claim.sub='bad61000-0000-4000-8000-000000000001';
do $$
declare h jsonb:='{"type":"inventory","wh_to":"bad61000-0000-4000-8000-000000000010","count_zones":["Стол","Шкаф"]}';
  a jsonb:='{"product_id":"bad61000-0000-4000-8000-000000000020","expected":2,"cost":100.45,"counted":3,"count_parts":[1,2]}';
  b jsonb:='{"product_id":"bad61000-0000-4000-8000-000000000021","expected":2,"cost":100.25,"counted":1,"found_codes":["490154203237518"],"count_parts":[[],["490154203237518"]],"unit_ids":["bad61000-0000-4000-8000-000000000031","bad61000-0000-4000-8000-000000000032"]}';
  doc uuid; bad jsonb;
begin
  doc:=(save_stock_document(null,h,jsonb_build_array(a,b),false)->>'id')::uuid;
  assert (select count_revision=1 and status='draft' from stock_docs where id=doc);
  assert (select count_parts='[1,2]' from stock_doc_lines where doc_id=doc and product_id=(a->>'product_id')::uuid);
  begin perform post_doc(doc); raise exception 'storekeeper approved a discrepancy'; exception when insufficient_privilege then null; end;
  begin perform save_stock_document(doc,h,jsonb_build_array(a),false); raise exception 'lost update'; exception when check_violation then null; end;
  perform set_config('request.jwt.claim.sub','bad61000-0000-4000-8000-000000000002',true);
  h:=h||'{"count_revision":1}';
  foreach bad in array array[
    a,
    b||'{"expected":1}',
    b||'{"cost":0}',
    b||'{"counted":2,"found_codes":["123456789012347","qa-sn-61"],"count_parts":[["123456789012347"],["qa-sn-61"]]}',
    b||'{"unit_ids":["bad61000-0000-4000-8000-000000000031","bad61000-0000-4000-8000-000000000033"]}',
    b||'{"counted":0,"found_codes":[],"count_parts":[[],[]]}',
    b||'{"count_parts":[[],[]]}'
  ] loop
    begin perform save_stock_document(doc,h,jsonb_build_array(a,bad),true);raise exception 'unsafe count %',bad;
    exception when check_violation then null;end;
    assert (select qty=2 from stock where product_id=(a->>'product_id')::uuid);
    assert (select count_revision=1 from stock_docs where id=doc);
  end loop;
  perform save_stock_document(doc,h,jsonb_build_array(a,b),true);
  assert (select qty=3 from stock where product_id=(a->>'product_id')::uuid);
  assert (select qty=1 from stock where product_id=(b->>'product_id')::uuid);
  assert (select status='written_off' from units where serial_no='QA-SN-62');
  assert (select status='reserved' from units where serial_no='QA-SN-61');
  assert (select posted_by=auth.uid() and created_by<>auth.uid() from stock_docs where id=doc);
  assert (select count(*)=2 from stock_movements where ref=(select num from stock_docs where id=doc));
  perform cancel_doc(doc);
  assert (select status='in_stock' from units where serial_no='QA-SN-62');
  assert (select qty=2 from stock where product_id=(a->>'product_id')::uuid);
  assert (select qty=2 from stock where product_id=(b->>'product_id')::uuid);
end $$;
rollback;

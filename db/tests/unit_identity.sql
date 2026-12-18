begin;
insert into auth.users(id) values ('bad65000-0000-4000-8000-000000000001');
insert into staff(id,full_name,role) values ('bad65000-0000-4000-8000-000000000001','QA receipt','manager');
insert into warehouses(id,name) values ('bad65000-0000-4000-8000-000000000010','QA receipt');
insert into products(id,name,price,track_serial) values ('bad65000-0000-4000-8000-000000000020','QA phone',100,true);
insert into units(product_id,imei,imei2,serial_no,status) values
  ('bad65000-0000-4000-8000-000000000020','490154203237518','356938035643809','QA-FIRST','returned_supplier'),
  ('bad65000-0000-4000-8000-000000000020',null,null,'QA-SECOND','sold'),
  ('bad65000-0000-4000-8000-000000000020',null,null,'QA-RESERVED','reserved'),
  ('bad65000-0000-4000-8000-000000000020',null,null,'QA-REPAIR','in_repair'),
  ('bad65000-0000-4000-8000-000000000020',null,null,'490154203237519','written_off');
set local role authenticated;
set local request.jwt.claim.sub='bad65000-0000-4000-8000-000000000001';
do $$
declare
  head jsonb:='{"type":"in","wh_to":"bad65000-0000-4000-8000-000000000010"}';
  item jsonb:='{"product_id":"bad65000-0000-4000-8000-000000000020","qty":1,"cost":50.25,"sale_price":120}';
  bad jsonb; original uuid; receipt uuid;
begin
  select id into strict original from units where serial_no='QA-FIRST';
  begin update units set serial_no='356938035643809' where serial_no='QA-SECOND';raise exception 'passport edit reused IMEI 2';
  exception when check_violation then assert sqlerrm like '%Повтор%'; end;
  update units set note='QA',serial_no='QA-FIRST' where id=original;
  update units set serial_no='QA-UPDATED' where serial_no='QA-SECOND';
  update units set serial_no='QA-SECOND' where serial_no='QA-UPDATED';
  for bad in select value from jsonb_array_elements('[
    {"imei":"490154203237518","serial_no":"qa-second"},
    {"imei":"490154203237518","serial_no":"QA-WRONG"},
    {"imei":"123456789012347","imei2":"356938035643809"},
    {"imei":"123456789012347","imei2":"123456789012347"},
    {"imei":"123456789012347","imei2":"490154203237519"},
    {"imei":"123456789012347","serial_no":"INVALID SN"},
    {"serial_no":"qa-first","expected_unit":null},
    {"serial_no":"QA-SECOND"},
    {"serial_no":"QA-RESERVED"},
    {"serial_no":"QA-REPAIR"},
    {"serial_no":"QA-SECOND","expected_status":"returned_supplier"},
    {"serial_no":"QA-SECOND","expected_sale":"123"},
    {"serial_no":"QA-MISSING","expected_unit":"bad65000-0000-4000-8000-000000000099"}
  ]') loop
    begin
      perform save_stock_document(null,head,jsonb_build_array(item||jsonb_build_object('new_units',jsonb_build_array(bad))),true);
      raise exception 'invalid receipt accepted: %',bad;
    exception when check_violation then null; end;
  end loop;
  assert not exists(select from stock_docs where wh_to=(head->>'wh_to')::uuid);
  assert (select price=100 from products where id=(item->>'product_id')::uuid);
  assert not exists(select from stock_movements where product_id=(item->>'product_id')::uuid);
  -- Older client / trade-in sends the second IMEI as the only scan.
  receipt:=(save_stock_document(null,head,jsonb_build_array(item||'{"new_units":[{"imei":"356938035643809"}]}'),true)->>'id')::uuid;
  reset role;
  assert (select imei='490154203237518' and imei2='356938035643809' and serial_no='QA-FIRST' and status='in_stock' and cost=50.25 from units where id=original);
  set local role authenticated;
  perform cancel_doc(receipt);
  assert (select status='returned_supplier' and warehouse_id is null from units where id=original);
  select id into strict original from units where serial_no='QA-SECOND';
  receipt:=(save_stock_document(null,head,jsonb_build_array(item||jsonb_build_object('new_units',jsonb_build_array(
    jsonb_build_object('serial_no','qa-second','expected_unit',original,'expected_status','sold','expected_sale',null)))),true)->>'id')::uuid;
  assert (select status='in_stock' from units where id=original);
  perform cancel_doc(receipt);
  assert (select status='sold' from units where id=original);
  receipt:=(save_stock_document(null,head,jsonb_build_array(item||'{"new_units":[{"imei":"490154203237519"}]}'),true)->>'id')::uuid;
  assert (select status='in_stock' and imei is null from units where serial_no='490154203237519');
  perform cancel_doc(receipt);
  perform save_stock_document(null,head,jsonb_build_array(item||'{"new_units":[{"imei":"123456789012347","imei2":"359999999999998","serial_no":"QA-NEW","expected_unit":null}]}'),true);
  assert (select count(*)=1 from units where serial_no='QA-NEW' and imei2='359999999999998');
  assert (select sum(qty)=1 from stock where product_id=(item->>'product_id')::uuid);
end $$;
rollback;

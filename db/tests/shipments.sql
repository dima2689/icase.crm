begin;
insert into points(id,name) values ('bad62000-0000-4000-8000-000000000001','QA west'),('bad62000-0000-4000-8000-000000000002','QA east');
insert into warehouses(id,point_id,name) select replace(id::text,'bad62000','bad62100')::uuid,id,name from points where name in ('QA west','QA east');
update points p set cash_wh=w.id from warehouses w where w.point_id=p.id and w.name in ('QA west','QA east');
insert into auth.users(id) select ('bad62200-0000-4000-8000-00000000000'||n)::uuid from generate_series(1,4) n;
insert into staff(id,full_name,role,point_id) values
 ('bad62200-0000-4000-8000-000000000001','QA east seller','seller','bad62000-0000-4000-8000-000000000002'),
 ('bad62200-0000-4000-8000-000000000002','QA pack','storekeeper',null),
 ('bad62200-0000-4000-8000-000000000003','QA receive','manager',null),
 ('bad62200-0000-4000-8000-000000000004','QA west seller','seller','bad62000-0000-4000-8000-000000000001');
insert into products(id,name,track_serial) values ('bad62300-0000-4000-8000-000000000001','QA phone',true),('bad62300-0000-4000-8000-000000000002','QA case',false);
insert into stock_movements(product_id,warehouse_id,type,qty) select id,'bad62100-0000-4000-8000-000000000001','in',2 from products where id::text like 'bad62300-%';
insert into units(product_id,warehouse_id,imei,imei2,serial_no) values
 ('bad62300-0000-4000-8000-000000000001','bad62100-0000-4000-8000-000000000001','123456789012347','490154203237518','QA-62-A'),
 ('bad62300-0000-4000-8000-000000000001','bad62100-0000-4000-8000-000000000001',null,null,'QA-62-B');
set local role authenticated;
set local request.jwt.claim.sub='bad62200-0000-4000-8000-000000000001';
do $$
declare doc uuid:=gen_random_uuid(); request jsonb:='{"src":"bad62100-0000-4000-8000-000000000001","dst":"bad62100-0000-4000-8000-000000000002",
"lines":[{"product":"bad62300-0000-4000-8000-000000000001","qty":2},{"product":"bad62300-0000-4000-8000-000000000002","qty":2}]}';
  pack jsonb:='{"lines":[{"product":"bad62300-0000-4000-8000-000000000001","qty":2,"codes":["490154203237518","QA-62-B"]},{"product":"bad62300-0000-4000-8000-000000000002","qty":2,"codes":[]}]}';
  take jsonb:='{"lines":[{"product":"bad62300-0000-4000-8000-000000000001","qty":1,"codes":["qa-62-a"]},{"product":"bad62300-0000-4000-8000-000000000002","qty":1,"codes":[]}]}';
  n text; q text; found jsonb;
begin
  begin perform shipment_action(doc,0,'request',request||jsonb_build_object('dst',request->'src')); raise exception 'foreign request';exception when insufficient_privilege then null;end;
  n:=shipment_action(doc,0,'request',request)->>'num';
  assert shipment_board(0,false,'requested',lower(n))->'docs'->0->>'id'=doc::text;
  assert shipment_board(0,false,'','%')->'docs'='[]'::jsonb;
  begin perform shipment_action(doc,0,'request',request);raise exception 'duplicate manifest';exception when unique_violation then null;end;
  assert shipment_board(0,false,'road')->'docs'='[]'::jsonb;
  begin perform shipment_action(doc,1,'pack',pack);raise exception 'seller packed';exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub','bad62200-0000-4000-8000-000000000004',true);
  assert not exists(select from jsonb_array_elements(shipment_board()->'docs') x where x->>'id'=doc::text);
  assert shipment_board(0,false,'',n)->'docs'='[]'::jsonb;
  perform set_config('request.jwt.claim.sub','bad62200-0000-4000-8000-000000000002',true);
  reset role;
  update staff set point_id='bad62000-0000-4000-8000-000000000002' where id=auth.uid();
  set local role authenticated;
  begin perform shipment_action(doc,1,'pack',pack);raise exception 'foreign packing';exception when insufficient_privilege then null;end;
  reset role;
  update staff set point_id='bad62000-0000-4000-8000-000000000001' where id=auth.uid();
  set local role authenticated;
  begin perform shipment_action(doc,1,'pack',jsonb_set(pack,'{lines,0,codes,1}','"QA-62-A"'));raise exception 'alias counted twice';exception when check_violation then null;end;
  perform shipment_action(doc,1,'pack',pack);
  q:=save_stock_document(null,jsonb_build_object('type','in','wh_to',request->'src'),
    '[{"product_id":"bad62300-0000-4000-8000-000000000001","qty":1,"new_units":[{"serial_no":"490154203237518"}]}]',false)->>'id';
  reset role;
  update units set status='reserved' where serial_no='QA-62-B';
  set local role authenticated;
  begin perform shipment_action(doc,2,'send','{}');raise exception 'reserved';exception when check_violation then null;end;
  assert not exists(select from stock_movements where ref=n);
  reset role;
  update units set status='in_stock' where serial_no='QA-62-B';
  update units set serial_no='QA-62-C' where serial_no='QA-62-B';
  set local role authenticated;
  begin perform shipment_action(doc,2,'send','{}');raise exception 'changed label';exception when check_violation then null;end;
  reset role;
  update units set serial_no='QA-62-B' where serial_no='QA-62-C';
  set local role authenticated;
  perform shipment_action(doc,2,'send','{}');
  begin perform post_doc(q::uuid);raise exception 'stale receipt of shipped device';
  exception when check_violation then assert sqlerrm like '%в пути%';end;
  assert (select status='draft' from stock_docs where id=q::uuid);
  assert shipment_board(0,false,'aged',n)->'docs'='[]'::jsonb;
  assert (select sum(qty)=4 from shipment_supply() where dispatched and dst=(request->>'dst')::uuid);
  assert (select sum(qty)=0 from stock where product_id::text like 'bad62300-%');
  assert (select count(*)=2 from units where status='in_transit' and warehouse_id is null and last_ref=n);
  begin perform shipment_action(doc,3,'receive',take);raise exception 'foreign receipt';exception when insufficient_privilege then null;end;
  reset role;
  update staff set point_id=null where id=auth.uid();
  update store_shipments set history=jsonb_set(history,'{2,at}',to_jsonb(statement_timestamp()-interval '48 hours')) where id=doc;
  begin update units set status='in_stock' where last_ref=n;raise exception 'direct re-receipt';exception when check_violation then null;end;
  set local role authenticated;
  begin perform shipment_action(doc,3,'cancel','{}');raise exception 'cancel sent';exception when check_violation then null;end;
  begin perform shipment_action(doc,3,'receive',take);raise exception 'missing reason';exception when check_violation then null;end;
  take:=take||'{"note":"Проверить второе место"}';
  perform shipment_action(doc,3,'receive',take);
  assert shipment_board(0,false,'aged','QA-62-B')#>>'{docs,0,roadHours}'='48';
  begin
    reset role;
    insert into store_shipments(id,src,dst,state,author,updated_at,history)
      select gen_random_uuid(),src,dst,'sent',author,clock_timestamp(),
        jsonb_set(history,'{2,at}',to_jsonb(statement_timestamp()-make_interval(hours=>i))) - 3
      from store_shipments cross join generate_series(1,101) i where id=doc and i<>48;
    set local role authenticated;
    found:=shipment_board(0,false,'aged')->'docs';
    assert jsonb_array_length(found)=51 and found#>>'{0,roadHours}'='101' and found#>>'{50,roadHours}'='51';
    assert shipment_board(50,false,'aged')#>>'{docs,3,id}'=doc::text;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;end;
  assert (select sum(qty)=2 from shipment_supply() where dispatched and dst=(request->>'dst')::uuid);
  begin perform shipment_action(doc,3,'receive',take);raise exception 'replayed';exception when check_violation then null;end;
  begin perform shipment_action(doc,4,'receive',take);raise exception 'duplicate device';exception when check_violation then null;end;
  assert (select sum(qty)=2 from stock where warehouse_id=(request->>'dst')::uuid);
  begin perform shipment_action(doc,4,'loss',take);raise exception 'storekeeper loss';exception when check_violation then null;end;
  perform set_config('request.jwt.claim.sub','bad62200-0000-4000-8000-000000000001',true);
  assert shipment_board(0,false,'aged',n)#>>'{docs,0,id}'=doc::text;
  assert shipment_board(0,false,'aged','QA-62-B')->'docs'='[]'::jsonb;
  perform set_config('request.jwt.claim.sub','bad62200-0000-4000-8000-000000000004',true);
  assert shipment_board(0,false,'aged',n)->'docs'='[]'::jsonb;
  perform set_config('request.jwt.claim.sub','bad62200-0000-4000-8000-000000000001',true);
  assert shipment_board()::text not like '%QA-62-%' and shipment_board()::text not like '%QA pack%';
  assert shipment_board(0,false,'road',' PhOnE ')->'docs'->0->>'id'=doc::text;
  foreach q in array array['QA-62-A','490154203237518','123456789012347'] loop
    assert shipment_board(0,false,'',q)->'docs'='[]'::jsonb;
  end loop;
  assert not exists(select from shipment_supply());
  perform set_config('request.jwt.claim.sub','bad62200-0000-4000-8000-000000000003',true);
  foreach q in array array['qa-62-a','490154203237518','123456789012347',split_part(n,'-',2)] loop
    assert shipment_board(0,false,'road',q)->'docs'->0->>'id'=doc::text;
    assert shipment_board(0,true,'',q)->'docs'='[]'::jsonb;
  end loop;
  begin
    perform shipment_action(doc,4,'loss',take);
    assert (select status='written_off' from units where serial_no='QA-62-B');
    assert (select sum(qty)=-2 from stock_movements where ref=n);
    raise sqlstate 'ZX001'; -- roll back only this alternative resolution
  exception when sqlstate 'ZX001' then null;end;
  perform shipment_action(doc,4,'receive',jsonb_set(take,'{lines,0,codes,0}','"QA-62-B"'));
  assert shipment_board(0,false,'aged',n)->'docs'='[]'::jsonb;
  assert shipment_board(0,true,'aged',n)->'docs'='[]'::jsonb;
  assert not exists(select from shipment_supply() where dst=(request->>'dst')::uuid);
  assert (select sum(qty)=4 from stock where warehouse_id=(request->>'dst')::uuid);
  assert (select sum(qty)=0 from stock_movements where ref=n);
  assert (select count(*)=2 from units where warehouse_id=(request->>'dst')::uuid and status='in_stock');
  assert exists(select from jsonb_array_elements(shipment_board(0,true)->'docs') x where x->>'id'=doc::text and x->>'state'='received' and jsonb_array_length(x->'history')=5);
  reset role;
  update units set serial_no='QA-62-NEW' where serial_no='QA-62-A';
  insert into store_shipments(id,src,dst,state,author,updated_at)
    select gen_random_uuid(),(request->>'src')::uuid,(request->>'dst')::uuid,'cancelled',auth.uid(),clock_timestamp() from generate_series(1,55);
  set local role authenticated;
  assert shipment_board(0,true,'','QA-62-NEW')->'docs'='[]'::jsonb;
  found:=shipment_board(0,true,'','QA-62-A')->'docs'->0;
  assert found->>'id'=doc::text and found#>>'{history,3,name}'='QA pack' and found#>>'{history,4,name}'='QA receive';
  assert found#>>'{history,3,items,0,ids,0}'=found#>>'{lines,1,labels,0,id}';
  assert found#>>'{history,4,items,0,ids,0}'=found#>>'{lines,1,labels,1,id}';
end $$;
rollback;

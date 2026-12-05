-- Disposable transaction: no persistent orders or file records created.
begin;
insert into public.warehouses(id,name) values
 ('b4b90127-2624-4dcf-80a6-9761351a21d3','Тестовый склад сайта'),
 ('5a1f19b8-bae4-41bf-977a-c3ead92e0d1b','Тестовый резерв сайта');
update public.settings set site_warehouses=array['b4b90127-2624-4dcf-80a6-9761351a21d3']::uuid[],
 site_reserve_wh='5a1f19b8-bae4-41bf-977a-c3ead92e0d1b', site_orders=true where id=1;
insert into public.products(id,name,sku,price,on_site)
values ('73a74a44-cd57-465a-9327-d51aae68e588','Фото товара стенда','CI-PHOTO-001',100,true);
insert into public.stock(product_id,warehouse_id,qty) values
 ('73a74a44-cd57-465a-9327-d51aae68e588','b4b90127-2624-4dcf-80a6-9761351a21d3',5);
select set_config('request.jwt.claim.sub',(select id::text from public.staff where role='owner' and is_active limit 1),true);
set local role authenticated;
insert into storage.objects(bucket_id,name)
values ('product-photos','73a74a44-cd57-465a-9327-d51aae68e588/74a5a9a7-9507-4a05-aa44-e0d2f594a1dd.jpg');
do $$
declare pid uuid := '73a74a44-cd57-465a-9327-d51aae68e588';
        img text := 'https://api.ci.icase.test/storage/v1/object/public/product-photos/73a74a44-cd57-465a-9327-d51aae68e588/74a5a9a7-9507-4a05-aa44-e0d2f594a1dd.jpg';
begin
  if public.site_set_product_photos(pid,'{}',array[img]) <> 'saved' then raise exception 'Photo save failed'; end if;
  if public.site_set_product_photos(pid,'{}',array[img]) <> 'saved' then raise exception 'Retry not idempotent'; end if;
  if public.site_set_product_photos(pid,'{}','{}') <> 'conflict' then raise exception 'Stale gallery was overwritten'; end if;
  if public.site_set_product_photos(pid,array[img],'{}') <> 'saved' then raise exception 'Removal from gallery failed'; end if;
  if not exists(select 1 from storage.objects where bucket_id='product-photos') then raise exception 'File disappeared'; end if;
end $$;
reset role;
do $$
declare oid uuid;
begin
  oid := public.site_order_upsert('{"id":9999123401,"number":"CI-COD-9999123401","status":"processing","payment_method":"cod","total":"100","line_items":[{"id":1,"sku":"CI-PHOTO-001","quantity":1,"name":"Фото товара стенда","total":"100"}],"icase_payment_confirmed":false}');
  if oid is null or (select paid from public.site_orders where id=oid) then raise exception 'Unpaid COD persisted as paid'; end if;
  if public.site_order_upsert('{"id":9999123401,"number":"CI-COD-9999123401","status":"processing","payment_method":"cod","total":"100","line_items":[{"id":1,"sku":"CI-PHOTO-001","quantity":1,"name":"Фото товара стенда","total":"100"}],"icase_payment_confirmed":true}')<>oid then
    raise exception 'Webhook retry created a second order';
  end if;
  if not (select paid from public.site_orders where id=oid) then raise exception 'Confirmed payment was not applied'; end if;
  if (select qty from public.stock where product_id='73a74a44-cd57-465a-9327-d51aae68e588' and warehouse_id='b4b90127-2624-4dcf-80a6-9761351a21d3') is distinct from 4 then
    raise exception 'Expected exactly one reservation after repeated webhook';
  end if;
  perform public.site_order_upsert('{"id":9999123401,"number":"CI-COD-9999123401","status":"cancelled"}');
  if (select qty from public.stock where product_id='73a74a44-cd57-465a-9327-d51aae68e588' and warehouse_id='b4b90127-2624-4dcf-80a6-9761351a21d3') is distinct from 5 then
    raise exception 'Cancellation did not restore stock';
  end if;
end $$;
-- Woo may deliver creation and updates in reverse order.
do $$
declare oid uuid;
        order_json jsonb := '{"id":9999123402,"number":"CI-WOO-LATE","status":"processing","line_items":[{"id":1,"sku":"CI-PHOTO-001","quantity":1,"total":"100"}],"icase_woo_event":true}';
begin
  if public.site_order_upsert(order_json || '{"status":"cancelled","icase_source_modified_at":"2026-12-03T11:01:00Z"}') is not null then
    raise exception 'Cancellation-only event created an order';
  end if;
  if public.site_order_upsert(order_json || '{"icase_source_modified_at":"2026-12-03T11:00:00Z"}') is not null
     or public.site_order_upsert(order_json || '{"icase_source_modified_at":"2026-12-03T11:01:00Z"}') is not null
     or public.site_order_upsert(order_json) is not null
     or exists(select 1 from public.site_orders where woo_id=9999123402)
     or exists(select 1 from public.stock_movements where ref='С-CI-WOO-LATE') then
    raise exception 'Late, equal or undated active event created order or stock movements after cancellation';
  end if;
  if has_table_privilege('anon','public.site_woo_order_observations','SELECT')
     or has_table_privilege('authenticated','public.site_woo_order_observations','SELECT')
     or has_table_privilege('service_role','public.site_woo_order_observations','INSERT') then
    raise exception 'Woo source observations must be private to the definer function';
  end if;

  order_json := order_json || '{"id":9999123403,"number":"CI-WOO-EXISTING"}';
  oid := public.site_order_upsert(order_json || '{"icase_source_modified_at":"2026-12-03T11:02:00Z"}');
  if oid is null then raise exception 'Expected a new order'; end if;
  perform public.site_order_upsert(order_json || '{"status":"cancelled","icase_source_modified_at":"2026-12-03T11:01:00Z"}');
  if (select woo_status from public.site_orders where id=oid) is distinct from 'processing' then raise exception 'Stale cancellation applied'; end if;
  perform public.site_order_upsert(order_json || '{"status":"cancelled","icase_source_modified_at":"2026-12-03T11:02:00Z"}');
  perform public.site_order_upsert(order_json || '{"status":"cancelled","icase_source_modified_at":"2026-12-03T11:02:00Z"}');
  perform public.site_order_upsert(order_json || '{"icase_source_modified_at":"2026-12-03T11:02:00Z","icase_payment_confirmed":true}');
  if not exists(select 1 from public.site_orders where id=oid and woo_status='cancelled' and status='cancelled' and not paid)
     or (select count(*) from public.stock_movements where ref='С-CI-WOO-EXISTING') <> 4
     or (select qty from public.stock where product_id='73a74a44-cd57-465a-9327-d51aae68e588' and warehouse_id='b4b90127-2624-4dcf-80a6-9761351a21d3') is distinct from 5 then
    raise exception 'Cancellation status or exact reservation/release movements changed after retry or stale event';
  end if;
  if exists(select from public.integration_jobs where target='woocommerce' and action='order_status'
       and payload->>'woo_id' in ('9999123402','9999123403')) then
    raise exception 'Woo-origin cancellation must not notify Woo again';
  end if;
  order_json := order_json || '{"id":9999123404,"number":"CI-WOO-LOCAL-CANCEL","icase_source_modified_at":"2026-12-03T11:03:00Z"}';
  oid := public.site_order_upsert(order_json);
  perform public.site_order_cancel(oid);
  if (select count(*) from public.integration_jobs where target='woocommerce' and action='order_status'
       and payload->>'woo_id'='9999123404' and payload->>'status'='cancelled') <> 1 then
    raise exception 'CRM-origin cancellation must still notify the site once';
  end if;
end $$;
-- Bad site configuration must not create orders or stock movements. An
-- already reserved order can still be cancelled even if a source is archived.
do $$
declare src uuid := 'b4b90127-2624-4dcf-80a6-9761351a21d3';
        res uuid := '5a1f19b8-bae4-41bf-977a-c3ead92e0d1b';
        merch uuid := '73a74a44-cd57-465a-9327-d51aae68e588';
        order_json jsonb := '{"id":9999123405,"number":"CI-WOO-WAREHOUSE","status":"processing","line_items":[{"id":1,"sku":"CI-PHOTO-001","quantity":1,"total":"100"}],"icase_woo_event":true}';
begin
  update public.settings set site_warehouses=array[src,res] where id=1;
  begin
    perform public.site_order_upsert(order_json);
    raise exception 'Reserve was accepted as site source';
  exception when check_violation then null;
  end;
  if exists(select from public.site_orders where woo_id=9999123405)
     or exists(select from public.site_woo_order_observations where woo_id=9999123405)
     or exists(select from public.stock_movements where ref='С-CI-WOO-WAREHOUSE') then
    raise exception 'Invalid setup left an order observation, order or movement';
  end if;
  update public.settings set site_warehouses=array[src] where id=1;
  perform public.site_order_upsert(order_json);
  begin
    update public.settings set site_reserve_wh=src where id=1;
    raise exception 'Open order allowed a reserve warehouse change';
  exception when check_violation then null;
  end;
  update public.warehouses set is_active=false where id=src;
  perform public.site_order_upsert(order_json || '{"status":"cancelled"}');
  if (select qty from public.stock where product_id=merch and warehouse_id=src) is distinct from 5
     or (select count(*) from public.stock_movements where ref='С-CI-WOO-WAREHOUSE') <> 4 then
    raise exception 'Cancellation could not restore original stock';
  end if;
  begin
    perform public.site_order_upsert(order_json || '{"id":9999123406}');
    raise exception 'An archived source warehouse was accepted';
  exception when check_violation then null;
  end;
  update public.settings set site_reserve_wh=src where id=1;
end $$;
-- Same external digits from Woo and the independent site are two orders.
do $$
declare wc_id uuid; web_id uuid;
        src uuid := 'b4b90127-2624-4dcf-80a6-9761351a21d3';
        merch uuid := '73a74a44-cd57-465a-9327-d51aae68e588';
        basket jsonb := '{"id":9999123407,"number":"9999123407","status":"processing","total":"100",
          "billing":{"phone":"79000001234"},"line_items":[{"id":1,"sku":"CI-PHOTO-001","quantity":1,"total":"100"}]}';
        wc jsonb := basket || '{"icase_woo_event":true,"icase_source_modified_at":"2026-12-03T11:00:00Z"}';
        web jsonb := (basket - 'id') || '{"icase_web_external_id":"9999123407","icase_payment_confirmed":true}';
begin
  perform set_config('request.jwt.claim.sub',(select id::text from public.staff where role='owner' and is_active limit 1),true);
  wc_id := public.site_order_upsert(wc);
  web_id := public.site_order_upsert(web);
  if wc_id is null or web_id is null or wc_id = web_id
      or public.site_order_upsert(wc) is distinct from wc_id
      or public.site_order_upsert(web || '{"number":"changed-label"}') is distinct from web_id then
    raise exception 'Order identity is not scoped and idempotent';
  end if;
  if not exists(select from public.site_orders where id=wc_id and woo_id=9999123407 and web_external_id is null and not paid)
      or not exists(select from public.site_orders where id=web_id and woo_id is null and web_external_id='9999123407' and paid)
      or public.site_order_public('С-9999123407','1234')->'paid' is distinct from 'false'::jsonb
      or public.site_order_public('С-В-9999123407','1234')->'paid' is distinct from 'true'::jsonb
      or (select qty from public.stock where product_id=merch and warehouse_id=src) is distinct from 3 then
    raise exception 'Order source, payment, public status or paired reserves are incorrect';
  end if;
  perform public.site_order_cancel(web_id);
  if (select status from public.site_orders where id=wc_id) is distinct from 'new'
      or (select status from public.site_orders where id=web_id) is distinct from 'cancelled'
      or (select qty from public.stock where product_id=merch and warehouse_id=src) is distinct from 4
      or exists(select from public.integration_jobs where action='order_status'
         and payload->>'woo_id'='9999123407') then
    raise exception 'Cancelling the independent order changed or notified Woo';
  end if;
  perform public.site_order_upsert(wc || '{"status":"cancelled","icase_source_modified_at":"2026-12-03T11:01:00Z"}');
  if (select qty from public.stock where product_id=merch and warehouse_id=src) is distinct from 5 then
    raise exception 'Cancellation failed to release the second reserve';
  end if;
end $$;
rollback;

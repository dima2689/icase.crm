-- Disposable transaction: no persistent orders or file records created.
begin;
insert into public.warehouses(id,name) values
 ('b4b90127-2624-4dcf-80a6-9761351a21d3','Тестовый склад сайта'),
 ('5a1f19b8-bae4-41bf-977a-c3ead92e0d1b','Тестовый резерв сайта');
update public.settings set site_warehouses=array['b4b90127-2624-4dcf-80a6-9761351a21d3']::uuid[],
 site_reserve_wh='5a1f19b8-bae4-41bf-977a-c3ead92e0d1b' where id=1;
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
rollback;

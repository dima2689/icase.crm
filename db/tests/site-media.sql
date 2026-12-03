-- Disposable transaction: no persistent orders or file records created.
begin;
insert into public.products(id,name,price,on_site)
values ('73a74a44-cd57-465a-9327-d51aae68e588','Фото товара стенда',100,true);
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
  oid := public.site_order_upsert('{"id":9999123401,"number":"CI-COD-9999123401","status":"processing","payment_method":"cod","total":"100","line_items":[],"icase_payment_confirmed":false}');
  if oid is null or (select paid from public.site_orders where id=oid) then raise exception 'Unpaid COD persisted as paid'; end if;
  if public.site_order_upsert('{"id":9999123401,"number":"CI-COD-9999123401","status":"processing","payment_method":"cod","total":"100","line_items":[],"icase_payment_confirmed":true}')<>oid then
    raise exception 'Webhook retry created a second order';
  end if;
  if not (select paid from public.site_orders where id=oid) then raise exception 'Confirmed payment was not applied'; end if;
end $$;
rollback;

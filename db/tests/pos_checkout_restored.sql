-- Read the original sale ID before and after restoring the disposable CI archive.
-- Replaying the same request must not write a second receipt after a restore.
begin;
set local role authenticated;
set local request.jwt.claim.sub = 'e0180000-0000-4000-8000-000000000001';

do $assert$
declare
  point constant uuid := 'e0180000-0000-4000-8000-000000000010';
  warehouse constant uuid := 'e0180000-0000-4000-8000-000000000020';
  product constant uuid := 'e0180000-0000-4000-8000-000000000030';
  posted constant uuid := 'e0180000-0000-4000-8000-000000000041';
  cancelled constant uuid := 'e0180000-0000-4000-8000-000000000042';
  args constant jsonb := jsonb_build_object(
    'p_wh', warehouse,
    'p_items', jsonb_build_array(jsonb_build_object('product_id',product,'qty',1,'price',100,'discount',0)),
    'p_payments', jsonb_build_array(jsonb_build_object('method','card','amount',100))
  );
  result jsonb;
  original uuid;
  receipt text;
begin
  result := public.pos_checkout_result(point,posted);
  original := (result->>'sale_id')::uuid;
  if result->>'state' is distinct from 'committed' or original is null
    or public.pos_checkout_result(point,cancelled) is distinct from '{"state":"cancelled"}'::jsonb then
    raise exception 'Кассовая попытка или её отмена не сохранилась';
  end if;
  if public.create_pos_sale_once(point,posted,args) is distinct from original then
    raise exception 'Повтор не вернул исходный чек';
  end if;
  begin
    perform public.create_pos_sale_once(point,cancelled,args || '{"p_wh":"e0180000-0000-4000-8000-000000000021"}');
    raise exception 'Поздний запрос провёл отменённый чек';
  exception when invalid_parameter_value then null;
  end;
  select s.num into strict receipt from public.sales s where s.id=original and s.point_id=point;
  if (select count(*) from public.sales s where s.point_id=point) <> 1
    or (select count(*) from public.sale_payments where sale_id=original) <> 1
    or (select count(*) from public.stock_movements m where m.ref=receipt and m.type='sale') <> 1
    or (select count(*) from public.integration_jobs j where j.target='kassa' and j.action='sale_receipt'
      and j.payload->>'sale_id'=original::text) <> 1
    or (select qty from public.stock where product_id=product and warehouse_id=warehouse) is distinct from 5 then
    raise exception 'Восстановленный чек изменил историю продажи, оплаты или остатков';
  end if;
end;
$assert$;

select public.pos_checkout_result(
  'e0180000-0000-4000-8000-000000000010','e0180000-0000-4000-8000-000000000041'
)->>'sale_id';
rollback;

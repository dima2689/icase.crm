-- Sold devices leave the warehouse and are intentionally invisible to the
-- local_warehouse policy. Expose only identifiers for the current local sale.
create or replace function public.local_sold_devices()
returns table(id uuid, product_id uuid, sale_item_id bigint, imei text, imei2 text, serial_no text)
language sql stable security definer set search_path = public, pg_temp as $$
  select u.id,u.product_id,i.id,u.imei,u.imei2,u.serial_no
  from public.units u
  join public.sale_items i on i.id=u.sale_item_id and i.unit_id=u.id and i.product_id=u.product_id
  join public.sales s on s.id=i.sale_id
  where (select public.has_role('seller','master')) and s.point_id=(select public.my_point())
    and u.status='sold' and u.warehouse_id is null and s.status in ('done','partial')
    and not exists (select from public.return_items r where r.sale_item_id=i.id)
  order by u.id
$$;
revoke all on function public.local_sold_devices() from public,anon,service_role;
grant execute on function public.local_sold_devices() to authenticated;

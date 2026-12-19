-- A point owns one physical warehouse. Keep the existing ledger keys and FKs.
alter table public.points add column if not exists single_shop boolean not null default false;
create unique index if not exists one_shop on public.points(single_shop) where single_shop;

-- Explicit opt-in during a maintenance transaction. No browser role can set the flag.
create or replace function public.guard_single_shop() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if tg_op <> 'DELETE' and new.single_shop and current_user <> 'postgres' then
    if tg_op='INSERT' or not old.single_shop then raise insufficient_privilege; end if;
  end if;
  if tg_op <> 'INSERT' and old.single_shop then
    if tg_op='DELETE' or not new.single_shop or not new.is_active or
       (new.id,new.cash_wh,new.service_wh) is distinct from (old.id,old.cash_wh,old.service_wh)
    then raise exception 'Нельзя отключить действующий склад или заменить его зоны'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger one_shop_flag before insert or update or delete on public.points
for each row execute function public.guard_single_shop();

create or replace function public.check_shop_zones() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare pt points; st settings;
begin
  select * into pt from points where single_shop;
  if not found then return null; end if;
  select * into st from settings where id=1;
  if not pt.is_active or exists(select from points where is_active and id<>pt.id)
     or not retail_warehouse(pt.cash_wh)
     or (select count(*) from warehouses where is_active and point_id=pt.id and id in (pt.cash_wh,pt.service_wh))<>2
     or not exists(select from warehouses where is_active and id=st.site_reserve_wh and id not in(pt.cash_wh,pt.service_wh))
     or exists(select from warehouses where is_active and id not in(pt.cash_wh,pt.service_wh,st.site_reserve_wh))
     or not st.site_warehouses <@ array[pt.cash_wh]
  then raise exception 'Нужны одна точка и три зоны склада. Проверьте товары, запчасти, резерв сайта и лишние активные склады.'; end if;
  if tg_table_name='settings' and tg_op='UPDATE' then
    if old.site_reserve_wh is distinct from new.site_reserve_wh then raise exception 'Нельзя заменить зону резерва сайта'; end if;
  end if;
  return null;
end $$;
create trigger shop_point after insert or update or delete on public.points for each row execute function public.check_shop_zones();
create trigger shop_zone after insert or update or delete on public.warehouses for each row execute function public.check_shop_zones();
create trigger shop_settings after insert or update or delete on public.settings for each row execute function public.check_shop_zones();
revoke all on function public.check_shop_zones(),public.guard_single_shop() from public,anon,authenticated,service_role;

-- Scope-free aggregation is private. Staff receive only their local reduction.
create or replace function public.shop_holds() returns table(product_id uuid,n bigint)
language sql stable security definer set search_path=public,pg_temp as $$
  select o.product_id,count(*) from preorders o join products p on p.id=o.product_id
  where o.status='arrived' and not p.track_serial group by o.product_id
$$;
revoke all on function public.shop_holds() from public,anon,authenticated,service_role;

create or replace function public.retail_holds() returns table(product_id uuid, qty bigint)
language sql stable security definer set search_path=public,pg_temp as $$
  with held as (
    select * from shop_holds() where (select is_staff())
  ), balances as (
    select h.product_id, h.n, sum(s.qty) total,
      sum(s.qty) filter(where not (select has_role('seller','master')) or w.point_id=(select my_point())) local_qty
    from held h join stock s on s.product_id=h.product_id join warehouses w on w.id=s.warehouse_id
    where retail_warehouse(w.id) group by h.product_id,h.n
  )
  select b.product_id, b.local_qty-greatest(0,b.total-b.n) from balances b
  where b.local_qty>greatest(0,b.total-b.n) order by b.product_id
$$;

create or replace function public.shop_merchandise(pid uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select from stock where product_id=pid and retail_warehouse(warehouse_id))
    or not (exists(select from stock where product_id=pid and warehouse_id in(select service_wh from points))
      or exists(select from service_part_assignments where product_id=pid))
$$;
create or replace function public.shop_available(pid uuid, serial_item boolean, zones uuid[]) returns bigint
language sql stable security definer set search_path=public,pg_temp as $$
  select case when serial_item then coalesce(sum(least(s.qty,(select count(*) from units u
    where u.product_id=pid and u.status='in_stock' and u.warehouse_id=s.warehouse_id)))
    filter(where s.warehouse_id=any(zones)),0)
  else least(coalesce(sum(s.qty) filter(where s.warehouse_id=any(zones)),0),
    greatest(0,sum(s.qty)-coalesce((select h.n from shop_holds() h where h.product_id=pid),0))) end
  from stock s where s.product_id=pid and retail_warehouse(s.warehouse_id)
$$;
revoke all on function public.shop_merchandise(uuid),public.shop_available(uuid,boolean,uuid[]) from public,anon,authenticated,service_role;

create or replace function public.site_feed(p_ids uuid[] default null) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare st settings; p products; u units; out jsonb := '[]'; cat text[]; c categories; pc categories; q int; w int;
begin
  select * into st from settings where id = 1;
  st.site_warehouses := array(select id from warehouses where id=any(st.site_warehouses) and retail_warehouse(id));
  for p in select * from products where (p_ids is null and (on_site or woo_id is not null or id in (select product_id from units where woo_id is not null))) or id = any(p_ids) loop
    -- Do not list parts as merchandise. Send an explicit hide for existing web listings.
    if not shop_merchandise(p.id) then
      if p.woo_id is null and not exists(select from units where product_id=p.id and woo_id is not null) then continue; end if;
      p.on_site := false;
    end if;
    select * into c from categories where id = p.category_id;
    select * into pc from categories where id = c.parent_id;
    cat := array_remove(array[pc.name, c.name], null);
    -- если категории нет — добавляем "Без категории" чтобы сайт всегда получал непустой массив
    if array_length(cat, 1) is null then
      cat := array['Без категории'];
    end if;
    w := case when coalesce(c.is_device,false) or coalesce(pc.is_device,false) then coalesce(nullif(p.warranty_months,0), st.device_warranty_months) else p.warranty_months end;
    if p.track_serial and site_is_used(p) then
      -- б/у: каждый экземпляр отдельной карточкой
      for u in select * from units where product_id = p.id and (woo_id is not null or (status = 'in_stock' and on_site and warehouse_id = any(st.site_warehouses))) loop
        out := out || jsonb_build_object('kind','unit','crm_id',u.id,'product_id',p.id,'woo_id',u.woo_id,
          'sku','U-'||coalesce(u.imei,u.serial_no,left(u.id::text,8)),
          'name',concat_ws(' · ',p.name,coalesce(u.condition,p.condition),case when u.battery_health is not null then 'АКБ '||u.battery_health||'%' end),
          'price',coalesce(u.price,p.price),
          'qty',case when p.on_site and not p.is_archived and u.status='in_stock' and u.on_site and u.warehouse_id = any(st.site_warehouses) then 1 else 0 end,
          'visible',p.on_site and not p.is_archived and u.status='in_stock' and u.on_site and u.warehouse_id = any(st.site_warehouses),
          'categories',to_jsonb(cat),'brand',p.brand,'model',p.model,'memory',p.memory,'color',p.color,
          'condition',coalesce(u.condition,p.condition),'battery',u.battery_health,'kit',coalesce(u.kit,p.kit),
          'used',coalesce(u.attrs,'{}'::jsonb),'attrs',coalesce(p.attrs,'{}'::jsonb),'warranty',w,'description',p.description,'photos',to_jsonb(p.photos));
      end loop;
    else
      q:=shop_available(p.id,p.track_serial,st.site_warehouses);
      out := out || jsonb_build_object('kind','product','crm_id',p.id,'product_id',p.id,'woo_id',p.woo_id,
        'sku',coalesce(p.sku,p.barcode,'CRM-'||left(p.id::text,8)),'name',p.name,'price',p.price,
        'qty',case when p.on_site and not p.is_archived then q else 0 end,'visible',p.on_site and not p.is_archived,
        'categories',to_jsonb(cat),'brand',p.brand,'model',p.model,'memory',p.memory,'color',p.color,'condition',p.condition,
        'attrs',coalesce(p.attrs,'{}'::jsonb),'warranty',w,'description',p.description,'photos',to_jsonb(p.photos));
    end if;
  end loop;
  return out;
end $$;

-- Received portions count immediately. Installed parts have already left stock.
create or replace function public.shop_parts() returns table(product_id uuid,qty bigint)
language sql stable security definer set search_path=public,pg_temp as $$
  with requests as (
    select q.product_id,q.repair_id,sum(q.received_qty) received
    from repair_part_requests q join repairs r on r.id=q.repair_id
    join points pt on pt.id=r.point_id and pt.single_shop
    where r.status not in ('done','cancel') and q.status in ('ordered','arrived')
      and q.product_id is not null and q.received_qty>0
    group by q.product_id,q.repair_id
  ), held as (
    select q.product_id,greatest(0,q.received-coalesce((
      select sum(i.qty) from repair_parts i where i.repair_id=q.repair_id
      and i.product_id=q.product_id and not i.returned),0)) n from requests q
  )
  select product_id,sum(n)::bigint from held where n>0 group by product_id
$$;
revoke all on function public.shop_parts() from public,anon,authenticated,service_role;

create or replace function public.service_holds() returns table(product_id uuid,qty bigint)
language sql stable security definer set search_path=public,pg_temp as $$
  select * from shop_parts() where exists(select from points where single_shop and is_staff() and can_work_at(id))
  order by product_id
$$;
revoke all on function public.service_holds() from public,anon,service_role;
grant execute on function public.service_holds() to authenticated;

create or replace function public.check_shop_parts() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare wh uuid; pid uuid;
begin
  select service_wh into wh from points where single_shop;
  if wh is null then return null; end if;
  if tg_table_name='stock' then
    if new.warehouse_id<>wh then return null; end if;
    pid:=new.product_id;
  elsif tg_table_name='repair_part_requests' then
    pid:=new.product_id;
  end if;
  -- Serialize manual confirmations against competing jobs and outbound documents.
  perform 1 from stock where warehouse_id=wh and (pid is null or product_id=pid)
    order by product_id for no key update;
  if exists(select from shop_parts() h left join stock s on s.warehouse_id=wh and s.product_id=h.product_id
    where (pid is null or h.product_id=pid) and h.qty>coalesce(s.qty,0)) then
    raise exception 'Запчасть в резерве для ремонта. Проверьте заявки и остаток.' using errcode='23514';
  end if;
  return null;
end $$;
revoke all on function public.check_shop_parts() from public,anon,authenticated,service_role;
create constraint trigger shop_part_out after update on public.stock deferrable initially deferred
  for each row when (new.qty<old.qty) execute function public.check_shop_parts();
create constraint trigger shop_request after insert or update on public.repair_part_requests deferrable initially deferred
  for each row when (new.received_qty>0) execute function public.check_shop_parts();
create constraint trigger shop_reopen after update on public.repairs deferrable initially deferred
  for each row when (old.status in ('done','cancel') and new.status not in ('done','cancel'))
  execute function public.check_shop_parts();
create constraint trigger shop_start after update on public.points deferrable initially deferred
  for each row when (new.single_shop and not old.single_shop) execute function public.check_shop_parts();

-- Old clients must not detach draft lines or erase movements of retired zones.
create or replace function public.delete_warehouse_force(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if has_role('owner') is not true then raise insufficient_privilege; end if;
  perform delete_warehouse(p_id);
end $$;

-- In one shop no stock decrease (including a writeoff) may consume a preorder.
create or replace function public.check_shop_retail() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if exists(select from points where single_shop and cash_wh=new.warehouse_id)
     and exists(select from shop_holds() h where h.product_id=new.product_id
        and h.n>coalesce((select s.qty from stock s where s.product_id=new.product_id and s.warehouse_id=new.warehouse_id),0))
  then raise exception 'Товар в резерве по предзаказу' using errcode='23514'; end if;
  return null;
end $$;
revoke all on function public.check_shop_retail() from public,anon,authenticated,service_role;
create constraint trigger shop_retail_out after update on public.stock deferrable initially deferred
  for each row when (new.qty<old.qty) execute function public.check_shop_retail();
create or replace function public.site_provider_lookups() returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort, name),'[]') from warehouses
               where retail_warehouse(id)),
    'organizations', jsonb_build_array(jsonb_build_object('id', '00000000-0000-4000-8000-00000000c0de', 'name', coalesce((select shop_name from settings where id = 1), 'iCase'))),
    'priceTypes', jsonb_build_array(jsonb_build_object('id', '00000000-0000-4000-8000-0000000c0de1', 'name', 'Розничная цена CRM')),
    -- склады, остатки которых CRM показывает на сайтах (настройка «Сайт → Склады»)
    'siteStores', (select coalesce(jsonb_agg(w.id order by w.sort, w.name),'[]') from warehouses w, settings s
                   where s.id = 1 and w.id = any(s.site_warehouses) and retail_warehouse(w.id))) $$;

-- товары страницами (без архива), по имени; woo_id — номер товара на icase52.ru (по нему сайт сопоставляет свои карточки)
create or replace function public.site_provider_catalog(p_offset int, p_limit int) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'size', (select count(*) from products where not is_archived and on_site and shop_merchandise(id)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'code', nullif(p.sku,''), 'barcode', p.barcode,
                'price', p.price, 'wooId', p.woo_id) order by p.name, p.id),'[]')
              from (select * from products where not is_archived and on_site and shop_merchandise(id) order by name, id
                    offset greatest(coalesce(p_offset,0),0) limit least(greatest(coalesce(p_limit,100),1),1000)) p)) $$;

create or replace function public.site_provider_stock(p_ids uuid[]) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$ with reserved as (
select (it->>'product_id')::uuid as product_id, (f->>'wh')::uuid as warehouse_id, sum(coalesce((f->>'qty')::int, 0))::int as reserve_qty from public.site_orders o
cross join lateral jsonb_array_elements(o.items) it cross join lateral jsonb_array_elements(coalesce(it->'from', '[]'::jsonb)) f where o.status in ('new','confirmed')
and coalesce(it->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
and coalesce(f->>'wh', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' group by 1, 2
)
select coalesce(jsonb_agg(jsonb_build_object('assortmentId',p.id,'storeId',w.id,
  'stock',coalesce(st.qty,0)+coalesce(rv.reserve_qty,0),
  'reserve',coalesce(st.qty,0)+coalesce(rv.reserve_qty,0)-shop_available(p.id,p.track_serial,array[w.id]),
  'inTransit',0)), '[]'::jsonb)
from products p cross join warehouses w
left join stock st on st.product_id=p.id and st.warehouse_id=w.id
left join reserved rv on rv.product_id=p.id and rv.warehouse_id=w.id
where p.id=any(p_ids) and p.on_site and not p.is_archived and shop_merchandise(p.id)
  and retail_warehouse(w.id) and exists(select from settings where id=1 and w.id=any(site_warehouses))
$$;

-- Preserve the existing order pipeline and its shortage reporting. Prevent a
-- partial reservation from taking a unit already promised to a walk-in buyer.
do $$
declare src text:=pg_get_functiondef('public.site_order_upsert(jsonb)'::regprocedure);
  original text:='for w in select warehouse_id, qty from public.stock where product_id = r.o_product and warehouse_id = any(st.site_warehouses) and qty > 0 order by qty desc loop';
begin
  if position(original in src)=0 then raise exception 'Unexpected site_order_upsert version'; end if;
  execute replace(src,original,$replacement$
    perform 1 from public.products where id=r.o_product for no key update;
    for w in select s.warehouse_id,public.shop_available(r.o_product,false,array[s.warehouse_id]) qty
      from public.stock s where s.product_id=r.o_product and s.warehouse_id=any(st.site_warehouses)
      and s.qty>0 and public.retail_warehouse(s.warehouse_id) order by s.qty desc loop
      continue when w.qty<=0;
  $replacement$);
end $$;
alter function public.site_order_upsert(jsonb) set search_path=public,pg_temp;

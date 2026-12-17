-- A quantity preorder belongs to the whole network. Site reservations already
-- have their own stock ledger, and serial preorders already hold a unit.
create or replace function public.retail_warehouse(p_wh uuid) returns boolean
language sql stable security invoker set search_path=public,pg_temp as $$
  select exists(select from warehouses w where w.id=p_wh and w.is_active
    and coalesce(w.kind,'')<>'Резерв'
    and not exists(select from points where service_wh=w.id)
    and not exists(select from settings where site_reserve_wh=w.id))
$$;
revoke all on function public.retail_warehouse(uuid) from public,anon,service_role;
grant execute on function public.retail_warehouse(uuid) to authenticated;

-- Only return the reduction applicable to stock the operator can see. Never
-- expose other stores' quantities, customer details or preorder identifiers.
create or replace function public.retail_holds() returns table(product_id uuid, qty bigint)
language sql stable security definer set search_path=public,pg_temp as $$
  with held as (
    select o.product_id, count(*) n from preorders o join products p on p.id=o.product_id
    where o.status='arrived' and not p.track_serial and (select is_staff())
    group by o.product_id
  ), balances as (
    select h.product_id, h.n, sum(s.qty) total,
      sum(s.qty) filter(where not (select has_role('seller','master')) or w.point_id=(select my_point())) local_qty
    from held h join stock s on s.product_id=h.product_id join warehouses w on w.id=s.warehouse_id
    where retail_warehouse(w.id) group by h.product_id,h.n
  )
  select b.product_id, b.local_qty-greatest(0,b.total-b.n) from balances b
  where b.local_qty>greatest(0,b.total-b.n) order by b.product_id
$$;
revoke all on function public.retail_holds() from public,anon,service_role;
grant execute on function public.retail_holds() to authenticated;

create or replace function public.preorder_try_reserve(p_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare o preorders; p products; u units; c customers;
begin
  select * into o from preorders where id=p_id and
    (not has_role('seller','master') or point_id=my_point()) for update;
  if not found or o.status<>'waiting' then return false; end if;
  -- apply_movement also updates this product. Serialize the availability check
  -- with that write, even when two registers are using different warehouses.
  select * into p from products where id=o.product_id for no key update;
  if p.track_serial then
    select un.* into u from units un join warehouses w on w.id=un.warehouse_id
      where un.product_id=o.product_id and un.status='in_stock' and retail_warehouse(w.id)
        and (not has_role('seller','master') or w.point_id=my_point())
      order by (w.point_id is not distinct from o.point_id) desc,un.created_at,un.id limit 1 for update of un skip locked;
    if u.id is null then return false; end if;
    update units set status='reserved',last_ref=o.num where id=u.id;
    update preorders set status='arrived',unit_id=u.id,arrived_at=now() where id=o.id;
  else
    if coalesce((select sum(qty) from stock where product_id=o.product_id and retail_warehouse(warehouse_id)),0)
       <= (select count(*) from preorders x where x.product_id=o.product_id and x.status='arrived') then return false; end if;
    update preorders set status='arrived',arrived_at=now() where id=o.id;
  end if;
  select * into c from customers where id=o.customer_id;
  insert into tasks(auto_key,title,due_date,note,customer_id,ref_type,ref_id,point_id)
  values ('po-arrived-' || o.num, 'Пришёл предзаказ ' || o.num || ': ' || p.name || ' — позвонить клиенту', current_date,
          coalesce(c.name,'') || coalesce(' · +7' || c.phone,''),o.customer_id,'preorder',o.id,o.point_id)
  on conflict (auto_key) do nothing;
  insert into integration_jobs(target,action,payload) values ('telegram','preorder_arrived',jsonb_build_object('preorder_id',o.id,'customer_id',o.customer_id,'product',p.name));
  insert into audit_log(staff_id,action,ref,details) values (auth.uid(),'Предзаказ пришёл',o.num,p.name || coalesce(' · ' || u.imei,' · ' || u.serial_no,''));
  return true;
end $$;

-- A seller cannot subscribe to another point's preorders. Invalidate the
-- public catalogue row when a network hold changes without a stock movement.
create or replace function public.notify_retail_hold() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if (old.status='arrived' and old.unit_id is null) is distinct from
     (new.status='arrived' and new.unit_id is null) then
    update products set updated_at=now() where id=new.product_id;
  end if;
  return null;
end $$;
revoke all on function public.notify_retail_hold() from public,anon,authenticated,service_role;
drop trigger if exists notify_retail_hold on public.preorders;
create trigger notify_retail_hold after update of status on public.preorders
  for each row execute function public.notify_retail_hold();

-- Ignore inaccessible orders before choosing the first customer. A receipt by
-- a seller must not try to update another store's customer, order or unit.
create or replace function public.units_preorder() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare o uuid;
begin
  if coalesce(current_setting('icase.preorder_sell',true),'')='1' then return null; end if;
  if new.status='in_stock' and retail_warehouse(new.warehouse_id) and
    (tg_op='INSERT' or old.status is distinct from 'in_stock' or old.product_id is distinct from new.product_id
      or old.warehouse_id is distinct from new.warehouse_id) then
    select id into o from preorders where product_id=new.product_id and status='waiting'
      and (not has_role('seller','master') or point_id=my_point()) order by created_at,id limit 1;
    if o is not null then perform preorder_try_reserve(o); end if;
  end if;
  return null;
end $$;
drop trigger if exists units_preorder on public.units;
create trigger units_preorder after insert or update of status,product_id,warehouse_id on public.units
  for each row execute function public.units_preorder();

-- The cancellation RPC already checks point access and refunds. Scope its
-- queue before LIMIT so an inaccessible order cannot hide the next local one.
do $$
declare src text; old_sql text:='select id into nxt from preorders where product_id = o.product_id and status = ''waiting'' order by created_at limit 1';
begin
  select pg_get_functiondef('public.preorder_cancel(uuid,numeric,pay_method,text)'::regprocedure) into src;
  if position('order by created_at,id limit 1' in src)>0 then return; end if;
  if position(old_sql in src)=0 then raise exception 'Unexpected preorder_cancel definition'; end if;
  execute replace(src,old_sql,$next$select id into nxt from preorders where product_id = o.product_id and status = 'waiting'
      and (not has_role('seller','master') or point_id=my_point()) order by created_at,id limit 1$next$);
end $$;

-- PostgreSQL orders same-event triggers by name. Reserve *after* applying the
-- incoming movement; otherwise the first received unit is still invisible.
drop trigger if exists movements_preorder on public.stock_movements;
drop trigger if exists trg_reserve_preorders on public.stock_movements;
create trigger trg_reserve_preorders after insert on public.stock_movements
  for each row execute function public.movements_preorder();

-- Validate the final state: transfers have two legs and preorder_sell closes
-- its preorder after create_sale. Both must be allowed inside the transaction.
create or replace function public.guard_retail_holds() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare held bigint;
begin
  if not retail_warehouse(new.warehouse_id) then return null; end if;
  select count(*) into held from preorders where product_id=new.product_id and status='arrived' and unit_id is null;
  if held>0 and held>coalesce((select sum(qty) from stock where product_id=new.product_id and retail_warehouse(warehouse_id)),0) then
    raise exception 'Товар «%» в резерве по предзаказу. Обновите остатки.',(select name from products where id=new.product_id) using errcode='23514';
  end if;
  return null;
end $$;
revoke all on function public.guard_retail_holds() from public,anon,authenticated,service_role;
drop trigger if exists check_retail_holds on public.stock_movements;
create constraint trigger check_retail_holds after insert on public.stock_movements
  deferrable initially deferred for each row when (new.qty<0 and new.type in ('sale','transfer_out'))
  execute function public.guard_retail_holds();

-- Enforce at the sale row, independent of the installed create_sale body.
-- Keep the register's original point, shift, price and payment checks intact.
create or replace function public.guard_sale_warehouse() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if retail_warehouse(new.warehouse_id) then return new; end if;
  if new.channel='site' and current_setting('icase.site_checkout',true)='1'
     and new.warehouse_id=(select site_reserve_wh from settings where id=1) then
    return new;
  end if;
  raise exception 'Выберите действующий склад магазина' using errcode='23514';
end $$;
revoke all on function public.guard_sale_warehouse() from public,anon,authenticated,service_role;
drop trigger if exists guard_sale_warehouse on public.sales;
create trigger guard_sale_warehouse before insert on public.sales
  for each row execute function public.guard_sale_warehouse();

-- Passing channel=site alone is not enough to consume a site reservation.
do $$
declare src text; anchor text:='if p_channel = ''store'' and not can_work_at(v_point)';
begin
  -- Existing installations may have a locally maintained create_sale body.
  -- The row trigger above is the invariant; patch the standard body only when
  -- its known insertion point is present, rather than aborting the migration.
  select pg_get_functiondef('public.create_sale(uuid,uuid,jsonb,jsonb,numeric,text,numeric,text,sale_channel)'::regprocedure) into src;
  if position('icase.site_checkout' in src)=0 and position(anchor in src)>0 then
    execute replace(src,anchor,$guard$if not retail_warehouse(p_wh) and not coalesce(
    p_channel='site' and current_setting('icase.site_checkout',true)='1'
      and p_wh=(select site_reserve_wh from settings where id=1),false) then
    raise exception 'Выберите действующий склад магазина' using errcode='23514';
  end if;
  $guard$||anchor);
  end if;
  select pg_get_functiondef('public.site_order_complete(uuid,jsonb)'::regprocedure) into src;
  if position('icase.site_checkout' in src)>0 then return; end if;
  if position('v_sale := public.create_sale(' in src)=0 or position('update public.sales' in src)=0 then
    raise exception 'Unexpected site checkout definition';
  end if;
  src:=replace(src,'v_sale := public.create_sale(',$on$perform set_config('icase.site_checkout','1',true);
  v_sale := public.create_sale($on$);
  execute replace(src,'update public.sales',$off$perform set_config('icase.site_checkout','',true);
  update public.sales$off$);
end $$;

-- One transaction for every supplier in a plan. Reuse the original RLS and
-- validation in save_purchase_order; duplicate request ids abort the whole set.
create or replace function public.save_purchase_drafts(p_orders jsonb) returns uuid[]
language plpgsql security invoker set search_path=public,pg_temp as $$
declare item jsonb; ids uuid[]:='{}';
begin
  if not has_role('owner','manager','storekeeper') then raise insufficient_privilege; end if;
  if jsonb_typeof(p_orders) is distinct from 'array' or jsonb_array_length(p_orders)=0 then
    raise exception 'Пустой список заказов' using errcode='23514';
  end if;
  for item in select value from jsonb_array_elements(p_orders) loop
    if item#>>'{p_head,status}' is distinct from 'draft' or item#>>'{p_head,request_id}' is null then
      raise exception 'Проверьте параметры черновика' using errcode='23514';
    end if;
    ids:=array_append(ids,save_purchase_order(null,item->'p_head',item->'p_lines'));
  end loop;
  return ids;
end $$;
revoke all on function public.save_purchase_drafts(jsonb) from public,anon,service_role;
grant execute on function public.save_purchase_drafts(jsonb) to authenticated;

-- Keep the existing point checks, tender checks and trusted-sale wrapper.
do $$
declare src text; old_sql text:='from stock where product_id = o.product_id and qty > 0 order by qty desc limit 1';
begin
  select pg_get_functiondef('public.preorder_sell(uuid,jsonb,uuid)'::regprocedure) into src;
  if position('retail_warehouse(wh)' in src)>0 then return; end if;
  if position(old_sql in src)=0 then raise exception 'Unexpected preorder_sell definition'; end if;
  if position('if paid > 0 then pays :=' in src)=0 then raise exception 'Missing preorder tender check'; end if;
  src:=replace(src,old_sql,'from stock where product_id = o.product_id and qty > 0 and retail_warehouse(warehouse_id) and can_work_at((select point_id from warehouses where id=warehouse_id)) order by qty desc limit 1');
  execute replace(src,'if paid > 0 then pays :=', $guard$if not retail_warehouse(wh) then raise exception 'Выберите действующий склад магазина'; end if;
  if paid > 0 then pays :=$guard$);
end $$;

-- The lightweight startup search runs before the JS catalog arrives. Preserve
-- its existing scoring, point restrictions, column grants and result format.
do $$
declare src text; old_sql text:='), results as (';
begin
  select pg_get_functiondef('public.pos_opening_search(text,uuid)'::regprocedure) into src;
  if position('retail_holds()' in src)>0 then return; end if;
  if position(old_sql in src)=0 or position('left join public.stock here' in src)=0 then
    raise exception 'Unexpected pos_opening_search definition';
  end if;
  src:=replace(src,'left join public.stock here','left join available here');
  src:=replace(src,'from public.stock s join public.warehouses w on w.id = s.warehouse_id','from available s join public.warehouses w on w.id = s.warehouse_id');
  src:=replace(src,'where pt.id = p_point and pt.is_active and w.is_active','where pt.id = p_point and pt.is_active and public.retail_warehouse(w.id)');
  execute replace(src,old_sql,$avail$), available as (
    select s.product_id,s.warehouse_id,
      case when p.track_serial then least(s.qty,(select count(*) from public.units u
        where u.product_id=s.product_id and u.warehouse_id=s.warehouse_id and u.status='in_stock'))
      else least(s.qty,greatest(0,sum(s.qty) over(partition by s.product_id)-coalesce(h.qty,0))) end as qty
    from public.stock s join matches m on m.id=s.product_id join public.products p on p.id=m.id
    left join public.retail_holds() h on h.product_id=s.product_id
    where public.retail_warehouse(s.warehouse_id)
  ), results as ($avail$);
end $$;

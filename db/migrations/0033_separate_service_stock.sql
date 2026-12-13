-- No movement, product or historical source is rewritten. Never adopt a warehouse by name.
lock table public.points, public.warehouses in share row exclusive mode;
do $$
declare
  pt record;
  wh uuid;
  suffix int;
begin
  for pt in select p.* from public.points p where not exists (
    select 1 from public.warehouses w
    where w.id=p.service_wh and w.point_id=p.id and w.is_active
      and not exists(select 1 from public.settings where w.id=any(site_warehouses) or w.id=site_reserve_wh)
      and not exists(select 1 from public.points x where x.cash_wh=w.id)
  ) order by p.id loop
    suffix := 1;
    loop
      insert into public.warehouses(point_id,name,kind,address)
      values(pt.id, pt.name || ' · Сервис' || case when suffix=1 then '' else ' ' || suffix end,
        'Сервис',pt.address)
      on conflict(name) do nothing returning id into wh;
      exit when found;
      suffix := suffix+1;
    end loop;
    update public.points set service_wh=wh where id=pt.id;
  end loop;
end $$;

alter table public.points add constraint separate_service_stock check (cash_wh <> service_wh);

create function public.guard_service_assignment() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name='settings' then
    if exists(select 1 from points where service_wh=any(new.site_warehouses) or service_wh=new.site_reserve_wh) then
      raise exception 'Для сайта выберите склады магазина' using errcode='23514';
    end if;
    return new;
  end if;
  if tg_table_name='warehouses' then
    if exists(select 1 from points p where p.service_wh=old.id and
        (not new.is_active or new.point_id is distinct from p.id)) then
      raise exception 'Сначала назначьте другой склад сервиса в настройках точки' using errcode='23514';
    end if;
    return new;
  end if;
  if tg_op='UPDATE' and old.service_wh is not null and new.service_wh is distinct from old.service_wh then
    if new.service_wh is null or exists(select 1 from stock where warehouse_id=old.service_wh and qty>0) then
      raise exception 'Выберите замену и перенесите остатки со склада сервиса документом' using errcode='23514';
    end if;
  end if;
  if new.service_wh is not null then
    if (tg_op='INSERT' or old.service_wh is distinct from new.service_wh)
       and exists(select 1 from stock where warehouse_id=new.service_wh) then
      raise exception 'Для сервиса нужен пустой склад без товарных позиций. Проведите перемещение после назначения' using errcode='23514';
    end if;
    if exists(select 1 from settings where new.service_wh=any(site_warehouses) or new.service_wh=site_reserve_wh) then
      raise exception 'Сначала исключите этот склад из настроек сайта' using errcode='23514';
    end if;
    perform 1 from warehouses where id=new.service_wh and point_id=new.id and is_active for share;
    if not found or exists(select 1 from points where cash_wh=new.service_wh) then
      raise exception 'Нужен отдельный действующий склад сервиса этой точки' using errcode='23514';
    end if;
  end if;
  if new.cash_wh is not null and exists(select 1 from points where service_wh=new.cash_wh) then
    raise exception 'Склад сервиса нельзя назначить кассе' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_service_assignment() from public, anon, authenticated, service_role;
create trigger guard_site_stock before insert or update of site_warehouses,site_reserve_wh on public.settings
  for each row execute function public.guard_service_assignment();
create trigger guard_service_point before insert or update of service_wh,cash_wh on public.points
  for each row execute function public.guard_service_assignment();
create trigger guard_service_warehouse before update of point_id,is_active on public.warehouses
  for each row execute function public.guard_service_assignment();

-- Preserve original returns (including parts installed before the split).
create or replace function public.repair_part_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r repairs;
begin
  if tg_op='UPDATE' then
    if (new.repair_id,new.product_id,new.warehouse_id,new.qty) is distinct from
       (old.repair_id,old.product_id,old.warehouse_id,old.qty) or (old.returned and not new.returned) then
      raise exception 'Верните запчасть и оформите новое списание' using errcode='23514';
    end if;
    return new;
  end if;
  select * into r from repairs where id=new.repair_id for update;
  if not found or r.status in ('done','cancel') then raise exception 'Ремонт уже закрыт'; end if;
  if new.qty<=0 or new.returned then raise exception 'Проверьте количество запчастей' using errcode='23514'; end if;
  perform 1 from points pt join warehouses w on w.id=pt.service_wh and w.point_id=pt.id
    where pt.id=r.point_id and pt.is_active and w.is_active and w.id=new.warehouse_id
    for share of pt,w;
  if not found then
    raise exception 'Списание возможно только со склада сервиса точки ремонта' using errcode='23514';
  end if;
  if exists(select 1 from products where id=new.product_id and (track_serial or is_archived)) then
    raise exception 'Нельзя списать серийный или архивный товар как запчасть' using errcode='23514';
  end if;
  return new;
end $$;
create trigger guard_repair_part_source before update of repair_id,warehouse_id,qty,returned on public.repair_parts
  for each row execute function public.repair_part_check();

-- product_merge rewrites product references under its owner, never the original source.
create trigger guard_repair_part_product before update of product_id on public.repair_parts
  for each row when (current_user='authenticated') execute function public.repair_part_check();

-- Retail flows may not consume or advertise service stock.
create function public.guard_service_movement() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists(select 1 from points where service_wh=new.warehouse_id) then return new; end if;
  if new.type in ('sale','tradein','return') then
    raise exception 'Выберите склад магазина' using errcode='23514';
  end if;
  if (new.type='repair' or (new.qty>0 and new.type in ('in','transfer_in','inventory','import'))) and exists (
    with recursive family as (
      select c.id,c.parent_id,c.is_device from products p join categories c on c.id=p.category_id where p.id=new.product_id
      union select c.id,c.parent_id,c.is_device from categories c join family f on c.id=f.parent_id
    )
    select 1 from family where is_device
    union all select 1 from products where id=new.product_id and track_serial
  ) then
    raise exception 'Устройства и серийные товары принимайте на склад магазина' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_service_movement() from public, anon, authenticated, service_role;
create trigger guard_service_movement before insert on public.stock_movements
  for each row execute function public.guard_service_movement();

create or replace function public.create_point_with_warehouse(
  p_id uuid,
  p_name text,
  p_address text,
  p_phone text,
  p_patent_no text,
  p_evotor_store_id text,
  p_is_active boolean
) returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  warehouse_id uuid;
  service_id uuid;
  point_name text := btrim(p_name);
  conflicting_key text;
begin
  if not public.has_role('owner', 'manager') then
    raise exception 'Создавать точки может владелец или управляющий' using errcode = '42501';
  end if;
  if p_id is null or nullif(point_name, '') is null then
    raise exception 'Укажите название точки' using errcode = '22023';
  end if;

  insert into public.points(id, name, address, phone, patent_no, evotor_store_id, is_active)
  values (p_id, point_name, p_address, p_phone, p_patent_no, p_evotor_store_id, p_is_active)
  on conflict do nothing;
  if not found then
    if exists (select 1 from public.points where id = p_id) then
      return false;
    end if;
    raise exception 'Точка с таким названием уже есть' using errcode = '23505';
  end if;

  insert into public.warehouses(point_id, name, kind, address)
  values (p_id, point_name, 'Склад', p_address)
  returning id into warehouse_id;

  insert into public.warehouses(point_id, name, kind, address)
  values (p_id, point_name || ' · Сервис', 'Сервис', p_address)
  returning id into service_id;
  update public.points set cash_wh = warehouse_id, service_wh = service_id where id = p_id;
  insert into public.audit_log(staff_id, action, ref)
  values (auth.uid(), 'Новая точка', point_name);
  return true;
exception when unique_violation then
  get stacked diagnostics conflicting_key = constraint_name;
  if conflicting_key = 'warehouses_name_key' then
    raise exception 'Склад с таким названием уже есть' using errcode = '23505';
  end if;
  raise;
end;
$$;

revoke execute on function public.create_point_with_warehouse(uuid, text, text, text, text, text, boolean)
  from public, anon, service_role;
grant execute on function public.create_point_with_warehouse(uuid, text, text, text, text, text, boolean)
  to authenticated;

create or replace function public.movements_repair_parts() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare q record; n int := new.qty; reps uuid[] := '{}';
begin
  if new.qty > 0 and new.type in ('in','transfer_in') then
    for q in select id, repair_id, qty from repair_part_requests where product_id = new.product_id and status = 'ordered'
      and exists (select 1 from repairs r join points pt on pt.id=r.point_id
        where pt.service_wh=new.warehouse_id and r.id=repair_part_requests.repair_id and r.status not in ('done','cancel'))
      order by created_at,id for update loop
      exit when n < q.qty;
      update repair_part_requests set status = 'arrived', arrived_at = now() where id = q.id;
      n := n - q.qty; reps := reps || q.repair_id;
    end loop;
    if array_length(reps,1) > 0 then perform repair_parts_check(x) from unnest(reps) x; end if;
  end if;
  return null;
end
$$;

create or replace function public.waitlist_on_stock() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.qty > 0 and new.type in ('in','transfer_in','return','tradein')
     and not exists(select 1 from points where service_wh=new.warehouse_id) then
    update waitlist set status = 'ready', ready_at = now() where status = 'open' and product_id = new.product_id;
  end if;
  return new;
end
$$;

create or replace function public.preorder_try_reserve(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare o preorders; p products; u units; c customers;
begin
  select * into o from preorders where id = p_id for update;
  if o.status <> 'waiting' then return false; end if;
  select * into p from products where id = o.product_id;
  if p.track_serial then
    select un.* into u from units un left join warehouses w on w.id = un.warehouse_id
      where not exists(select 1 from points where service_wh=un.warehouse_id) and un.product_id = o.product_id and un.status = 'in_stock'
      order by (w.point_id is not distinct from o.point_id) desc, un.created_at limit 1 for update of un skip locked;
    if u.id is null then return false; end if;
    update units set status = 'reserved', last_ref = o.num where id = u.id;
    update preorders set status = 'arrived', unit_id = u.id, arrived_at = now() where id = o.id;
  else
    if coalesce((select sum(qty) from stock where product_id = o.product_id and not exists(select 1 from points where service_wh=stock.warehouse_id)),0)
       - (select count(*) from preorders x where x.product_id = o.product_id and x.status = 'arrived') < 1 then return false; end if;
    update preorders set status = 'arrived', arrived_at = now() where id = o.id;
  end if;
  select * into c from customers where id = o.customer_id;
  insert into tasks(auto_key, title, due_date, note, customer_id, ref_type, ref_id, point_id)
  values ('po-arrived-' || o.num, 'Пришёл предзаказ ' || o.num || ': ' || p.name || ' — позвонить клиенту', current_date,
          coalesce(c.name,'') || coalesce(' · +7' || c.phone,''), o.customer_id, 'preorder', o.id, o.point_id)
  on conflict (auto_key) do nothing;
  insert into integration_jobs(target, action, payload) values ('telegram', 'preorder_arrived', jsonb_build_object('preorder_id', o.id, 'customer_id', o.customer_id, 'product', p.name));
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Предзаказ пришёл', o.num, p.name || coalesce(' · ' || u.imei, ' · ' || u.serial_no, ''));
  return true;
end
$$;

create or replace function public.pos_opening_search(p_query text, p_point uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with recursive target as (
    select w.id
    from public.points pt
    join public.warehouses w on w.id = pt.cash_wh and w.point_id = pt.id
    where pt.id = p_point and pt.is_active and w.is_active
      and public.has_role('owner', 'manager', 'seller')
      and public.can_work_at(pt.id)
      and exists (
        select 1 from public.staff s
        where s.id = (select auth.uid()) and s.is_active and not s.must_change_password
      )
  ), words as (
    select word
    from regexp_split_to_table(trim(lower(p_query)), '[[:space:]]+') as word
    where word <> ''
  ), category_chain(category_id, parent_id, name, depth) as (
    select id, parent_id, name, 1 from public.categories
    union all
    select c.category_id, p.parent_id, p.name, c.depth + 1
    from category_chain c join public.categories p on p.id = c.parent_id
    where c.depth < 12
  ), categories as (
    select category_id, string_agg(name, ' / ' order by depth desc) as name
    from category_chain group by category_id
  ), unit_codes as (
    select product_id, string_agg(concat_ws(' ', imei, imei2, serial_no), ' ') as codes
    from public.units where status = 'in_stock' group by product_id
  ), matches as (
    select p.id, p.name, p.serial, p.price, coalesce(c.name, 'Без категории') as category,
      t.id as warehouse_id,
      (select sum(case
        when exists (
          select 1 from generate_series(1, length(p.name) - length(w.word) + 1) as offset_at
          where substr(lower(p.name), offset_at, length(w.word)) = w.word
            and (offset_at = 1 or substr(lower(p.name), offset_at - 1, 1) !~ '[a-zа-яё0-9]')
        ) then 2
        when strpos(lower(p.name), w.word) > 0 then 1 else 0
      end) from words w) as score
    from public.products p
    cross join target t
    left join categories c on c.category_id = p.category_id
    left join unit_codes u on u.product_id = p.id
    where not p.is_archived and exists (select 1 from words)
      and not exists (
        select 1 from public.stock s join public.points pt on pt.service_wh=s.warehouse_id
        where s.product_id=p.id and not exists(
          select 1 from public.stock retail where retail.product_id=p.id
            and not exists(select 1 from public.points x where x.service_wh=retail.warehouse_id)
        )
      ) and not exists (
      select 1 from words w where strpos(
        lower(concat_ws(' ', p.name, p.sku, p.barcode, p.serial, p.brand, coalesce(c.name, 'Без категории'), u.codes)), w.word
      ) = 0
    )
    order by score desc, length(p.name), p.id
    limit 12
  ), results as (
    select m.id, m.name, m.serial, m.price, m.category, coalesce(here.qty, 0) as qty,
      case when coalesce(here.qty, 0) = 0 then (
        select string_agg(w.name || ': ' || s.qty, ', ' order by w.sort, w.name)
        from public.stock s join public.warehouses w on w.id = s.warehouse_id
        where s.product_id = m.id and s.warehouse_id <> m.warehouse_id and s.qty > 0 and w.is_active
          and not exists(select 1 from public.points pt where pt.service_wh=w.id)
      ) end as other,
      row_number() over (order by coalesce(here.qty,0) > 0 desc, m.score desc, length(m.name), m.id) as position
    from matches m
    left join public.stock here on here.product_id = m.id and here.warehouse_id = m.warehouse_id
  )
  select case when exists (select 1 from target) then coalesce(
    (select jsonb_agg(to_jsonb(r) - 'position' order by r.position) from results r where r.position <= 10),
    '[]'::jsonb
  ) end;
$$;

revoke execute on function public.pos_opening_search(text, uuid) from public, anon, service_role;
grant execute on function public.pos_opening_search(text, uuid) to authenticated;

-- Store orders can reserve at other warehouses too. Always exclude service sources.
create or replace function public.crm_order_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  st public.settings;
  o public.site_orders;
  v_id uuid := case
    when coalesce(p->>'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (p->>'id')::uuid else null end;
  v_point uuid := case
    when coalesce(p->>'point_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (p->>'point_id')::uuid else null end;
  v_pref_wh uuid := case
    when coalesce(p->>'warehouse_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (p->>'warehouse_id')::uuid else null end;
  v_wh_pool uuid[] := '{}';
  v_phone text := right(regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'), 10);
  v_name text := nullif(btrim(coalesce(p->>'name', '')), '');
  v_email text := nullif(btrim(coalesce(p->>'email', '')), '');
  v_delivery text := nullif(btrim(coalesce(p->>'delivery', '')), '');
  v_address text := nullif(btrim(coalesce(p->>'address', '')), '');
  v_payment text := nullif(btrim(coalesce(p->>'payment', '')), '');
  v_paid boolean := coalesce((p->>'paid')::boolean, false);
  v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_cust uuid;
  v_num text;
  it jsonb;
  f jsonb;
  li jsonb;
  v_items jsonb := '[]'::jsonb;
  probs text[] := '{}';
  prob text;
  fr jsonb;
  v_pid uuid;
  v_uid uuid;
  v_qty int;
  v_price numeric(12,2);
  v_total numeric(12,2) := 0;
  take int;
  u public.units;
  prod public.products;
  w record;
begin
  if not public.has_role('owner', 'manager', 'seller') then
    raise exception 'Нет права оформлять заказы' using errcode = '42501';
  end if;

  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'Добавьте хотя бы одну позицию в заказ' using errcode = '22023';
  end if;

  select * into st from public.settings where id = 1;
  if st.site_reserve_wh is null then
    insert into public.warehouses(name, kind, sort)
    values ('Резерв · сайт', 'Резерв', 99)
    on conflict (name) do nothing;
    update public.settings
    set site_reserve_wh = (select id from public.warehouses where name = 'Резерв · сайт')
    where id = 1
    returning * into st;
  end if;

  if v_id is not null then
    select * into o from public.site_orders where id = v_id for update;
    if o.id is null then
      raise exception 'Заказ не найден' using errcode = '22023';
    end if;
    if o.status not in ('new', 'confirmed') then
      raise exception 'Редактировать можно только открытый заказ';
    end if;
    v_num := o.num;
    -- Возвращаем прежний резерв перед пересборкой позиций
    for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
      if nullif(it->>'product_id', '') is null then continue; end if;
      for f in select * from jsonb_array_elements(coalesce(it->'from', '[]'::jsonb)) loop
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values ((it->>'product_id')::uuid, st.site_reserve_wh, 'transfer_out', -(f->>'qty')::int, v_num, 'Пересборка заказа');
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values ((it->>'product_id')::uuid, (f->>'wh')::uuid, 'transfer_in', (f->>'qty')::int, v_num, 'Пересборка заказа');
        if nullif(coalesce(f->>'unit', it->>'unit_id', ''), '') is not null then
          update public.units
          set status = 'in_stock', warehouse_id = (f->>'wh')::uuid, last_ref = v_num
          where id = coalesce(nullif(f->>'unit', ''), nullif(it->>'unit_id', ''))::uuid
            and status = 'reserved';
        end if;
      end loop;
    end loop;
  else
    v_num := 'З-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
    while exists (select 1 from public.site_orders where num = v_num) loop
      v_num := 'З-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
    end loop;
  end if;

  if exists(select 1 from public.points where service_wh=v_pref_wh) then
    raise exception 'Выберите склад магазина для резерва' using errcode='23514';
  end if;
  if v_pref_wh is not null then
    v_wh_pool := array_append(v_wh_pool, v_pref_wh);
  end if;
  if v_point is not null then
    select coalesce(array_agg(w2.id order by (w2.id = pt.cash_wh) desc, w2.sort), '{}')
    into v_wh_pool
    from public.warehouses w2
    left join public.points pt on pt.id = v_point
    where w2.is_active and w2.id <> st.site_reserve_wh
      and not exists(select 1 from public.points where service_wh=w2.id)
      and (w2.id = v_pref_wh or w2.point_id = v_point or w2.id = any(st.site_warehouses));
  end if;
  if coalesce(array_length(v_wh_pool, 1), 0) = 0 then
    select coalesce(array_agg(w2.id order by (w2.id = any(st.site_warehouses)) desc, w2.sort), '{}')
    into v_wh_pool
    from public.warehouses w2
    where w2.is_active and w2.id <> st.site_reserve_wh
      and not exists(select 1 from public.points where service_wh=w2.id) and coalesce(w2.kind, '') <> 'Резерв';
  end if;

  if length(v_phone) = 10 or v_name is not null then
    v_cust := public.site_customer_ensure(
      case when length(v_phone) = 10 then v_phone else null end,
      coalesce(v_name, 'Покупатель'),
      v_email,
      coalesce(case when o.id is not null and o.source = 'store' then 'Магазин' else 'Сайт' end, 'Магазин')
    );
  else
    v_cust := o.customer_id;
  end if;

  for li in select * from jsonb_array_elements(p->'items') loop
    v_pid := case
      when coalesce(li->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (li->>'product_id')::uuid else null end;
    v_uid := case
      when coalesce(li->>'unit_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (li->>'unit_id')::uuid else null end;
    v_qty := greatest(1, coalesce((li->>'qty')::int, 1));
    v_price := greatest(0, round(coalesce((li->>'price')::numeric, 0), 2));
    prob := null;
    fr := '[]'::jsonb;

    if v_pid is null then
      if nullif(btrim(coalesce(li->>'name', '')), '') is null then
        raise exception 'Укажите название позиции' using errcode = '22023';
      end if;
      v_items := v_items || jsonb_build_object(
        'product_id', null, 'unit_id', null, 'name', btrim(li->>'name'),
        'sku', nullif(btrim(coalesce(li->>'sku', '')), ''),
        'qty', v_qty, 'price', v_price, 'from', '[]'::jsonb, 'problem', null
      );
      v_total := v_total + v_price * v_qty;
      continue;
    end if;

    select * into prod from public.products where id = v_pid;
    if prod.id is null then
      raise exception 'Товар не найден в каталоге' using errcode = '22023';
    end if;
    if v_price = 0 and prod.price > 0 and (li->>'price') is null then
      v_price := prod.price;
    end if;

    if v_uid is not null then
      select * into u from public.units where id = v_uid and product_id = prod.id for update;
      if u.id is not null and u.status = 'in_stock' and u.warehouse_id <> st.site_reserve_wh
         and not exists(select 1 from public.points where service_wh=u.warehouse_id) then
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values (prod.id, u.warehouse_id, 'transfer_out', -1, v_num, 'Резерв заказа');
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values (prod.id, st.site_reserve_wh, 'transfer_in', 1, v_num, 'Резерв заказа');
        update public.units set status = 'reserved', warehouse_id = st.site_reserve_wh, last_ref = v_num where id = u.id;
        fr := jsonb_build_array(jsonb_build_object('wh', u.warehouse_id, 'qty', 1, 'unit', u.id));
        v_qty := 1;
      else
        prob := 'выбранный экземпляр недоступен';
      end if;
    elsif prod.track_serial then
      for u in
        select * from public.units
        where product_id = prod.id and status = 'in_stock' and warehouse_id = any(v_wh_pool)
        order by (warehouse_id = v_pref_wh) desc, created_at
        limit v_qty for update
      loop
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values (prod.id, u.warehouse_id, 'transfer_out', -1, v_num, 'Резерв заказа');
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values (prod.id, st.site_reserve_wh, 'transfer_in', 1, v_num, 'Резерв заказа');
        update public.units set status = 'reserved', warehouse_id = st.site_reserve_wh, last_ref = v_num where id = u.id;
        fr := fr || jsonb_build_object('wh', u.warehouse_id, 'qty', 1, 'unit', u.id);
      end loop;
      take := jsonb_array_length(fr);
      if take < v_qty then
        prob := 'не хватает ' || (v_qty - take) || ' шт для резерва';
      end if;
    else
      take := v_qty;
      for w in
        select s.warehouse_id, s.qty
        from public.stock s
        where s.product_id = prod.id and s.warehouse_id = any(v_wh_pool) and s.qty > 0
        order by (s.warehouse_id = v_pref_wh) desc, array_position(v_wh_pool, s.warehouse_id), s.qty desc
        for update
      loop
        exit when take <= 0;
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values (prod.id, w.warehouse_id, 'transfer_out', -least(take, w.qty), v_num, 'Резерв заказа');
        insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
        values (prod.id, st.site_reserve_wh, 'transfer_in', least(take, w.qty), v_num, 'Резерв заказа');
        fr := fr || jsonb_build_object('wh', w.warehouse_id, 'qty', least(take, w.qty));
        take := take - least(take, w.qty);
      end loop;
      if take > 0 then
        prob := 'не хватает ' || take || ' шт для резерва';
      end if;
    end if;

    if prob is not null then
      probs := probs || (prod.name || ': ' || prob);
    end if;

    v_items := v_items || jsonb_build_object(
      'product_id', prod.id,
      'unit_id', v_uid,
      'name', coalesce(nullif(btrim(coalesce(li->>'name', '')), ''), prod.name),
      'sku', coalesce(nullif(btrim(coalesce(li->>'sku', '')), ''), prod.sku),
      'qty', v_qty,
      'price', v_price,
      'from', fr,
      'problem', prob
    );
    v_total := v_total + v_price * v_qty;
  end loop;

  v_total := greatest(0, v_total - greatest(0, coalesce(o.bonus_used, 0)));

  if o.id is not null then
    update public.site_orders
    set customer_id = v_cust,
        name = v_name,
        phone = case when length(v_phone) = 10 then v_phone else nullif(btrim(coalesce(p->>'phone', '')), '') end,
        email = v_email,
        delivery = v_delivery,
        address = v_address,
        payment = v_payment,
        paid = v_paid,
        note = v_note,
        items = v_items,
        total = v_total,
        problems = nullif(array_to_string(probs, '; '), ''),
        updated_at = now()
    where id = o.id;
    insert into public.audit_log(staff_id, action, ref, details)
    values (auth.uid(), 'Изменение заказа', v_num, v_total::text);
    return o.id;
  else
    insert into public.site_orders(
      source, num, status, customer_id, name, phone, email,
      delivery, address, payment, paid, total, note, items, problems, created_at
    ) values (
      'store', v_num, 'confirmed', v_cust, v_name,
      case when length(v_phone) = 10 then v_phone else null end,
      v_email, v_delivery, v_address, v_payment, v_paid,
      v_total, v_note, v_items, nullif(array_to_string(probs, '; '), ''), now()
    ) returning id into v_id;

    insert into public.tasks(auto_key, title, note, due_date, customer_id, point_id, ref_type, ref_id, created_by)
    values (
      'site_ord:' || v_id::text,
      'Заказ ' || v_num || ' (' || round(v_total)::text || ' ₽)',
      concat_ws(' · ', v_name, case when length(v_phone) = 10 then '+7 ' || v_phone end, v_delivery),
      current_date, v_cust, v_point, 'site_order', v_id::text, auth.uid()
    ) on conflict (auto_key) do nothing;

    insert into public.audit_log(staff_id, action, ref, details)
    values (auth.uid(), 'Оформлен заказ', v_num, v_total::text);
    return v_id;
  end if;
end;
$$;

-- Preparation of a shop device uses the service warehouse of that device’s point.
create or replace function public.unit_prep(p_unit uuid, p_parts jsonb, p_labor numeric, p_note text) returns numeric language plpgsql security definer set search_path = public, pg_temp as $$
declare u units; x jsonb; pr products; q int; tot numeric := 0; code text;
begin
  if not has_role('owner','manager','storekeeper','master') then raise exception 'Нет права'; end if;
  select * into u from units where id = p_unit for update;
  if u.id is null then raise exception 'Экземпляр не найден'; end if;
  if u.status <> 'in_stock' then raise exception 'Подготовка возможна только для экземпляра на складе'; end if;
  code := coalesce(u.imei, u.serial_no);
  for x in select * from jsonb_array_elements(coalesce(p_parts,'[]')) loop
    perform 1 from warehouses origin join points pt on pt.id=origin.point_id
      join warehouses sw on sw.id=pt.service_wh and sw.point_id=pt.id
      where origin.id=u.warehouse_id and pt.is_active and sw.is_active and sw.id=(x->>'warehouse_id')::uuid
      for share of pt,sw;
    if not found then raise exception 'Выберите склад сервиса этой точки' using errcode='23514'; end if;
    select * into pr from products where id = (x->>'product_id')::uuid;
    if pr.id is null then raise exception 'Запчасть не найдена'; end if;
    if pr.track_serial then raise exception 'Товар с IMEI/серийным номером нельзя списать как запчасть'; end if;
    q := greatest(1, coalesce((x->>'qty')::int,1));
    insert into stock_movements(product_id, warehouse_id, type, qty, ref, note) values (pr.id, (x->>'warehouse_id')::uuid, 'repair', -q, 'Подготовка ' || code, coalesce(p_note,''));
    insert into unit_costs(unit_id, kind, product_id, warehouse_id, name, qty, amount, note) values (u.id, 'part', pr.id, (x->>'warehouse_id')::uuid, pr.name, q, round(pr.cost*q,2), p_note);
    tot := tot + round(pr.cost*q,2);
  end loop;
  if coalesce(p_labor,0) > 0 then
    insert into unit_costs(unit_id, kind, name, amount, note) values (u.id, 'labor', 'Работа', p_labor, p_note);
    tot := tot + p_labor;
  end if;
  if tot = 0 then raise exception 'Добавьте запчасти или стоимость работы'; end if;
  update units set cost = cost + tot where id = u.id;
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Подготовка к продаже', code, tot::text || ' ₽');
  return tot;
end $$;

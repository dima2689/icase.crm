-- 0021: Снятие остаточной блокировки пилотного учёта (trg_icase_legacy_ledger / icase_legacy_cutover)
-- и полноценное создание/редактирование и проведение заказов прямо в CRM.

do $unfence$
declare
  tab text;
begin
  foreach tab in array array[
    'shifts','sales','returns','repairs','preorders',
    'stock','stock_movements','stock_docs','units','cash_ops','fin_ops'
  ] loop
    if to_regclass('public.' || tab) is not null then
      execute format('drop trigger if exists trg_icase_legacy_ledger on public.%I', tab);
    end if;
  end loop;
  if to_regclass('icase_next."Store"') is not null then
    execute 'update icase_next."Store" set "workflowUiEnabled" = false where "workflowUiEnabled" is true';
  end if;
end
$unfence$;

drop function if exists public.icase_fence_legacy_ledger();
drop table if exists public.icase_legacy_cutover;

-- Создание и редактирование заказа в CRM с атомарным резервированием и пересборкой резерва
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

  if v_pref_wh is not null then
    v_wh_pool := array_append(v_wh_pool, v_pref_wh);
  end if;
  if v_point is not null then
    select coalesce(array_agg(w2.id order by (w2.id = pt.cash_wh) desc, w2.sort), '{}')
    into v_wh_pool
    from public.warehouses w2
    left join public.points pt on pt.id = v_point
    where w2.is_active and w2.id <> st.site_reserve_wh
      and (w2.id = v_pref_wh or w2.point_id = v_point or w2.id = any(st.site_warehouses));
  end if;
  if coalesce(array_length(v_wh_pool, 1), 0) = 0 then
    select coalesce(array_agg(w2.id order by (w2.id = any(st.site_warehouses)) desc, w2.sort), '{}')
    into v_wh_pool
    from public.warehouses w2
    where w2.is_active and w2.id <> st.site_reserve_wh and coalesce(w2.kind, '') <> 'Резерв';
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
      if u.id is not null and u.status = 'in_stock' and u.warehouse_id <> st.site_reserve_wh then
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

revoke all on function public.crm_order_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.crm_order_save(jsonb) to authenticated;

-- Проведение заказа с привязкой продажи и наличной оплаты к текущей точке и открытой смене
create or replace function public.site_order_complete(p_id uuid, p_payments jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  o public.site_orders;
  st public.settings;
  it jsonb;
  f jsonb;
  v_items jsonb := '[]'::jsonb;
  v_sale uuid;
  v_point uuid;
  v_shift uuid;
  v_has_cash boolean := false;
begin
  if not public.has_role('owner', 'manager', 'seller') then
    raise exception 'Нет права';
  end if;

  select * into st from public.settings where id = 1;
  select * into o from public.site_orders where id = p_id for update;
  if o.id is null then
    raise exception 'Заказ не найден';
  end if;
  if o.status not in ('new', 'confirmed') then
    raise exception 'Заказ уже %', case o.status when 'done' then 'проведён' else 'отменён' end;
  end if;

  select coalesce(bool_or((x->>'method') = 'cash' and coalesce((x->>'amount')::numeric, 0) > 0), false)
  into v_has_cash
  from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x;

  -- Определяем точку проведения: точка сотрудника -> точка первого резервированного склада -> первая активная точка с открытой сменой
  select s.point_id into v_point from public.staff s where s.id = auth.uid();
  if v_point is null then
    select w.point_id into v_point
    from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) item,
         jsonb_array_elements(coalesce(item->'from', '[]'::jsonb)) fr
    join public.warehouses w on w.id = (fr->>'wh')::uuid
    where w.point_id is not null
    limit 1;
  end if;
  if v_point is null then
    select sh.point_id into v_point from public.shifts sh where sh.status = 'open' order by sh.opened_at desc limit 1;
  end if;
  v_shift := case when v_point is not null then public.current_shift(v_point) else null end;

  if v_has_cash and st.require_shift and v_shift is null then
    raise exception 'Для приёма наличных откройте кассовую смену';
  end if;

  for it in select * from jsonb_array_elements(o.items) loop
    if nullif(it->>'product_id', '') is null then
      v_items := v_items || jsonb_build_object(
        'product_id', null, 'name', it->>'name', 'kind', 'goods',
        'qty', (it->>'qty')::int, 'price', (it->>'price')::numeric, 'discount', 0
      );
      continue;
    end if;
    if coalesce((select sum((x->>'qty')::int) from jsonb_array_elements(coalesce(it->'from', '[]'::jsonb)) x), 0) < (it->>'qty')::int then
      raise exception 'Не весь товар зарезервирован: %', it->>'name';
    end if;
    if jsonb_array_length(coalesce(it->'from', '[]'::jsonb)) > 0 and (it->'from'->0->>'unit' is not null or it->>'unit_id' is not null) then
      for f in select * from jsonb_array_elements(it->'from') loop
        update public.units
        set status = 'in_stock'
        where id = coalesce(nullif(f->>'unit', ''), nullif(it->>'unit_id', ''))::uuid
          and status = 'reserved';
        v_items := v_items || jsonb_build_object(
          'product_id', it->>'product_id',
          'unit_id', coalesce(nullif(f->>'unit', ''), nullif(it->>'unit_id', '')),
          'qty', 1, 'price', (it->>'price')::numeric, 'discount', 0
        );
      end loop;
    else
      v_items := v_items || jsonb_build_object(
        'product_id', it->>'product_id', 'qty', (it->>'qty')::int,
        'price', (it->>'price')::numeric, 'discount', 0
      );
    end if;
  end loop;

  v_sale := public.create_sale(
    st.site_reserve_wh, o.customer_id, v_items, p_payments,
    coalesce(o.bonus_used, 0), null, 0, null,
    case when o.source = 'store' then 'store'::public.sale_channel else 'site'::public.sale_channel end
  );

  if v_point is not null or v_shift is not null then
    update public.sales
    set point_id = coalesce(point_id, v_point),
        shift_id = coalesce(shift_id, v_shift)
    where id = v_sale;
    if v_shift is not null then
      update public.cash_ops
      set shift_id = coalesce(shift_id, v_shift),
          point_id = coalesce(point_id, v_point)
      where ref = (select num from public.sales where id = v_sale);
    end if;
  end if;

  update public.site_orders
  set status = 'done', sale_id = v_sale, paid = true, updated_at = now()
  where id = p_id
  returning * into o;

  update public.tasks
  set status = 'done', done_at = now(), done_by = auth.uid()
  where auto_key = 'site_ord:' || p_id::text and status = 'open';

  if o.woo_id is not null or o.ext_id is not null then
    perform public.site_enqueue('order_status', jsonb_build_object(
      'id', coalesce(o.ext_id, o.woo_id::text),
      'ext_id', o.ext_id,
      'woo_id', o.woo_id,
      'num', o.num,
      'source', o.source,
      'status', 'completed',
      'crm_status', 'done',
      'paid', true
    ));
  end if;

  return v_sale;
end;
$$;

revoke all on function public.site_order_complete(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.site_order_complete(uuid, jsonb) to authenticated;

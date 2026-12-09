-- Исправление проведения заказов CRM (source = 'store') при включённом требовании кассовой смены (require_shift = true):
-- склад резерва settings.site_reserve_wh не привязан к точке (point_id IS NULL), поэтому create_sale вызывается
-- в режиме списания резерва ('site'), после чего продаже и кассовым операциям атомарно проставляются
-- проверенные v_point, v_shift и фактический канал продажи ('store' или 'site').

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
  v_chan public.sale_channel;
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

  -- Определяем точку проведения: точка сотрудника -> точка первого резервированного склада -> первая точка с открытой сменой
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
  v_chan := case when o.source = 'store' then 'store'::public.sale_channel else 'site'::public.sale_channel end;

  if v_chan = 'store' and v_point is not null and not public.can_work_at(v_point) then
    raise exception 'Вы не можете продавать с этой точки';
  end if;
  if (v_has_cash or v_chan = 'store') and st.require_shift and v_shift is null then
    raise exception 'Для проведения заказа откройте кассовую смену';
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
    'site'::public.sale_channel
  );

  update public.sales
  set point_id = coalesce(point_id, v_point),
      shift_id = coalesce(shift_id, v_shift),
      channel = v_chan
  where id = v_sale;

  if v_shift is not null or v_point is not null then
    update public.cash_ops
    set shift_id = coalesce(shift_id, v_shift),
        point_id = coalesce(point_id, v_point)
    where ref = (select num from public.sales where id = v_sale);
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

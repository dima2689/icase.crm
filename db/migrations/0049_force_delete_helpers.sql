-- 0049: принудительное удаление тестовых товаров и складов (только владелец)
-- delete_product_force: удаляет товар со всеми незавершёнными тестовыми данными.
--   Отказывает если есть проведённые продажи, возвраты или завершённые ремонты.
-- delete_warehouse_force: удаляет склад, предварительно обнуляя ссылки в черновиках.
--   Отказывает если есть ненулевой остаток, проведённые продажи или проведённые документы.

create or replace function public.delete_product_force(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text; v_qty int;
begin
  if has_role('owner') is not true then
    raise exception 'Принудительное удаление доступно только владельцу' using errcode='42501';
  end if;

  select name into strict v_name from products where id = p_id for update;

  -- Нельзя удалить если есть проведённые продажи
  if exists(select 1 from sale_items where product_id = p_id) then
    raise exception 'Товар участвует в продажах. Удаление невозможно' using errcode='23503';
  end if;

  -- Нельзя удалить если есть завершённые ремонты (запчасть использована)
  if exists(
    select 1 from repair_parts rp
    join repairs r on r.id = rp.repair_id
    where rp.product_id = p_id
      and r.status not in ('new','diag','work','wait','ready')
  ) then
    raise exception 'Товар использован в завершённых ремонтах. Удаление невозможно' using errcode='23503';
  end if;

  -- Нельзя удалить если есть ненулевой остаток
  select coalesce(sum(qty),0) into v_qty from stock where product_id = p_id;
  if v_qty <> 0 then
    raise exception 'Сначала переместите или спишите остатки (сейчас: %)', v_qty using errcode='23503';
  end if;

  -- Удаляем тестовые данные в обратном порядке зависимостей
  delete from preorders          where product_id = p_id and status in ('waiting','cancelled');
  delete from purchase_order_lines where product_id = p_id
    and po_id in (select id from purchase_orders where status in ('draft','cancelled'));
  delete from repair_parts       where product_id = p_id;
  delete from units              where product_id = p_id;
  delete from stock_doc_lines    where product_id = p_id
    and doc_id in (select id from stock_docs where status in ('draft','cancelled'));
  delete from stock_movements    where product_id = p_id;
  delete from stock              where product_id = p_id;

  -- Теперь FK чисты — удаляем товар
  begin
    delete from products where id = p_id;
  exception when foreign_key_violation then
    raise exception 'Товар связан с другими данными. Используйте архив' using errcode='23503';
  end;

  insert into audit_log(staff_id, action, ref, details)
    values(auth.uid(), 'Товар принудительно удалён', v_name, p_id::text);

exception when no_data_found then
  raise exception 'Товар не найден';
end $$;

revoke all on function public.delete_product_force(uuid) from public, anon;
grant execute on function public.delete_product_force(uuid) to authenticated;


create or replace function public.delete_warehouse_force(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text; v_qty int;
begin
  if has_role('owner') is not true then
    raise exception 'Принудительное удаление доступно только владельцу' using errcode='42501';
  end if;

  select name into strict v_name from warehouses where id = p_id for update;

  -- Нельзя удалить если есть ненулевой остаток
  select coalesce(sum(qty),0) into v_qty from stock where warehouse_id = p_id;
  if v_qty <> 0 then
    raise exception 'Сначала переместите остатки со склада (сейчас: %)', v_qty using errcode='23503';
  end if;

  -- Нельзя удалить если привязан к точке
  if exists(select 1 from points where cash_wh = p_id or service_wh = p_id) then
    raise exception 'Сначала смените склад в настройках точки' using errcode='23503';
  end if;

  -- Нельзя удалить если есть проведённые продажи
  if exists(select 1 from sales where warehouse_id = p_id) then
    raise exception 'На складе проводились продажи. Удаление невозможно' using errcode='23503';
  end if;

  -- Нельзя удалить если есть проведённые документы
  if exists(
    select 1 from stock_docs
    where (wh_from = p_id or wh_to = p_id) and status = 'posted'
  ) then
    raise exception 'Склад использован в проведённых документах. Удаление невозможно' using errcode='23503';
  end if;

  -- Убираем ссылки в черновиках/отменённых документах
  update stock_docs set wh_from = null
    where wh_from = p_id and status in ('draft','cancelled');
  update stock_docs set wh_to = null
    where wh_to = p_id and status in ('draft','cancelled');

  -- Убираем ссылку в настройках сайта
  update settings set
    site_warehouses = array_remove(site_warehouses, p_id),
    site_reserve_wh = case when site_reserve_wh = p_id then null else site_reserve_wh end;

  -- Убираем ссылки в заказах поставщикам (черновики)
  update purchase_orders set wh_id = null
    where wh_id = p_id and status in ('draft','cancelled');

  -- Удаляем движения и остатки
  delete from stock_movements where warehouse_id = p_id;
  delete from stock           where warehouse_id = p_id;

  begin
    delete from warehouses where id = p_id;
  exception when foreign_key_violation then
    raise exception 'Склад связан с данными. Используйте архив' using errcode='23503';
  end;

  insert into audit_log(staff_id, action, ref, details)
    values(auth.uid(), 'Склад принудительно удалён', v_name, p_id::text);

exception when no_data_found then
  raise exception 'Склад уже удалён';
end $$;

revoke all on function public.delete_warehouse_force(uuid) from public, anon;
grant execute on function public.delete_warehouse_force(uuid) to authenticated;

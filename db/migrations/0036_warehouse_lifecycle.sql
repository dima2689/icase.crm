-- Only the guarded RPC can remove a warehouse from the staff application.
drop policy w_dicts1_del on public.warehouses;
revoke delete on public.warehouses from authenticated;

-- The site's pool is an array, not a foreign key. Serialize both write paths
-- so a concurrent settings save cannot restore a deleted warehouse ID.
create function public.check_site_warehouse_ids() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare wh uuid;
begin
  for wh in select distinct unnest(new.site_warehouses) order by 1 loop
    perform 1 from warehouses where id=wh for key share;
    if not found then
      raise exception 'Склад сайта не найден. Обновите настройки' using errcode='23503';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.check_site_warehouse_ids() from public, anon, authenticated;
create trigger check_site_warehouse_ids before insert or update of site_warehouses on public.settings
for each row execute function public.check_site_warehouse_ids();

create function public.delete_warehouse(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare label text;
begin
  if has_role('owner','manager') is not true then
    raise exception 'Удалять склады может владелец или управляющий' using errcode='42501';
  end if;
  select name into strict label from warehouses where id=p_id for update;
  if exists(select from points where cash_wh=p_id or service_wh=p_id) then
    raise exception 'Сначала смените склад в настройках точки' using errcode='23503';
  end if;
  if exists(select from settings where p_id=any(site_warehouses) or site_reserve_wh=p_id) then
    raise exception 'Склад используется сайтом. Измените настройки сайта' using errcode='23503';
  end if;
  if exists(select from stock where warehouse_id=p_id and qty<>0) then
    raise exception 'Сначала переместите остатки со склада' using errcode='23503';
  end if;
  -- purchase_orders.wh_id has ON DELETE SET NULL. All other dependencies
  -- (including both sides of draft transfers) are restrictive foreign keys.
  if exists(select from purchase_orders where wh_id=p_id) then
    raise exception 'Склад указан в заказах поставщикам. Его можно отключить' using errcode='23503';
  end if;
  begin
    delete from warehouses where id=p_id;
  exception when foreign_key_violation then
    raise exception 'Со складом связаны документы или товары. Его можно отключить' using errcode='23503';
  end;
  insert into audit_log(staff_id,action,ref,details) values(auth.uid(),'Склад удалён',label,p_id::text);
exception when no_data_found then
  raise exception 'Склад уже удалён. Обновите список';
end $$;
revoke all on function public.delete_warehouse(uuid) from public, anon;
grant execute on function public.delete_warehouse(uuid) to authenticated;

create or replace function public.guard_service_assignment() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name='settings' then
    if exists(select 1 from points where service_wh=any(new.site_warehouses) or service_wh=new.site_reserve_wh) then
      raise exception 'Для сайта выберите склады магазина' using errcode='23514';
    end if;
    return new;
  end if;
  if tg_table_name='warehouses' then
    if exists(select 1 from points p where p.cash_wh=old.id and
        (not new.is_active or new.point_id is distinct from p.id)) then
      raise exception 'Сначала смените склад кассы в настройках точки' using errcode='23514';
    end if;
    if old.is_active and not new.is_active and exists(
      select 1 from stock where warehouse_id=old.id and qty<>0
    ) then
      raise exception 'Сначала переместите остатки со склада' using errcode='23514';
    end if;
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

create or replace function public.service_doc_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare dest uuid; source uuid; matched integer;
begin
  if new.status='cancelled' then return new; end if;
  if new.type in ('in','inventory','transfer') then dest:=new.wh_to; end if;
  if new.type in ('writeoff','supret','transfer') then source:=new.wh_from; end if;
  -- Recheck when posting old drafts. Lock in deterministic order until commit.
  if new.type='transfer' then
    if source=dest then
      raise exception 'Выберите разные склады для перемещения' using errcode='23514';
    end if;
    perform 1 from warehouses where id in (source,dest) and is_active order by id for share;
    get diagnostics matched = row_count;
    if matched<>2 then
      raise exception 'Для перемещения нужны два действующих склада' using errcode='23514';
    end if;
  end if;
  if not exists(select 1 from points where service_wh in (dest,source)) then return new; end if;
  if has_role('seller') then
    raise exception 'Документы сервиса оформляет сотрудник склада' using errcode='42501';
  end if;
  if (new.type in ('in','inventory','transfer') and dest is null)
    or (new.type in ('writeoff','supret','transfer') and source is null)
    or exists(select 1 from warehouses w left join points pt on pt.id=w.point_id
      where w.id in (dest,source) and (not w.is_active or pt.is_active=false)) then
    raise exception 'Проверьте склады и активность точек' using errcode='23514';
  end if;
  return new;
end $$;

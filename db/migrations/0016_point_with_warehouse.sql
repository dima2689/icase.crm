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
set search_path = public
as $$
declare
  warehouse_id uuid;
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

  update public.points set cash_wh = warehouse_id, service_wh = warehouse_id where id = p_id;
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

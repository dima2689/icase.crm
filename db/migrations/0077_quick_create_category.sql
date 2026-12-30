-- Fast, duplicate-safe category lookup/creation from Receiving & POS Quick Receive
-- for owner, manager, storekeeper, and seller (when sellerReceive is enabled).
create or replace function public.ensure_catalog_category(
  p_name text,
  p_is_device boolean default false,
  p_is_used boolean default false
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text := trim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
  v_row public.categories;
begin
  if auth.uid() is null or not (has_role('owner', 'manager', 'storekeeper') or seller_receive_on()) then
    raise exception 'Нет прав на создание категории' using errcode = '42501';
  end if;

  if char_length(v_name) not between 1 and 80
     or lower(v_name) in ('все', 'все категории', 'без категории') then
    raise exception 'Укажите корректное название категории (1–80 символов)' using errcode = '23514';
  end if;

  select c.* into v_row
  from public.categories c
  where c.parent_id is null and lower(trim(c.name)) = lower(v_name)
  order by c.id
  limit 1;

  if not found then
    select c.* into v_row
    from public.categories c
    where lower(trim(c.name)) = lower(v_name)
    order by c.id
    limit 1;
  end if;

  if not found then
    begin
      insert into public.categories(name, parent_id, is_device, is_used)
      values (v_name, null, coalesce(p_is_device, false), coalesce(p_is_used, false))
      returning * into v_row;
    exception when unique_violation then
      select c.* into v_row
      from public.categories c
      where lower(trim(c.name)) = lower(v_name)
      order by c.id
      limit 1;
    end;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'name', v_row.name,
    'parent_id', v_row.parent_id,
    'is_device', v_row.is_device,
    'is_used', v_row.is_used
  );
end $$;

revoke all on function public.ensure_catalog_category(text, boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ensure_catalog_category(text, boolean, boolean) to authenticated;

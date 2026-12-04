create or replace function public.pos_opening_search_exact(p_query text, p_point uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with target as (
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
  ), units_found as (
    select u.id as unit_id, u.status, u.warehouse_id, w.name as warehouse_name,
      coalesce(u.warehouse_id = t.id, false) as local,
      p.id, case when not p.is_archived then p.name end as name,
      coalesce(u.price, p.price) as price
    from public.units u
    cross join target t
    left join public.products p on p.id = u.product_id
    left join public.warehouses w on w.id = u.warehouse_id
    where nullif(btrim(p_query), '') is not null and (
      u.imei = btrim(p_query) or u.imei2 = btrim(p_query) or upper(u.serial_no) = upper(btrim(p_query))
    )
    limit 2
  )
  select case
    when not exists (select 1 from target) then null
    when (select count(*) from units_found) > 1
      then jsonb_build_array(jsonb_build_object('ambiguous', true))
    when exists (select 1 from units_found)
      then (select jsonb_agg(to_jsonb(r) || case when r.name is null then jsonb_build_object('price', null) else '{}'::jsonb end) from units_found r)
    else public.pos_opening_search(p_query, p_point)
  end;
$$;

revoke execute on function public.pos_opening_search_exact(text, uuid) from public, anon, service_role;
grant execute on function public.pos_opening_search_exact(text, uuid) to authenticated;

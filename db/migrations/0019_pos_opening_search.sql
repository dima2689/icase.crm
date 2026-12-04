create or replace function public.pos_opening_search(p_query text, p_point uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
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
    where not p.is_archived and exists (select 1 from words) and not exists (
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

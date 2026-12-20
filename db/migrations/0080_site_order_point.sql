-- Only newly imported orders. The site settings select stock sources, not a
-- default store. A shared reserve cannot identify a point on its own.
alter table public.site_orders add column if not exists route_blocked boolean not null default false;

do $$
declare
  body text;
  anchor text;
  guard text := $guard$if o.route_blocked then
    raise exception 'Сначала проверьте привязку складов сайта к точке. Резерв не создан.' using errcode='23514';
  end if;
  $guard$;
begin
  body:=pg_get_functiondef('public.site_order_upsert(jsonb)'::regprocedure);
  if position('v_route_issue text' in body)=0 then
    if position('payment_review or v_review' in body)=0 then raise exception 'Apply 0079 before 0080'; end if;
    body:=replace(body,'v_num_base text;', 'v_num_base text;
v_order_point uuid;
v_route_issue text;');
    anchor:='v_num_base :=';
    body:=replace(body,anchor,$route$
-- The existing-order branch has already returned under its original lock.
if not st.site_orders then
  v_route_issue := 'Приём заказов отключён.';
elsif cardinality(st.site_warehouses)=0 then
  v_route_issue := 'Не выбраны склады сайта.';
else
  select case when count(distinct pt.id)=1 and bool_and(pt.id is not null)
              then (array_agg(pt.id))[1] end
    into v_order_point
    from unnest(st.site_warehouses) selected(id)
    left join public.warehouses wh on wh.id=selected.id and public.retail_warehouse(wh.id)
    left join public.points pt on pt.id=wh.point_id and pt.is_active;
  if v_order_point is null then
    v_route_issue := 'Склады сайта не относятся к одной активной точке.';
  elsif not exists(select from public.warehouses wh where wh.id=st.site_reserve_wh
                   and wh.is_active and (wh.point_id is null or wh.point_id=v_order_point)
                   and not (wh.id=any(st.site_warehouses))) then
    v_route_issue := 'Склад резерва недоступен для выбранной точки.';
    v_order_point := null;
  end if;
end if;
if v_route_issue is not null then
  probs := array[v_route_issue || ' Резерв не создан. Управляющему нужно проверить настройки сайта.'];
end if;
$route$||anchor);
    body:=replace(body,'if r.o_product is null then prob :=',
      'if v_route_issue is not null then null;
elsif r.o_product is null then prob :=');
    body:=replace(body,'insert into public.site_orders( source, ext_id,',
      'insert into public.site_orders( point_id, route_blocked, source, ext_id,');
    body:=replace(body,'values ( v_source, v_ext_id, v_woo_id,',
      'values ( v_order_point, v_route_issue is not null, v_source, v_ext_id, v_woo_id,');
    if position('v_route_issue text' in body)=0 or position('into v_order_point' in body)=0
      or position('v_route_issue is not null then null;' in body)=0
      or position('point_id, route_blocked, source' in body)=0
      or position('values ( v_order_point, v_route_issue' in body)=0 then
      raise exception 'Unexpected site_order_upsert definition';
    end if;
    execute body;
  end if;

  -- Stale clients must not create a sale or reserve from an unresolved order.
  body:=pg_get_functiondef('public.site_order_complete(uuid,jsonb)'::regprocedure);
  anchor:=$a$if (o.source <> 'store' and o.paid) or o.payment_review then$a$;
  if position('if o.route_blocked' in body)=0 then
    if position(anchor in body)=0 then raise exception 'Unexpected site_order_complete definition'; end if;
    execute replace(body,anchor,guard||anchor);
  end if;
  body:=pg_get_functiondef('public.crm_order_save(jsonb)'::regprocedure);
  anchor:='v_num := o.num;';
  if position('if o.route_blocked' in body)=0 then
    if position(anchor in body)=0 then raise exception 'Unexpected crm_order_save definition'; end if;
    execute replace(body,anchor,guard||anchor);
  end if;
  body:=pg_get_functiondef('public.site_order_confirm(uuid)'::regprocedure);
  anchor:=$a$update public.site_orders set status = 'confirmed'$a$;
  if position('if o.route_blocked' in body)=0 then
    if position(anchor in body)=0 then raise exception 'Unexpected site_order_confirm definition'; end if;
    execute replace(body,anchor,'select * into o from public.site_orders where id=p_id for update;
'||guard||anchor);
  end if;
end $$;

-- Keep the reservation identity on the order. Never reassign a warehouse.
alter table public.site_orders add column if not exists reserve_wh_at_import uuid,
  add column if not exists reserve_point_at_import uuid;

-- Called under the order lock. A cancellation can return a known shared hold
-- to its original source. Selling from a shared hold is not allowed.
create or replace function public.check_site_hold(o public.site_orders, issuing boolean)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  it jsonb;
  part jsonb;
  uid uuid;
  held integer;
  serial boolean;
  seen uuid[]:='{}';
  msg constant text:='Резерв не подтверждён для этой точки. Не принимайте оплату. Управляющему нужно сверить номер заказа, склад и экземпляр.';
begin
  if has_role('seller','master') and (o.point_id is null or o.point_id is distinct from my_point()) then
    raise insufficient_privilege using message='Нет доступа к точке заказа';
  end if;
  if o.point_id is null or o.reserve_wh_at_import is null
     or (issuing and o.reserve_point_at_import is distinct from o.point_id)
     or (o.reserve_point_at_import is not null and o.reserve_point_at_import<>o.point_id) then
    raise exception '%',msg using errcode='23514';
  end if;
  perform 1 from settings s join warehouses w on w.id=s.site_reserve_wh
    join points p on p.id=o.point_id
    where s.id=1 and w.id=o.reserve_wh_at_import and w.is_active and p.is_active
      and w.point_id is not distinct from o.reserve_point_at_import
    for share of s,w,p;
  if not found then raise exception '%',msg using errcode='23514'; end if;
  for it in select value from jsonb_array_elements(o.items) loop
    held:=0;
    select track_serial into serial from products where id=(it->>'product_id')::uuid;
    for part in select value from jsonb_array_elements(it->'from') loop
      perform 1 from warehouses w where w.id=(part->>'wh')::uuid and w.point_id=o.point_id
        and w.is_active and w.id<>o.reserve_wh_at_import for share;
      if not found or coalesce((part->>'qty')::int,0)<1 or serial is null then
        raise exception '%',msg using errcode='23514';
      end if;
      held:=held+(part->>'qty')::int;
      uid:=coalesce(part->>'unit',it->>'unit_id')::uuid;
      if serial or uid is not null then
        perform 1 from units u where u.id=uid and u.product_id=(it->>'product_id')::uuid
          and u.warehouse_id=o.reserve_wh_at_import and u.status='reserved' and u.last_ref=o.num
          and (it->>'unit_id' is null or u.id=(it->>'unit_id')::uuid) for update;
        if not found or not serial or uid=any(seen) or (part->>'qty')::int<>1 then
          raise exception '%',msg using errcode='23514';
        end if;
        seen:=array_append(seen,uid);
      end if;
    end loop;
    if issuing and (held=0 or held is distinct from (it->>'qty')::int) then
      raise exception '%',msg using errcode='23514';
    end if;
  end loop;
end $$;
revoke all on function public.check_site_hold(public.site_orders,boolean) from public,anon,authenticated,service_role;

do $$
declare
  body text;
  anchor text;
begin
  body:=pg_get_functiondef('public.site_order_upsert(jsonb)'::regprocedure);
  if position('reserve_wh_at_import' in body)=0 then
    body:=replace(body,'v_route_issue text;', 'v_route_issue text;
v_reserve_point uuid;');
    body:=replace(body,'if v_route_issue is not null then
  probs :=', 'if v_order_point is not null then
  select point_id into v_reserve_point from public.warehouses where id=st.site_reserve_wh and is_active for share;
  if not found or (v_reserve_point is not null and v_reserve_point<>v_order_point) then
    raise exception ''Изменилась точка резерва. Повторите импорт.'' using errcode=''40001'';
  end if;
end if;
if v_route_issue is not null then
  probs :=');
    body:=replace(body,'point_id, route_blocked, source','reserve_wh_at_import, reserve_point_at_import, point_id, route_blocked, source');
    body:=replace(body,'values ( v_order_point,','values ( st.site_reserve_wh, v_reserve_point, v_order_point,');
    if position('into v_reserve_point' in body)=0 or position('reserve_wh_at_import' in body)=0
       or position('v_reserve_point, v_order_point' in body)=0 then raise exception 'Apply 0080 before 0081'; end if;
    execute body;
  end if;
  body:=pg_get_functiondef('public.site_order_complete(uuid,jsonb)'::regprocedure);
  anchor:='select s.point_id into v_point from public.staff s where s.id = auth.uid();';
  if position('check_site_hold' in body)=0 then
    if position(anchor in body)=0 then raise exception 'Unexpected checkout'; end if;
    execute replace(body,anchor,$check$if o.source<>'store' or o.ext_id is not null then
    perform public.check_site_hold(o,true);
    st.site_reserve_wh:=o.reserve_wh_at_import;
    v_point:=o.point_id;
  else
    $check$||anchor||'
  end if;');
  end if;
  body:=pg_get_functiondef('public.site_order_release(uuid,text)'::regprocedure);
  anchor:='for it in select * from jsonb_array_elements(o.items) loop';
  if position('check_site_hold' in body)=0 then
    if position(anchor in body)=0 then raise exception 'Unexpected release'; end if;
    execute replace(body,anchor,$check$if (o.source<>'store' or o.ext_id is not null) and not o.route_blocked and not o.paid and not o.payment_review then
  perform public.check_site_hold(o,false);
  st.site_reserve_wh:=o.reserve_wh_at_import;
end if;
$check$||anchor);
  end if;
  -- Edits release and rebuild holds. Validate both sides in one transaction.
  body:=pg_get_functiondef('public.crm_order_save(jsonb)'::regprocedure);
  if position('check_site_hold' in body)=0 then
    anchor:='v_num := o.num;';
    if position(anchor in body)=0 or position('where id = o.id;' in body)=0 then
      raise exception 'Unexpected order editor';
    end if;
    body:=replace(body,anchor,$check$if (o.source<>'store' or o.ext_id is not null) and not o.paid and not o.payment_review then
      perform public.check_site_hold(o,true);
      st.site_reserve_wh:=o.reserve_wh_at_import;
    end if;
    $check$||anchor);
    execute replace(body,'where id = o.id;',$check$where id = o.id returning * into o;
    if (o.source<>'store' or o.ext_id is not null) and not o.paid and not o.payment_review then
      perform public.check_site_hold(o,true);
    end if;$check$);
  end if;
end $$;

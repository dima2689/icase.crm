-- Lock first so two operators cannot register two deposits for one request.
create function public.inquiry_preorder_create(p_id uuid,p jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare q site_inquiries; oid uuid; target uuid;
begin
  if auth.uid() is null or has_role('owner','manager','seller') is not true then
    raise exception 'Нет права оформлять предзаказы';
  end if;
  select * into q from site_inquiries where id=p_id and can_work_at(point_id) for update;
  if not found or q.kind not in ('preorder','waitlist','callback') then
    raise exception 'Заявка недоступна для предзаказа';
  end if;
  if q.preorder_id is not null then
    if not exists(select from preorders where id=q.preorder_id and can_work_at(point_id)) then
      raise exception 'Нет доступа к предзаказу';
    end if;
    return q.preorder_id;
  end if;
  if q.status not in ('new','in_progress') then raise exception 'Заявка уже закрыта'; end if;
  target:=coalesce(q.point_id,nullif(p->>'point_id','')::uuid,my_point());
  if target is null or can_work_at(target) is not true then raise exception 'Выберите точку'; end if;
  if coalesce((p->>'price')::numeric,0)<=0 or (p->>'deposit')::numeric<0 then
    raise exception 'Проверьте цену и предоплату';
  end if;
  p:=p||jsonb_build_object('point_id',target,'customer_id',coalesce(q.customer_id,(p->>'customer_id')::uuid));
  if p ? 'device_name' then
    oid:=preorder_manual_create(p);
  else
    if not exists(select from products where id=(p->>'product_id')::uuid and not is_archived and shop_merchandise(id)) then
      raise exception 'Выберите товар из каталога';
    end if;
    oid:=preorder_create(p);
  end if;
  perform site_inquiry_update(q.id,'converted',(p->>'price')::numeric,'Оформлен предзаказ',null,oid);
  return oid;
end $$;
revoke all on function public.inquiry_preorder_create(uuid,jsonb) from public,anon,service_role;
grant execute on function public.inquiry_preorder_create(uuid,jsonb) to authenticated;

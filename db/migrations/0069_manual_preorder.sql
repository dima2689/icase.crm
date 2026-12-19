-- A manual device and its preorder commit together. Keep ordinary checkout rules.
create function public.preorder_manual_create(p jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  label_text text:=btrim(regexp_replace(p->>'device_name','[[:space:]]+',' ','g'));
  pid uuid;
  match_ids uuid[];
begin
  if auth.uid() is null or has_role('owner','manager','seller') is not true
     or can_work_at(coalesce(nullif(p->>'point_id','')::uuid,my_point())) is not true then
    raise exception 'Нет права принимать предзаказы на этой точке';
  end if;
  if coalesce(length(label_text),0) not between 1 and 180 then
    raise exception 'Укажите название устройства до 180 символов';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(lower(label_text),69));
  select array_agg(id) into match_ids from products
    where not is_archived and condition='Новый'
      and lower(btrim(regexp_replace(name,'[[:space:]]+',' ','g')))=lower(label_text);
  pid:=match_ids[1];
  if pid is null then
    perform set_config('icase.approval_rpc','1',true);
    insert into products(name,condition,track_serial,price,on_site,on_avito)
      values(label_text,'Новый',true,(p->>'price')::numeric,false,false) returning id into pid;
    perform set_config('icase.approval_rpc','',true);
  elsif cardinality(match_ids)>1 or not shop_merchandise(pid)
        or not exists(select from products where id=pid and track_serial) then
    raise exception 'Такое название уже есть. Выберите товар из базы или уточните модель';
  end if;
  return preorder_create(p||jsonb_build_object('product_id',pid));
end $$;
revoke all on function public.preorder_manual_create(jsonb) from public,anon,service_role;
grant execute on function public.preorder_manual_create(jsonb) to authenticated;

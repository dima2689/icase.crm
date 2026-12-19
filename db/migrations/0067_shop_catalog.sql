-- Keep the web reserve under the order pipeline, including for older clients.
create function public.guard_shop_receipt() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if exists(select from points where single_shop)
    and exists(select from settings where id=1 and site_reserve_wh in(new.wh_to,new.wh_from)) then
    raise exception 'Резерв сайта меняется только через заказы сайта' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_shop_receipt() from public,anon,authenticated,service_role;
create trigger shop_receipt before insert or update of wh_from,wh_to,status on public.stock_docs
  for each row when (new.status in ('posted','draft')) execute function public.guard_shop_receipt();

-- Also covers the legacy editor and batch actions. Existing flags are preserved.
create function public.guard_shop_publication() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select from points where single_shop) then return new; end if;
  if tg_op='UPDATE' and old.on_site=new.on_site then return new; end if;
  if auth.uid() is not null and not has_role('owner','manager','storekeeper') then
    raise insufficient_privilege using message='Нет права управлять витриной';
  end if;
  if new.is_archived or not shop_merchandise(new.id) then
    raise exception 'Запчасть или архивный товар нельзя разместить на сайте' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_shop_publication() from public,anon,authenticated,service_role;
create trigger shop_publication_check before insert or update of on_site on public.products
  for each row when (new.on_site) execute function public.guard_shop_publication();

-- Null means read-only. Report the actual feed, separately from transport status.
create function public.shop_publication(p_product uuid,p_enabled boolean default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare p products; state text; visible boolean; available bigint;
begin
  if has_role('owner','manager','storekeeper') is not true or not exists(select from points where single_shop)
    then raise insufficient_privilege using message='Нет права управлять витриной'; end if;
  if p_enabled is not null then
    update products set on_site=p_enabled where id=p_product and on_site is distinct from p_enabled;
    if found then
      insert into audit_log(staff_id,action,ref,details) values(auth.uid(),
        case when p_enabled then 'Добавлено на витрину' else 'Снято с витрины' end,p_product::text,'Выбор публикации');
    end if;
  end if;
  select * into strict p from products where id=p_product;
  select coalesce(bool_or((i->>'visible')::boolean),false),coalesce(sum((i->>'qty')::int),0)
    into visible,available from jsonb_array_elements(site_feed(array[p_product])) i;
  select status into state from integration_jobs where target='woocommerce' and action='sync_product'
    and payload=jsonb_build_object('product_id',p_product) order by id desc limit 1;
  return jsonb_build_object('selected',p.on_site,'visible',visible,'qty',available,'queue',state,
    'eligible',not p.is_archived and shop_merchandise(p_product));
end $$;
revoke all on function public.shop_publication(uuid,boolean) from public,anon,service_role;
grant execute on function public.shop_publication(uuid,boolean) to authenticated;

-- A delivery owns a bounded batch. New changes must not be coalesced with
-- already read data, and an expired worker cannot complete a later attempt.
alter table public.integration_jobs add column delivery uuid, add column leased_until timestamptz;
create or replace function public.site_enqueue(p_action text,p_payload jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select from integration_jobs where target='woocommerce' and status='pending'
      and action=p_action and payload=p_payload and delivery is null for update) then
    insert into integration_jobs(target,action,payload) values('woocommerce',p_action,p_payload);
  end if;
end $$;

create or replace function public.site_jobs_take(p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare token uuid:=gen_random_uuid(); batch jsonb;
begin
  if not pg_try_advisory_xact_lock(197,1) or exists(select from integration_jobs
      where target='woocommerce' and status='pending' and leased_until>now()) then return '[]'; end if;
  with selected as (
    select id from integration_jobs where target='woocommerce' and status='pending'
    order by id limit greatest(1,least(p_limit,100)) for update
  ), claimed as (
    update integration_jobs i set attempts=attempts+1,delivery=token,leased_until=now()+interval '5 minutes'
    from selected s where i.id=s.id returning i.id,i.action,i.payload,i.attempts,i.delivery
  ) select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') into batch from claimed c;
  return batch;
end $$;

create function public.site_jobs_ack(p_delivery uuid,p_done bigint[],p_failed jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare f jsonb;
begin
  update integration_jobs set status='done',done_at=now(),last_error=null,delivery=null,leased_until=null
    where target='woocommerce' and status='pending' and delivery=p_delivery and id=any(p_done);
  for f in select * from jsonb_array_elements(p_failed) loop
    update integration_jobs set last_error=left(f->>'error',300),delivery=null,leased_until=null,
      status=case when attempts>=5 then 'error' else 'pending' end
      where target='woocommerce' and status='pending' and delivery=p_delivery and id=(f->>'id')::bigint;
  end loop;
end $$;
revoke all on function public.site_jobs_ack(uuid,bigint[],jsonb) from public,anon,authenticated;
grant execute on function public.site_jobs_ack(uuid,bigint[],jsonb) to service_role;
revoke execute on function public.site_jobs_finish(bigint[],jsonb) from service_role;

create function public.shop_queue_balance() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare pid uuid:=coalesce(new.product_id,old.product_id);
begin
  if tg_op='UPDATE' and old.qty=new.qty then return null; end if;
  if exists(select from products where id=pid and (on_site or woo_id is not null)) then
    perform site_enqueue('sync_product',jsonb_build_object('product_id',pid));
  end if;
  return null;
end $$;
revoke all on function public.shop_queue_balance() from public,anon,authenticated;
create trigger shop_queue_balance after insert or update of qty or delete on public.stock
  for each row execute function public.shop_queue_balance();

create function public.shop_queue_catalog() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare pid uuid;
begin
  if new.site_sync and (not old.site_sync or old.site_warehouses is distinct from new.site_warehouses
      or old.site_hook_url is distinct from new.site_hook_url or old.site_mode is distinct from new.site_mode) then
    for pid in select id from products where on_site or woo_id is not null order by id loop
      perform site_enqueue('sync_product',jsonb_build_object('product_id',pid));
    end loop;
  end if;
  return null;
end $$;
revoke all on function public.shop_queue_catalog() from public,anon,authenticated;
create trigger shop_queue_catalog after update of site_sync,site_warehouses,site_hook_url,site_mode on public.settings
  for each row execute function public.shop_queue_catalog();

-- Serialize deliveries before the existing lookup, including CMS retries.
do $$
declare src text:=pg_get_functiondef('public.site_order_upsert(jsonb)'::regprocedure);
  anchor text:='if v_source = ''woocommerce'' and v_ext_id';
begin
  if position(anchor in src)=0 then raise exception 'Unexpected site_order_upsert'; end if;
  execute replace(src,anchor,$lock$
    if v_ext_id is null then raise exception 'Нужен номер заказа сайта'; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_source||':'||v_ext_id,197));
    $lock$||anchor);
end $$;

-- Online checkout is all or nothing. Imported external orders continue to
-- record shortages for review. Both use the same inventory movement RPC.
alter table public.site_orders add column checkout_cart jsonb;
create function public.site_checkout(p jsonb, p_cart jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  src text:=p->>'source'; ext text:=trim(p->>'ext_id'); o site_orders;
  line jsonb; resolved record; entry jsonb; n integer; amount numeric(12,2):=0;
  lines jsonb:='[]'; new_id uuid;
begin
  if src is null or src not in ('site','store') or coalesce(ext,'')='' or length(ext)>150
    or jsonb_typeof(p_cart) is distinct from 'array' or jsonb_array_length(p_cart) not between 1 and 100
    or not exists(select from settings where id=1 and site_orders) then
    raise exception 'Корзина недоступна'; end if;
  perform pg_advisory_xact_lock(hashtextextended(src||':'||ext,197));
  select * into o from site_orders where source=src and ext_id=ext for update;
  if found then
    if o.checkout_cart is distinct from p_cart or o.phone is distinct from
      right(regexp_replace(p#>>'{billing,phone}','[^0-9]','','g'),10) then
      raise exception 'Номер заказа уже использован'; end if;
  else
    for line in select value from jsonb_array_elements(p_cart) loop
      if coalesce(line->>'qty','') !~ '^[1-9][0-9]{0,5}$' then raise exception 'Проверьте количество'; end if;
      n:=(line->>'qty')::integer;
      select * into resolved from site_resolve_item(null,line->>'sku',nullif(line->>'product_id','')::uuid,nullif(line->>'unit_id','')::uuid);
      if resolved.o_product is null then raise exception 'Товар недоступен'; end if;
      perform 1 from products where id=resolved.o_product for no key update;
      select i into entry from jsonb_array_elements(site_feed(array[resolved.o_product])) i
        where (i->>'visible')::boolean and (i->>'crm_id')::uuid=coalesce(resolved.o_unit,resolved.o_product);
      if entry is null or (entry->>'qty')::int<n or (entry->>'price')::numeric<=0
        or (nullif(line->>'sku','') is not null and line->>'sku'<>entry->>'sku')
        or (line->>'unit_id' is not null and line->>'unit_id'<>entry->>'crm_id')
        or (line->>'product_id' is not null and line->>'product_id' not in (entry->>'product_id',entry->>'crm_id'))
        then raise exception 'Товар недоступен в нужном количестве'; end if;
      if line->>'price' is not null and (line->>'price')::numeric<>(entry->>'price')::numeric then
        raise exception 'Цена изменилась. Обновите корзину'; end if;
      amount:=amount+n*(entry->>'price')::numeric;
      lines:=lines||jsonb_build_object('id',jsonb_array_length(lines)+1,'crm_product_id',resolved.o_product,
        'crm_unit_id',resolved.o_unit,'quantity',n,'total',n*(entry->>'price')::numeric,'name',entry->>'name','sku',entry->>'sku');
    end loop;
    new_id:=site_order_upsert(p||jsonb_build_object('ext_id',ext,'line_items',lines,'total',amount,'status','pending','paid',false));
    update site_orders set checkout_cart=p_cart where id=new_id returning * into strict o;
    if o.problems is not null then raise exception 'Товар недоступен в нужном количестве'; end if;
  end if;
  return jsonb_build_object('ok',true,'crm_order',o.id,'num',o.num,'status',o.status,'paid',o.paid,'total',o.total);
end $$;
revoke all on function public.site_checkout(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.site_checkout(jsonb,jsonb) to service_role;

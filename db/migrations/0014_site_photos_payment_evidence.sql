-- Gallery saves use a compare-and-set. No file is deleted when an image is
-- removed from the catalogue; consumers may still have the previous version.
create or replace function public.site_set_product_photos(p_id uuid,p_previous text[],p_photos text[])
returns text language plpgsql security invoker set search_path = public, pg_catalog as $$
declare u text; storage_key text;
begin
  if not public.has_role('owner','manager','storekeeper') then
    raise exception 'Нет права менять фото товара' using errcode='42501';
  end if;
  if p_previous is null or p_photos is null or cardinality(p_photos)>8
     or array_position(p_photos,null) is not null
     or (select count(distinct value) from unnest(p_photos) as v(value))<>cardinality(p_photos) then
    raise exception 'Фото должны быть уникальными, не больше восьми';
  end if;
  foreach u in array p_photos loop
    if u=any(p_previous) then continue; end if;
    if length(u)>700 then raise exception 'Некорректная ссылка на фото'; end if;
    storage_key := substring(u from '^(?:https://[^/@?#]+|http://(?:localhost|127\.0\.0\.1)(?::[0-9]+)?)/storage/v1/object/public/product-photos/([0-9a-f-]+/[0-9a-f-]+\.jpg)$');
    if storage_key is null or split_part(storage_key,'/',1)<>p_id::text or not exists
      (select 1 from storage.objects where bucket_id='product-photos' and name=storage_key) then
      raise exception 'Фото должно быть загружено для этого товара';
    end if;
  end loop;
  update public.products set photos=p_photos, updated_at=now() where id=p_id and photos=p_previous;
  if found or exists(select 1 from public.products where id=p_id and photos=p_photos) then return 'saved'; end if;
  return 'conflict';
end $$;
revoke all on function public.site_set_product_photos(uuid,text[],text[]) from public,anon,authenticated,service_role;
grant execute on function public.site_set_product_photos(uuid,text[],text[]) to authenticated;

-- An inactive order can be observed before the original create webhook.
-- Keep only Woo ID, source revision and terminal state; no customer data.
create table public.site_woo_order_observations (
  woo_id bigint primary key,
  modified_at timestamptz,
  terminal boolean not null
);
alter table public.site_woo_order_observations enable row level security;
revoke all on public.site_woo_order_observations from public, anon, authenticated, service_role;

-- Site-originated terminal events release stock without sending a status
-- back to the source. A cancellation initiated in CRM still goes to the site.
create or replace function public.site_order_release_internal(p_id uuid, p_reason text, p_report_to_site boolean) returns void language plpgsql security definer set search_path = public as $$
declare o site_orders; st settings; it jsonb; f jsonb;
begin
  select * into st from settings where id = 1;
  select * into o from site_orders where id = p_id for update;
  if o.status not in ('new','confirmed') then raise exception 'Заказ уже %', case o.status when 'done' then 'проведён' else 'отменён' end; end if;
  for it in select * from jsonb_array_elements(o.items) loop
    for f in select * from jsonb_array_elements(coalesce(it->'from','[]')) loop
      insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values ((it->>'product_id')::uuid,st.site_reserve_wh,'transfer_out',-(f->>'qty')::int,o.num,'Снятие резерва');
      insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values ((it->>'product_id')::uuid,(f->>'wh')::uuid,'transfer_in',(f->>'qty')::int,o.num,'Снятие резерва');
      if coalesce(f->>'unit', it->>'unit_id') is not null then
        update units set status = 'in_stock', warehouse_id = (f->>'wh')::uuid, last_ref = o.num where id = coalesce(f->>'unit', it->>'unit_id')::uuid and status = 'reserved';
      end if;
    end loop;
  end loop;
  update site_orders set status = 'cancelled', note = concat_ws(' · ', note, p_reason), updated_at = now() where id = p_id;
  if p_report_to_site AND o.woo_id is not null then perform site_enqueue('order_status', jsonb_build_object('woo_id',o.woo_id,'status','cancelled')); end if;
end $$;
revoke all on function public.site_order_release_internal(uuid,text,boolean) from public, anon, authenticated, service_role;

create or replace function public.site_order_release(p_id uuid, p_reason text default null)
returns void language sql security definer set search_path = public, pg_catalog as $$
  select public.site_order_release_internal(p_id,p_reason,true)
$$;

-- An open reserve cannot be moved just by changing a warehouse setting.
-- Intake locks the same settings row until its stock movements are committed.
create or replace function public.site_protect_open_reserve()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $guard$
begin
  if new.site_reserve_wh is distinct from old.site_reserve_wh and exists (
    select from public.site_orders o cross join lateral jsonb_array_elements(o.items) item
    where o.status in ('new','confirmed')
      and jsonb_typeof(item->'from')='array'
      and item->'from' <> '[]'::jsonb
  ) then
    raise exception 'Нельзя менять склад резерва, пока есть открытые заказы с зарезервированным товаром' using errcode='23514';
  end if;
  return new;
end;
$guard$;
revoke all on function public.site_protect_open_reserve() from public, anon, authenticated, service_role;
create trigger trg_site_protect_open_reserve before update of site_reserve_wh on public.settings
for each row execute function public.site_protect_open_reserve();

-- A later Woo event is not permission to rewrite a basket already reserved
-- in CRM. Retain the reserve and block confirmation and sale while Woo differs.
alter table public.site_orders add column woo_review boolean not null default false;
-- The installation has one independent storefront. Its stable opaque ID is
-- independent of Woo; never infer or rekey historical rows.
alter table public.site_orders add column web_external_id text unique
  check (web_external_id is null or
    (woo_id is null and web_external_id ~ '^[A-Za-z0-9._:-]{1,80}$'));

-- An order being packed (Woo processing) is not a payment receipt.
create or replace function site_order_upsert(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare st settings; o site_orders; v_id uuid; li jsonb; items jsonb := '[]'; r record; need int; take int; w record; fr jsonb; prob text;
        v_phone text; v_cust uuid; v_paid boolean := coalesce(p->'icase_payment_confirmed' = 'true'::jsonb, false); v_wst text := p->>'status'; v_num text; it jsonb; probs text[] := '{}'; u units;
        v_is_woo boolean := coalesce(p->'icase_woo_event' = 'true'::jsonb, false);
        v_modified timestamptz; observed site_woo_order_observations; v_woo_id bigint;
        v_web_id text := p->>'icase_web_external_id';
        v_changed boolean := false;
        v_terminal boolean := coalesce(v_wst in ('cancelled','refunded','failed','trash'), false);
begin
  if v_web_id is not null then
    if v_is_woo or v_web_id !~ '^[A-Za-z0-9._:-]{1,80}$' then
      raise exception 'Некорректный источник или ID заказа сайта' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('icase-web-order:'||v_web_id,0));
  else
    v_woo_id := (p->>'id')::bigint;
    if coalesce(v_woo_id,0)<=0 then raise exception 'Нужен ID заказа с сайта'; end if;
    perform pg_advisory_xact_lock(hashtextextended('icase-site-order:'||v_woo_id::text,0));
  end if;
  select * into st from settings where id = 1 for share;
  if not found or not st.site_orders then raise exception 'Приём заказов выключен в CRM'; end if;
  if v_web_id is not null then
    select * into o from site_orders where web_external_id = v_web_id for update;
  else
    select * into o from site_orders where woo_id = v_woo_id for update;
  end if;
  if v_is_woo then
    if v_wst = 'checkout-draft' then return o.id; end if;
    v_modified := (p->>'icase_source_modified_at')::timestamptz;
    if not v_terminal and o.status in ('new','confirmed') then
      -- Compare the cart, not the incoming order of rows, Woo status or labels.
      -- Quantity and unit price use the same convention as the original reserve.
      v_changed := o.total is distinct from (p->>'total')::numeric or exists (
        with existing as (
          select cart_line.value->>'woo_line' as line, coalesce(cart_line.value->>'sku','') as sku,
            (cart_line.value->>'qty')::int as qty, (cart_line.value->>'price')::numeric as price
          from jsonb_array_elements(o.items) as cart_line(value)
        ), incoming as (
          select cart_line.value->>'id' as line, coalesce(cart_line.value->>'sku','') as sku,
            (cart_line.value->>'quantity')::int as qty,
            round(coalesce((cart_line.value->>'total')::numeric,0) / greatest((cart_line.value->>'quantity')::int,1),2) as price
          from jsonb_array_elements(p->'line_items') as cart_line(value)
        )
        (select * from existing except all select * from incoming)
        union all
        (select * from incoming except all select * from existing)
      );
    end if;
    select * into observed from site_woo_order_observations where woo_id = v_woo_id;
    if found then
      if (observed.modified_at is not null and (v_modified is null or v_modified < observed.modified_at))
         or (observed.terminal and (observed.modified_at is null or v_modified = observed.modified_at)) then
        return o.id;
      end if;
      if not v_terminal and v_modified = observed.modified_at then
        -- Same-second events may add evidence or block a changed cart.
        -- They cannot clear an existing review flag or replace the status.
        if o.id is not null and ((v_paid and not o.paid) or (v_changed and not o.woo_review)) then
          update site_orders set paid=paid or v_paid,
            woo_review=woo_review or v_changed, updated_at=now() where id=o.id;
        end if;
        return o.id;
      end if;
    elsif o.status = 'cancelled' and o.woo_status in ('cancelled','refunded','failed','trash') and not v_terminal then
      -- A cancellation known to the previous version has no source revision.
      return o.id;
    end if;
    insert into site_woo_order_observations(woo_id,modified_at,terminal) values(v_woo_id,v_modified,v_terminal)
    on conflict (woo_id) do update set modified_at=excluded.modified_at, terminal=excluded.terminal;
  end if;
  if o.id is not null then
    update site_orders set woo_status = v_wst, paid = paid or v_paid,
      woo_review = case when not v_is_woo or v_terminal or o.status not in ('new','confirmed') then o.woo_review
        when v_modified is null then o.woo_review or v_changed
        else v_changed end, updated_at = now() where id = o.id;
    if (v_wst in ('cancelled','refunded','failed') or (v_is_woo and v_wst='trash')) and o.status in ('new','confirmed') then
      perform public.site_order_release_internal(o.id, 'Отменён на сайте', false);
    end if;
    return o.id;
  end if;
  if v_wst in ('cancelled','refunded','failed','trash','checkout-draft') then return null; end if;
  perform 1 from warehouses wh where wh.id=st.site_reserve_wh or wh.id=any(st.site_warehouses)
  order by wh.id for share;
  if st.site_reserve_wh is null or coalesce(cardinality(st.site_warehouses),0)=0
     or not exists (select from warehouses dest where dest.id=st.site_reserve_wh and dest.is_active)
     or exists (select from unnest(st.site_warehouses) as source(id)
       left join warehouses source_wh on source_wh.id=source.id
       where source_wh.id is null or not source_wh.is_active or source_wh.id=st.site_reserve_wh) then
    raise exception 'Для приёма заказов нужны активные склады сайта и отдельный склад резерва' using errcode='23514';
  end if;
  v_num := case when v_web_id is not null then 'С-В-' || v_web_id
                else 'С-' || coalesce(p->>'number', p->>'id') end;
  v_phone := right(regexp_replace(coalesce(p#>>'{billing,phone}',''),'\D','','g'),10);
  if length(v_phone) = 10 then
    select id into v_cust from customers where phone = v_phone;
    if v_cust is null then
      insert into customers(name, phone, email, source)
        values (coalesce(nullif(trim(concat_ws(' ',p#>>'{billing,first_name}',p#>>'{billing,last_name}')),''),'Без имени'), v_phone, nullif(p#>>'{billing,email}',''), 'Сайт')
        returning id into v_cust;
    end if;
  end if;
  -- позиции и резерв
  for li in select * from jsonb_array_elements(coalesce(p->'line_items','[]')) loop
    select * into r from site_resolve(coalesce(nullif((li->>'variation_id')::bigint,0),(li->>'product_id')::bigint), li->>'sku');
    prob := null; fr := '[]';
    need := greatest(1, coalesce((li->>'quantity')::int,1));
    if r.o_product is null then
      prob := 'нет в CRM';
    elsif r.o_unit is not null then
      select * into u from units where id = r.o_unit for update;
      if u.status = 'in_stock' and u.warehouse_id = any(st.site_warehouses) then
        insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (u.product_id,u.warehouse_id,'transfer_out',-1,v_num,'Резерв заказа с сайта');
        insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (u.product_id,st.site_reserve_wh,'transfer_in',1,v_num,'Резерв заказа с сайта');
        fr := jsonb_build_array(jsonb_build_object('wh',u.warehouse_id,'qty',1));
        update units set status = 'reserved', warehouse_id = st.site_reserve_wh, last_ref = v_num where id = u.id;
        need := 1;
      else prob := 'экземпляр уже продан или не на складе сайта'; end if;
    else
      if (select track_serial from products where id = r.o_product) then
        -- новая техника по IMEI: резервируем первые свободные экземпляры
        for u in select * from units where product_id = r.o_product and status = 'in_stock' and warehouse_id = any(st.site_warehouses) order by created_at limit need for update loop
          insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (u.product_id,u.warehouse_id,'transfer_out',-1,v_num,'Резерв заказа с сайта');
          insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (u.product_id,st.site_reserve_wh,'transfer_in',1,v_num,'Резерв заказа с сайта');
          update units set status = 'reserved', warehouse_id = st.site_reserve_wh, last_ref = v_num where id = u.id;
          fr := fr || jsonb_build_object('wh',u.warehouse_id,'qty',1,'unit',u.id);
        end loop;
        take := jsonb_array_length(fr);
        if take < need then prob := 'не хватает '||(need-take)||' шт'; end if;
      else
        take := need;
        for w in select warehouse_id, qty from stock where product_id = r.o_product and warehouse_id = any(st.site_warehouses) and qty > 0 order by qty desc loop
          exit when take <= 0;
          insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (r.o_product,w.warehouse_id,'transfer_out',-least(take,w.qty),v_num,'Резерв заказа с сайта');
          insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (r.o_product,st.site_reserve_wh,'transfer_in',least(take,w.qty),v_num,'Резерв заказа с сайта');
          fr := fr || jsonb_build_object('wh',w.warehouse_id,'qty',least(take,w.qty));
          take := take - least(take,w.qty);
        end loop;
        if take > 0 then prob := 'не хватает '||take||' шт'; end if;
      end if;
    end if;
    if prob is not null then probs := probs || (coalesce(li->>'name','?')||': '||prob); end if;
    items := items || jsonb_build_object('product_id',r.o_product,'unit_id',r.o_unit,'name',li->>'name','sku',li->>'sku','qty',need,
      'price',round(coalesce((li->>'total')::numeric,0)/greatest(need,1),2),'woo_line',li->>'id','from',fr,'problem',prob);
  end loop;
  insert into site_orders(woo_id,web_external_id,num,woo_status,customer_id,name,phone,email,address,delivery,payment,paid,total,note,items,problems,created_at)
    values (v_woo_id, v_web_id, v_num, v_wst, v_cust,
      nullif(trim(concat_ws(' ',p#>>'{billing,first_name}',p#>>'{billing,last_name}')),''), nullif(v_phone,''), nullif(p#>>'{billing,email}',''),
      nullif(trim(concat_ws(', ',nullif(p#>>'{shipping,city}',''),nullif(p#>>'{shipping,address_1}',''),nullif(p#>>'{shipping,address_2}',''))),''),
      (select string_agg(x->>'method_title',', ') from jsonb_array_elements(coalesce(p->'shipping_lines','[]')) x),
      nullif(p->>'payment_method_title',''), v_paid,
      coalesce((p->>'total')::numeric,0), nullif(p->>'customer_note',''), items, nullif(array_to_string(probs,'; '),''),
      coalesce((p->>'date_created_gmt')::timestamptz, now()))
    returning id into v_id;
  insert into audit_log(action,ref,details) values ('Заказ с сайта',v_num,coalesce(p->>'total','0'));
  return v_id;
end $$;

create or replace function site_order_confirm(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare blocked boolean;
begin
  if not has_role('owner','manager','seller') then raise exception 'Нет права'; end if;
  select woo_review into blocked from site_orders where id = p_id and status = 'new' for update;
  if blocked then raise exception 'Заказ изменён на сайте; сверяйте состав перед выдачей' using errcode='23514'; end if;
  update site_orders set status = 'confirmed', updated_at = now() where id = p_id and status = 'new';
end $$;

-- Preserve the audited production completion function (payment validation and
-- trusted create_sale flags). Insert the guard before any stock/receipt write.
do $guard$
declare src text; marker constant text := '  for it in select * from jsonb_array_elements(o.items) loop';
begin
  src := pg_get_functiondef('public.site_order_complete(uuid,jsonb)'::regprocedure);
  if (length(src)-length(replace(src,marker,''))) <> length(marker) then
    raise exception 'site_order_complete: не найдено место для проверки заказа';
  end if;
  execute replace(src,marker,
    $check$  if o.woo_review then raise exception 'Заказ изменён на сайте; сверяйте состав перед выдачей' using errcode='23514'; end if;$check$
    || chr(10) || marker);
end;
$guard$;

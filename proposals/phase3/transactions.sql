-- Candidate only. Installed transactionally on a disposable pilot database.
-- No schema migrations, existing RPC replacements, table changes or new RLS policies.
-- Internal helpers have no API grants.
create function public.icase3_customer(pt uuid, person jsonb, origin text)
returns uuid language plpgsql set search_path=public,pg_temp as $$
declare phone_key text:=nullif(person->>'phone',''); nm text:=nullif(trim(person->>'name'),''); cid uuid;
begin
  if phone_key is null and nm is null and origin='Магазин' then return null; end if;
  if phone_key is not null then
    if phone_key !~ '^[0-9]{10}$' then raise exception 'Проверьте телефон' using errcode='23514'; end if;
    perform pg_advisory_xact_lock(hashtextextended(phone_key,33));
    select c.id into cid from customers c where c.phone=phone_key and c.merged_into is null
      and (has_role('owner','manager') or c.point_id=pt or c.id in (select local_customer_ids()))
      order by c.id limit 1 for update;
  end if;
  if cid is null then
    insert into customers(point_id,name,phone,source)
      values(pt,coalesce(nm,'Без имени'),phone_key,origin) returning id into cid;
  elsif nm is not null then
    update customers set name=nm where id=cid and coalesce(name,'Без имени')='Без имени';
  end if;
  return cid;
end $$;
revoke all on function public.icase3_customer(uuid,jsonb,text) from public,anon,authenticated,service_role;

create function public.icase3_prior(req uuid,pt uuid,operation text,fingerprint jsonb)
returns text language plpgsql set search_path=public,pg_temp as $$
declare prior pos_register_requests;
begin
  if req is null or pt is null or auth.uid() is null or can_work_at(pt) is not true then
    raise exception 'Проверьте операцию и доступ к точке' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(req::text,0));
  select * into prior from pos_register_requests where request_id=req;
  if found then
    if prior.operator_id is distinct from auth.uid() or prior.point_id is distinct from pt
      or prior.kind<>operation or prior.payload is distinct from fingerprint then
      raise exception 'Идентификатор уже использован для другого документа' using errcode='23505';
    end if;
    return prior.result;
  end if;
  perform 1 from points where id=pt and is_active for share;
  if not found then raise exception 'Точка недоступна' using errcode='23514'; end if;
  return null;
end $$;
revoke all on function public.icase3_prior(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;

-- The register remembers a digest, never device passwords or raw customer forms.
create function public.icase3_checkout(p_request uuid,p_point uuid,p_shift uuid,p jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  fingerprint jsonb:=to_jsonb(encode(sha256(convert_to(jsonb_build_array(p_shift,p)::text,'UTF8')),'hex'));
  prior text; result_id uuid; sale_no text; cid uuid; payload jsonb;
  po jsonb:=p->'preorder'; o preorders; paid numeric; wh uuid:=(p->>'p_wh')::uuid;
  line jsonb; idx integer; i integer:=0; product products; device units; catalog_price numeric;
  payments jsonb:=p->'p_payments'; items jsonb:=p->'p_items'; actual_shift uuid;
begin
  if has_role('owner','manager','seller') is not true then raise insufficient_privilege; end if;
  prior:=icase3_prior(p_request,p_point,'sale',fingerprint);
  if prior is not null then return prior::uuid; end if;
  select id into actual_shift from shifts where point_id=p_point and status='open' for share;
  if actual_shift is distinct from p_shift or (actual_shift is null and (select require_shift from settings where id=1)) then
    raise exception 'Откройте и проверьте смену перед продажей' using errcode='23514';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_typeof(payments) is distinct from 'array'
    or exists(select from jsonb_array_elements(payments) x where coalesce(x->>'method','') not in ('cash','card','sbp','transfer')
      or coalesce((x->>'amount')::numeric,0)<=0 or jsonb_typeof(x->'amount') is distinct from 'number'
      or round((x->>'amount')::numeric,2)<>(x->>'amount')::numeric)
    or jsonb_array_length(items)=0
    or exists(select from jsonb_array_elements(items) x where
      jsonb_typeof(x->'price') is distinct from 'number' or (x->>'price')::numeric<>round((x->>'price')::numeric,2)
      or (x->>'discount')::numeric<>round((x->>'discount')::numeric,2)
      or coalesce((x->>'qty')::numeric,0)<=0 or (x->>'qty')::numeric<>trunc((x->>'qty')::numeric))
    or coalesce((p->>'p_tradein_amount')::numeric,0)>coalesce((select sum(
      (x->>'qty')::numeric*(x->>'price')::numeric-coalesce((x->>'discount')::numeric,0))
      from jsonb_array_elements(items) x),0)
    or (p->>'p_tradein_amount')::numeric<>round((p->>'p_tradein_amount')::numeric,2)
    or coalesce((p->>'p_discount')::numeric,0)<>0 then
    raise exception 'Проверьте состав чека и платежи' using errcode='23514';
  end if;

  if po is not null and po<>'null'::jsonb then
    select * into o from preorders where id=(po->>'id')::uuid for update;
    if not found or o.point_id is distinct from p_point or o.status<>'arrived'
      or o.customer_id is distinct from (po->>'customer_id')::uuid
      or o.product_id is distinct from (po->>'product_id')::uuid
      or o.unit_id is distinct from (po->>'unit_id')::uuid
      or o.price is distinct from (po->>'price')::numeric then
      raise exception 'Предзаказ изменён или ещё не поступил. Обновите чек' using errcode='23514';
    end if;
    idx:=(po->>'index')::integer;
    if idx is null or idx<0 or idx>=jsonb_array_length(items) then raise exception 'Нет позиции предзаказа' using errcode='23514'; end if;
    line:=items->idx;
    if (line->>'product_id')::uuid is distinct from o.product_id or (line->>'unit_id')::uuid is distinct from o.unit_id
       or (line->>'qty')::numeric is distinct from 1
       or (line->>'price')::numeric-coalesce((line->>'discount')::numeric,0) is distinct from o.price then
      raise exception 'Состав чека отличается от предзаказа' using errcode='23514';
    end if;
    cid:=o.customer_id;
    paid:=preorder_paid(o.num);
    if paid is distinct from (po->>'deposit')::numeric or paid<0 or paid>o.price then
      raise exception 'Изменился аванс. Обновите предзаказ' using errcode='23514';
    end if;
    if o.unit_id is not null then
      perform set_config('icase.preorder_sell','1',true);
      update units set status='in_stock' where id=o.unit_id and status='reserved'
        and warehouse_id=wh and product_id=o.product_id;
      if not found then raise exception 'Устройство не в резерве на складе кассы' using errcode='23514'; end if;
      perform set_config('icase.preorder_sell','',true);
    end if;
    if paid>0 then payments:=payments||jsonb_build_array(jsonb_build_object('method','prepaid','amount',paid)); end if;
    -- The trusted flag is needed only for the server-verified preorder. Validate every extra position first.
    for line in select value from jsonb_array_elements(items) loop
      if i<>idx and line->>'product_id' is not null then
        select * into strict product from products where id=(line->>'product_id')::uuid for share;
        catalog_price:=product.price;
        if product.track_serial then
          select * into strict device from units where id=(line->>'unit_id')::uuid and product_id=product.id for update;
          catalog_price:=coalesce(nullif(device.price,0),product.price);
        end if;
        if has_role('owner','manager') is not true and (line->>'price')::numeric is distinct from catalog_price then
          raise exception 'Изменилась цена дополнительного товара' using errcode='23514';
        end if;
      end if;
      i:=i+1;
    end loop;
    perform set_config('icase.sale_trusted','1',true);
  else
    cid:=icase3_customer(p_point,p->'customer','Магазин');
  end if;
  payload:=(p-'customer'-'preorder')||jsonb_build_object('p_customer',cid,'p_payments',payments);
  result_id:=create_pos_sale(p_point,payload,0);
  perform set_config('icase.sale_trusted','',true);
  if not exists(select from sales where id=result_id and shift_id is not distinct from p_shift and point_id=p_point) then
    raise exception 'Смена изменилась во время продажи' using errcode='23514';
  end if;
  -- A manually scanned serial belongs to this receipt line, not to the whole catalogue card.
  with ordered as (
    select id, (row_number() over(order by id)-1)::integer as idx
    from sale_items where sale_id=result_id
  )
  update sale_items si set serial=trim(items->ordered.idx->>'serial') from ordered
    where si.id=ordered.id and si.unit_id is null and si.product_id is not null
      and nullif(trim(items->ordered.idx->>'serial'),'') is not null;
  if o.id is not null then
    select num into strict sale_no from sales where id=result_id;
    delete from cash_ops where ref=sale_no and shift_id is not distinct from p_shift and method='prepaid' and type='sale';
    update preorders set status='done',sale_id=result_id,closed_at=now(),closed_by=auth.uid() where id=o.id;
    update tasks set status='done',done_at=now(),done_by=auth.uid() where auto_key='po-arrived-'||o.num and status='open';
    insert into audit_log(staff_id,action,ref,details) values(auth.uid(),'Предзаказ выдан',o.num,sale_no);
  end if;
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),p_point,'sale',fingerprint,result_id::text);
  return result_id;
end $$;
revoke all on function public.icase3_checkout(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.icase3_checkout(uuid,uuid,uuid,jsonb) to authenticated;

create function public.icase3_intake(p jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  req uuid:=(p->>'request_id')::uuid; pt uuid:=(p->>'point_id')::uuid; cid uuid; rid uuid;
  fingerprint jsonb:=to_jsonb(encode(sha256(convert_to(p::text,'UTF8')),'hex'));
  prior text; entry jsonb; path_key text; payload jsonb; work jsonb:='[]'; reply jsonb;
begin
  if has_role('owner','manager','seller','master') is not true then raise insufficient_privilege; end if;
  prior:=icase3_prior(req,pt,'intake',fingerprint);
  if prior is not null then return prior::jsonb; end if;
  if jsonb_typeof(p->'works') is distinct from 'array' or jsonb_typeof(p->'photos') is distinct from 'array'
    or jsonb_array_length(p->'works')>200 or jsonb_array_length(p->'photos')>100 then
    raise exception 'Проверьте работы и фотографии' using errcode='23514';
  end if;
  if coalesce((p->>'prepay')::numeric,0)<0 or (p->>'prepay')::numeric<>round((p->>'prepay')::numeric,2)
    or (coalesce((p->>'prepay')::numeric,0)>0 and coalesce(p->>'prepay_method','cash') not in ('cash','card','sbp','transfer')) then
    raise exception 'Проверьте аванс и способ оплаты' using errcode='23514';
  end if;
  cid:=icase3_customer(pt,p->'customer','Сервис');
  payload:=(p-'customer'-'works'-'photos'-'warranty_of')||jsonb_build_object('customer_id',cid,'services','[]'::jsonb);
  rid:=repair_create(payload);
  for entry in select value from jsonb_array_elements(p->'works') loop
    if coalesce(trim(entry->>'name'),'')='' or coalesce((entry->>'qty')::int,0) not between 1 and 999
      or jsonb_typeof(entry->'price') is distinct from 'number' or (entry->>'price')::numeric<0
      or round((entry->>'price')::numeric,2)<>(entry->>'price')::numeric then
      raise exception 'Проверьте работу, цену и количество' using errcode='23514';
    end if;
    work:=work||jsonb_build_array(repair_work_add(rid,entry->>'name',(entry->>'price')::numeric,
      (entry->>'qty')::integer,(entry->>'service_id')::uuid,false));
  end loop;
  if coalesce((p->>'prepay')::numeric,0)>coalesce(nullif((p->>'estimate')::numeric,0),repair_total(rid),0) then
    raise exception 'Аванс превышает стоимость ремонта' using errcode='23514';
  end if;
  for path_key in select jsonb_array_elements_text(p->'photos') loop
    if path_key is null or path_key !~ '^intake/[a-zA-Z0-9_-]+[.]jpg$' then
      raise exception 'Неверный путь фотографии' using errcode='23514';
    end if;
    perform 1 from storage.objects where bucket_id='repair-photos' and name=path_key for share;
    if not found or exists(select from repair_photos where repair_id=rid and path=path_key) then
      raise exception 'Фотография не загружена или добавлена дважды' using errcode='23514';
    end if;
    insert into repair_photos(repair_id,path,kind,created_by) values(rid,path_key,'intake',auth.uid());
  end loop;
  if rid is distinct from req or repair_paid(rid) is distinct from coalesce((p->>'prepay')::numeric,0) then
    raise exception 'Аванс или номер заказа не подтверждён' using errcode='23514';
  end if;
  select jsonb_build_object('id',r.id, 'num',r.num,'master',r.master,'customer_id',cid,'created_at',r.created_at,
    'works',work,'paid',repair_paid(rid),'photos',jsonb_array_length(p->'photos')) into strict reply from repairs r where r.id=rid;
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(req,auth.uid(),pt,'intake',fingerprint,reply::text);
  return reply;
end $$;
revoke all on function public.icase3_intake(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.icase3_intake(jsonb) to authenticated;

create function public.icase3_issue(p_request uuid,p_id uuid,p_final numeric,p_payments jsonb,p_warranty integer)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare pt uuid; prior text;
  fingerprint jsonb:=jsonb_build_array(p_id,p_final,p_payments,p_warranty);
begin
  if has_role('owner','manager','seller','master') is not true then raise insufficient_privilege; end if;
  select point_id into pt from repairs where id=p_id;
  prior:=icase3_prior(p_request,pt,'issue',fingerprint);
  if prior is not null then return prior::uuid; end if;
  perform 1 from repairs where id=p_id and point_id=pt and status not in ('done','cancel') for update;
  if not found then raise exception 'Ремонт изменился или уже закрыт' using errcode='23514'; end if;
  if jsonb_typeof(p_payments) is distinct from 'array' or p_warranty<0
    or p_final is null or p_final<0 or p_final<>round(p_final,2)
    or exists(select from jsonb_array_elements(p_payments) x where
      coalesce(x->>'method','') not in ('cash','card','sbp','transfer')
      or jsonb_typeof(x->'amount') is distinct from 'number'
      or (x->>'amount')::numeric<>round((x->>'amount')::numeric,2)) then
    raise exception 'Проверьте гарантию и способы оплаты' using errcode='23514';
  end if;
  if p_warranty is not null then perform repair_update(p_id,jsonb_build_object('warranty_days',p_warranty)); end if;
  perform repair_issue(p_id,p_final,p_payments);
  if not exists(select from repairs where id=p_id and status='done' and final_price=p_final
    and (p_warranty is null or warranty_days=p_warranty)) or repair_paid(p_id) is distinct from p_final then
    raise exception 'Выдача и расчёт не подтверждены' using errcode='23514';
  end if;
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),pt,'issue',fingerprint,p_id::text);
  return p_id;
end $$;
revoke all on function public.icase3_issue(uuid,uuid,numeric,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.icase3_issue(uuid,uuid,numeric,jsonb,integer) to authenticated;

-- One compare-and-set per target, ordered locks and the caller's own column grants and RLS.
create function public.icase3_reprice(p_rows jsonb)
returns integer language plpgsql security invoker set search_path=public,pg_temp as $$
declare entry jsonb; pid uuid; uid uuid; price_before numeric; price_after numeric; changed int:=0;
begin
  if auth.uid() is null or has_role('owner','manager') is not true then raise insufficient_privilege; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000
    or exists(select from jsonb_array_elements(p_rows) x group by coalesce(x->>'unit_id',x->>'product_id') having count(*)>1) then
    raise exception 'Проверьте список переоценки' using errcode='23514';
  end if;
  for entry in select value from jsonb_array_elements(p_rows) order by value->>'product_id',value->>'unit_id' loop
    pid:=(entry->>'product_id')::uuid;
    uid:=(entry->>'unit_id')::uuid;
    price_before:=(entry->>'before')::numeric;
    price_after:=(entry->>'after')::numeric;
    if pid is null or price_before is null or jsonb_typeof(entry->'after') is distinct from 'number'
       or price_after<0 or price_after<>round(price_after,2) then
      raise exception 'Некорректная цена' using errcode='23514';
    end if;
    if uid is null then
      update products set price=price_after where id=pid and not track_serial and price=price_before;
    else
      perform 1 from products where id=pid and track_serial for share;
      if not found then raise exception 'Проверьте серийный товар' using errcode='23514'; end if;
      update units set price=price_after where id=uid and product_id=pid and status='in_stock'
        and warehouse_id=(entry->>'warehouse_id')::uuid
        and coalesce(price,(select p.price from products p where p.id=pid))=price_before;
    end if;
    if not found then raise exception 'Цена или остаток изменились. Обновите склад' using errcode='23514'; end if;
    changed:=changed+1;
  end loop;
  return changed;
end $$;
revoke all on function public.icase3_reprice(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.icase3_reprice(jsonb) to authenticated;

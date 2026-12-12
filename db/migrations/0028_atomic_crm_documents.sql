-- Header and lines must survive or fail as a unit, including a failure in post_doc.
create or replace function public.save_purchase_order(p_id uuid, p_head jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare h purchase_orders; saved uuid;
begin
  h := jsonb_populate_record(null::purchase_orders,p_head);
  if h.supplier_id is null or coalesce(h.status,'') not in ('draft','sent')
     or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)=0 then
    raise exception 'Проверьте поставщика, статус и товары заказа' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_to_recordset(p_lines) as l(product_id uuid,qty numeric,cost numeric)
       where product_id is null or coalesce(qty,0)<1 or trunc(qty)<>qty or cost<0 or cost<>round(cost,2)) then
    raise exception 'Проверьте целое количество и цену каждой позиции' using errcode='23514';
  end if;
  if p_id is null then
    insert into purchase_orders(id,supplier_id,wh_id,status,expected_date,note)
      values(coalesce((p_head->>'request_id')::uuid,gen_random_uuid()),h.supplier_id,h.wh_id,h.status,h.expected_date,h.note)
      on conflict(id) do nothing returning id into saved;
    if saved is null then
      raise exception 'Заказ уже сохранён. Проверьте список заказов поставщикам' using errcode='23505';
    end if;
  else
    select id into saved from purchase_orders where id=p_id and status='draft' for update;
    if saved is null or exists(select 1 from purchase_order_lines where po_id=saved and received>0) then
      raise exception 'Заказ уже изменён или недоступен. Обновите список' using errcode='23514';
    end if;
    update purchase_orders set supplier_id=h.supplier_id,wh_id=h.wh_id,status=h.status,
      expected_date=h.expected_date,note=h.note,updated_at=now() where id=saved;
    delete from purchase_order_lines where po_id=saved;
  end if;
  insert into purchase_order_lines(po_id,product_id,qty,cost)
    select saved,l.product_id,l.qty,coalesce(l.cost,0)
    from jsonb_to_recordset(p_lines) as l(product_id uuid,qty numeric,cost numeric);
  return saved;
end $$;
revoke all on function public.save_purchase_order(uuid,jsonb,jsonb) from public,anon,service_role;
grant execute on function public.save_purchase_order(uuid,jsonb,jsonb) to authenticated;

create or replace function public.save_stock_document(p_id uuid,p_head jsonb,p_lines jsonb,p_post boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  h stock_docs; d stock_docs;
  warehouse_staff boolean := has_role('owner','manager','storekeeper');
  can_receive boolean := seller_receive_on();
begin
  h := jsonb_populate_record(null::stock_docs,p_head);
  if not warehouse_staff and (can_receive and h.type='in' and seller_wh_ok(h.wh_to)) is not true then
    raise exception 'Нет права на складскую операцию' using errcode='42501';
  end if;
  if exists(select 1 from jsonb_to_recordset(coalesce(h.payments,'[]')) as t(account_id uuid,amount numeric)
            where account_id is null or coalesce(amount,0)<=0 or amount<>round(amount,2)) then
    raise exception 'Проверьте счёт и сумму оплаты поставщику' using errcode='23514';
  end if;
  if h.type is null or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)=0 then
    raise exception 'Добавьте позиции в документ' using errcode='23514';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as l(product_id uuid,qty numeric,counted numeric,cost numeric,sale_price numeric)
      where product_id is null or qty<>trunc(qty) or qty<0 or counted<>trunc(counted) or counted<0
         or cost<0 or cost<>round(cost,2) or sale_price<0 or sale_price<>round(sale_price,2) or (h.type<>'inventory' and coalesce(qty,0)=0 and
           (p_post or not exists(select 1 from products p where p.id=l.product_id and p.track_serial)))
         or (h.type='inventory' and p_post and counted is null)) then
    raise exception 'Проверьте количество и цены в документе' using errcode='23514';
  end if;
  if p_id is null then
    insert into stock_docs(id,type,wh_from,wh_to,supplier_id,invoice,reason,category_id,note,po_id,extra_cost,payments)
      values(coalesce((p_head->>'request_id')::uuid,gen_random_uuid()),h.type,h.wh_from,h.wh_to,h.supplier_id,h.invoice,h.reason,h.category_id,h.note,h.po_id,
             coalesce(h.extra_cost,0),coalesce(h.payments,'[]'))
      on conflict(id) do nothing returning * into d;
    if d.id is null then
      raise exception 'Документ уже сохранён. Проверьте список документов и черновиков' using errcode='23505';
    end if;
  else
    select * into d from stock_docs where id=p_id for update;
    if d.id is null or d.status<>'draft' or d.type<>h.type then
      raise exception 'Черновик недоступен или уже проведён. Обновите список' using errcode='23514';
    end if;
    if not warehouse_staff and seller_doc_ok(p_id) is not true then
      raise exception 'Недоступный черновик' using errcode='42501';
    end if;
    update stock_docs set wh_from=h.wh_from,wh_to=h.wh_to,supplier_id=h.supplier_id,
      invoice=h.invoice,reason=h.reason,category_id=h.category_id,note=h.note,
      po_id=case when p_head?'po_id' then h.po_id else d.po_id end,
      extra_cost=coalesce(h.extra_cost,d.extra_cost),payments=coalesce(h.payments,d.payments)
      where id=d.id;
    delete from stock_doc_lines where doc_id=d.id;
  end if;
  insert into stock_doc_lines(doc_id,product_id,qty,expected,counted,cost,sale_price,new_units,unit_ids,found_codes)
    select d.id,l.product_id,l.qty,l.expected,l.counted,coalesce(l.cost,0),l.sale_price,
      coalesce(l.new_units,'[]'),coalesce(l.unit_ids,'{}'),coalesce(l.found_codes,'{}')
    from jsonb_to_recordset(p_lines) as l(product_id uuid,qty numeric,expected integer,counted numeric,
      cost numeric,sale_price numeric,new_units jsonb,unit_ids uuid[],found_codes text[]);
  if p_post then
    if warehouse_staff and h.type='in' then
      update products p set price=l.sale_price from stock_doc_lines l
        where l.doc_id=d.id and l.product_id=p.id and l.sale_price is not null
          and p.price is distinct from l.sale_price and (not p.track_serial or coalesce(p.condition,'') in ('','Новый'));
    end if;
    perform post_doc(d.id);
  end if;
  return jsonb_build_object('id',d.id,'num',d.num);
end $$;
revoke all on function public.save_stock_document(uuid,jsonb,jsonb,boolean) from public,anon,service_role;
grant execute on function public.save_stock_document(uuid,jsonb,jsonb,boolean) to authenticated;

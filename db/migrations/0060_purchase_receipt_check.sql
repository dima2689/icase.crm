-- The document is still in the posting transaction. Serial quantities have
-- already been replaced with the number of units actually received by post_doc.
create or replace function public.po_doc_posted() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare po purchase_orders;
begin
  if new.po_id is null or new.type<>'in' or new.status=old.status or new.status not in ('posted','cancelled') then
    return new;
  end if;
  -- Compatible with the FK key-share locks already held by incoming documents.
  select * into po from purchase_orders where id=new.po_id for no key update;
  if new.status='posted' then
    if not has_role('owner','manager','storekeeper') then
      raise exception 'Нет доступа к заказам поставщикам' using errcode='42501';
    end if;
    if po.id is null or po.status not in ('sent','partial') then
      raise exception 'Заказ уже закрыт или недоступен для приёмки. Обновите заказ' using errcode='23514';
    end if;
    if (po.wh_id is not null and po.wh_id is distinct from new.wh_to) or
       (po.supplier_id is not null and po.supplier_id is distinct from new.supplier_id) then
      raise exception 'Склад или поставщик не совпадает с заказом' using errcode='23514';
    end if;
    if exists (
      with remaining as (
        select product_id,sum(qty-received) as left_qty from purchase_order_lines
        where po_id=po.id group by product_id
      )
      select from stock_doc_lines l left join remaining r using(product_id)
      where l.doc_id=new.id group by l.product_id,r.left_qty
      having r.left_qty is null or sum(l.qty)>r.left_qty
    ) then
      raise exception 'Есть товары вне заказа или сверх остатка. Обновите заказ и сверьте количество' using errcode='23514';
    end if;
    if exists (
      select from stock_doc_lines l cross join lateral jsonb_array_elements(l.new_units) u
      where l.doc_id=new.id and ((nullif(trim(u->>'imei'),'') is not null and not imei_luhn_ok(trim(u->>'imei')))
        or (nullif(trim(u->>'imei2'),'') is not null and not imei_luhn_ok(trim(u->>'imei2'))))
    ) then
      raise exception 'Проверьте IMEI в приёмке по заказу' using errcode='23514';
    end if;
    -- The three unique indexes are separate. A code must not identify two
    -- devices via different fields, including across lines of this receipt.
    if exists (
      with codes as (
        select upper(trim(c.value)) as code, c.kind
        from stock_doc_lines l cross join lateral jsonb_array_elements(l.new_units) u
        cross join lateral (values ('imei',u->>'imei'),('imei2',u->>'imei2'),('sn',u->>'serial_no')) c(kind,value)
        where l.doc_id=new.id and nullif(trim(c.value),'') is not null
      )
      select from codes c group by c.code having count(*)>1
        or bool_or(c.kind='sn' and c.code !~ '^[A-Z0-9][A-Z0-9._/-]*$')
        or (select count(*) from units d where d.imei=c.code or d.imei2=c.code or upper(d.serial_no)=c.code)>1
    ) then
      raise exception 'Повтор или неверный формат IMEI / S/N в приёмке' using errcode='23514';
    end if;
  end if;
  -- As in 0034, allocate posted quantities once across repeated product lines,
  -- including after a cancellation. Historical overages remain reversible.
  with receipts as (
    select l.product_id,sum(l.qty) as received
    from stock_docs d join stock_doc_lines l on l.doc_id=d.id
    where d.po_id=po.id and d.type='in' and d.status='posted' group by l.product_id
  ), portions as (
    select l.id,l.qty,coalesce(r.received,0) -
      (sum(l.qty) over (partition by l.product_id order by l.id)-l.qty) as available,
      lead(l.id) over (partition by l.product_id order by l.id) as next_id
    from purchase_order_lines l left join receipts r using(product_id) where l.po_id=po.id
  )
  update purchase_order_lines l set received=greatest(0,case when p.next_id is null then p.available
    else least(p.qty,p.available) end) from portions p where l.id=p.id;
  update purchase_orders set status=case
    when not exists(select from purchase_order_lines where po_id=po.id and received>0) then 'sent'
    when exists(select from purchase_order_lines where po_id=po.id and received<qty) then 'partial'
    else 'done' end, updated_at=now() where id=po.id and status<>'cancelled';
  return new;
end $$;

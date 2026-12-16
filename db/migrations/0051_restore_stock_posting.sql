-- Restore post_doc from 0034 after 0047. Both weighted costs already round to kopeks.
CREATE OR REPLACE FUNCTION public.post_doc(p_doc uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare d stock_docs; l record; p products; cur int; before_qty int; n int; r record; u units; lg jsonb; code text; seen uuid[];
begin
  select * into d from stock_docs where id = p_doc for update;
  if not has_role('owner','manager','storekeeper') then
    if not (seller_receive_on() and d.type = 'in' and d.created_by = auth.uid() and seller_wh_ok(d.wh_to)) then raise exception 'Нет права проводить документы'; end if;
    if d.status = 'draft' then perform post_doc_seller_prep(p_doc); end if;
  end if;
  if d.status <> 'draft' then raise exception 'Документ % уже проведён или отменён', d.num; end if;
  if d.id is null or not exists(select 1 from stock_doc_lines where doc_id=p_doc) then
    raise exception 'Добавьте позиции в документ' using errcode='23514';
  end if;
  if exists(
    select from stock_doc_lines line join products pr on pr.id=line.product_id
    where line.doc_id=p_doc and (line.cost<0 or (not pr.track_serial and
      case when d.type='inventory' then coalesce(line.counted,-1)<0 else coalesce(line.qty,0)<1 end))
  ) then
    raise exception 'Проверьте количество и цену каждой позиции' using errcode='23514';
  end if;
  if d.type='in' then
    -- Receipts sharing a product must compute weighted cost from successive balances.
    perform 1 from products where id in (select product_id from stock_doc_lines where doc_id=p_doc)
      order by id for update;
    if exists(select 1 from points where service_wh=d.wh_to) then
      insert into service_receipt_costs(doc_id,product_id,previous_cost,previous_last)
        select d.id,pr.id,pr.cost,pr.last_cost from products pr
        where pr.id in (select product_id from stock_doc_lines where doc_id=d.id and cost>0);
    end if;
  end if;
  for l in select * from stock_doc_lines where doc_id = p_doc order by id loop
    select * into p from products where id = l.product_id;
    lg := '[]'::jsonb;
    if p.track_serial then
      ---------------- серийный товар ----------------
      if d.type = 'in' then
        n := jsonb_array_length(l.new_units);
        if n = 0 then raise exception 'Укажите IMEI / серийные номера для «%»', p.name; end if;
        select coalesce(sum(qty),0) into before_qty from stock where product_id = p.id;
        for r in select * from unit_receive_all(p.id, d.wh_to, l.new_units, l.cost, d.num) loop
          lg := lg || jsonb_build_object('id',r.o_id,'created',r.o_created,'before',r.o_before,'after',jsonb_build_object('wh',d.wh_to,'status','in_stock'));
        end loop;
        insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (p.id,d.wh_to,'in',n,d.num);
        if l.cost > 0 then
          update products set last_cost = l.cost, cost = case when before_qty > 0 then round((before_qty*cost + n*l.cost)/(before_qty+n),2) else l.cost end where id = p.id;
        end if;
        update stock_doc_lines set qty = n, unit_log = lg where id = l.id;
      elsif d.type in ('transfer','writeoff','supret') then
        n := coalesce(array_length(l.unit_ids,1),0);
        if n = 0 then raise exception 'Выберите экземпляры (IMEI / SN) для «%»', p.name; end if;
        for u in select * from units where id = any(l.unit_ids) for update loop
          if u.product_id <> p.id or u.status <> 'in_stock' or u.warehouse_id is distinct from d.wh_from then
            raise exception 'IMEI/SN % нет в наличии на складе «%»', coalesce(u.imei,u.serial_no), (select name from warehouses where id = d.wh_from);
          end if;
          lg := lg || jsonb_build_object('id',u.id,'created',false,'before',jsonb_build_object('wh',u.warehouse_id,'status',u.status),
            'after',jsonb_build_object('wh',case when d.type='transfer' then d.wh_to end,'status',case d.type when 'transfer' then 'in_stock' when 'writeoff' then 'written_off' else 'returned_supplier' end));
          update units set warehouse_id = case when d.type='transfer' then d.wh_to end,
            status = case d.type when 'transfer' then 'in_stock' when 'writeoff' then 'written_off' else 'returned_supplier' end::unit_status, last_ref = d.num where id = u.id;
        end loop;
        if jsonb_array_length(lg) <> n then raise exception 'Часть выбранных экземпляров «%» не найдена', p.name; end if;
        if d.type = 'transfer' then
          insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (p.id,d.wh_from,'transfer_out',-n,d.num);
          insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (p.id,d.wh_to,'transfer_in',n,d.num);
        else
          insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (p.id,d.wh_from,d.type::text::move_type,-n,d.num,d.reason);
        end if;
        update stock_doc_lines set qty = n, unit_log = lg where id = l.id;
      elsif d.type = 'inventory' then
        select coalesce(qty,0) into cur from stock where product_id = p.id and warehouse_id = d.wh_to;
        cur := coalesce(cur,0); seen := '{}';
        foreach code in array l.found_codes loop
          select * into u from units where imei = trim(code) or imei2 = trim(code) or upper(serial_no) = upper(trim(code)) limit 1 for update;
          if u.id is null then raise exception 'IMEI/SN % не числится в базе — оформите приход', code; end if;
          if u.product_id <> p.id then raise exception 'IMEI/SN % относится к товару «%»', code, (select name from products where id = u.product_id); end if;
          if u.status <> 'in_stock' then raise exception 'IMEI/SN % числится как %', code, case u.status when 'sold' then 'проданный' when 'written_off' then 'списанный' when 'returned_supplier' then 'возвращённый поставщику' else u.status::text end; end if;
          if u.id = any(seen) then continue; end if;
          seen := seen || u.id;
          if u.warehouse_id is distinct from d.wh_to then        -- нашли на этом складе, а числился на другом
            lg := lg || jsonb_build_object('id',u.id,'created',false,'before',jsonb_build_object('wh',u.warehouse_id,'status',u.status),'after',jsonb_build_object('wh',d.wh_to,'status','in_stock'));
            insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (p.id,u.warehouse_id,'inventory',-1,d.num,'Найден на складе '||(select name from warehouses where id = d.wh_to));
            update units set warehouse_id = d.wh_to, last_ref = d.num where id = u.id;
          end if;
        end loop;
        for u in select * from units where product_id = p.id and status = 'in_stock' and warehouse_id = d.wh_to and not (id = any(seen)) for update loop
          lg := lg || jsonb_build_object('id',u.id,'created',false,'before',jsonb_build_object('wh',u.warehouse_id,'status',u.status),'after',jsonb_build_object('wh',null,'status','written_off'));
          update units set status = 'written_off', warehouse_id = null, last_ref = d.num, note = concat_ws(E'\n', note, 'Недостача по '||d.num) where id = u.id;
        end loop;
        n := coalesce(array_length(seen,1),0);
        if n <> cur then insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (p.id,d.wh_to,'inventory',n-cur,d.num); end if;
        update stock_doc_lines set counted = n, unit_log = lg where id = l.id;
      end if;
    else
      ---------------- обычный товар ----------------
      if d.type = 'in' then
        select coalesce(sum(qty),0) into before_qty from stock where product_id = l.product_id;
        insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (l.product_id,d.wh_to,'in',l.qty,d.num);
        if l.cost > 0 then
          update products set last_cost = l.cost,
            cost = case when before_qty > 0 then round((before_qty*cost + l.qty*l.cost)/(before_qty+l.qty),2) else l.cost end
          where id = l.product_id;
        end if;
      elsif d.type = 'transfer' then
        insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (l.product_id,d.wh_from,'transfer_out',-l.qty,d.num);
        insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (l.product_id,d.wh_to,'transfer_in',l.qty,d.num);
      elsif d.type in ('writeoff','supret') then
        insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (l.product_id,d.wh_from,d.type::text::move_type,-l.qty,d.num,d.reason);
      elsif d.type = 'inventory' then
        if l.counted is null then raise exception 'Не все строки инвентаризации посчитаны'; end if;
        select coalesce(qty,0) into cur from stock where product_id = l.product_id and warehouse_id = d.wh_to;
        if coalesce(cur,0) <> l.counted then
          insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (l.product_id,d.wh_to,'inventory',l.counted-coalesce(cur,0),d.num);
        end if;
      end if;
    end if;
  end loop;
  if d.type='in' then
    update service_receipt_costs c set posted_cost=pr.cost,posted_last=pr.last_cost
      from products pr where c.doc_id=d.id and c.product_id=pr.id;
  end if;
  update stock_docs set status='posted', posted_by=auth.uid(), posted_at=now() where id = p_doc;
  insert into audit_log(action, ref) values ('Проведён документ', d.num);
end $function$;

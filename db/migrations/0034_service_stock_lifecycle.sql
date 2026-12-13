-- Per-operation keys survive an ambiguous client timeout. No prices from restricted
-- columns need to be sent to or supplied by a technician.
create table public.repair_install_requests (
  request_id uuid primary key,
  operator_id uuid not null,
  part_id bigint not null references public.repair_parts(id) on delete cascade,
  price numeric(12,2) not null
);
alter table public.repair_install_requests enable row level security;
revoke all on public.repair_install_requests from public,anon,authenticated,service_role;

create function public.install_repair_part(p_request uuid,p_repair uuid,p_product uuid,p_wh uuid,p_price numeric)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare prior record; result bigint;
begin
  if not has_role('owner','manager','master') or auth.uid() is null then
    raise exception 'Нет права списывать запчасти' using errcode='42501';
  end if;
  if p_request is null or p_price is null or p_price<0 or p_price<>round(p_price,2) then
    raise exception 'Проверьте номер операции и цену запчасти' using errcode='23514';
  end if;
  perform 1 from repairs where id=p_repair and can_work_at(point_id) for update;
  if not found then raise exception 'Ремонт недоступен' using errcode='42501'; end if;
  select a.operator_id,a.price,x.id,x.repair_id,x.product_id,x.warehouse_id into prior
    from repair_install_requests a join repair_parts x on x.id=a.part_id where a.request_id=p_request;
  if found then
    if (prior.operator_id,prior.price,prior.repair_id,prior.product_id,prior.warehouse_id)
      is distinct from (auth.uid(),p_price,p_repair,p_product,p_wh) then
      raise exception 'Номер операции уже использован' using errcode='23514';
    end if;
    return prior.id;
  end if;
  insert into repair_parts(repair_id,product_id,warehouse_id,name,qty,price)
    values(p_repair,p_product,p_wh,'',1,p_price) returning id into result;
  insert into repair_install_requests values(p_request,auth.uid(),result,p_price);
  return result;
end $$;
revoke all on function public.install_repair_part(uuid,uuid,uuid,uuid,numeric) from public,anon,service_role;
grant execute on function public.install_repair_part(uuid,uuid,uuid,uuid,numeric) to authenticated;

-- Preserve the existing warehouse/quantity guards, including historical return destinations.
-- A direct delete would bypass repair_part_move; reverse by setting returned instead.
drop policy w_rep_p_del on public.repair_parts;
create policy keep_repair_parts on public.repairs as restrictive for delete to authenticated
  using (not exists(select 1 from repair_parts rp where rp.repair_id=repairs.id));
create function public.repair_part_terms() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r repairs; p products;
begin
  select * into r from repairs where id=new.repair_id for update;
  if not found or r.status in ('done','cancel') then
    raise exception 'Ремонт уже закрыт' using errcode='23514';
  end if;
  if can_work_at(r.point_id) is not true then
    raise exception 'Нет доступа к точке ремонта' using errcode='42501';
  end if;
  if tg_op='UPDATE' then
    if (new.cost,new.name,new.id) is distinct from (old.cost,old.name,old.id)
      or (new.price is distinct from old.price and (old.returned or new.returned)) then
      raise exception 'Нельзя изменить проведённую позицию' using errcode='23514';
    end if;
    if new.price is not distinct from old.price then return new; end if;
  end if;
  select * into p from products where id=new.product_id for no key update;
  if not found or new.price not in (0,p.price) or new.price<0 then
    raise exception 'Цена запчасти изменилась. Обновите заказ' using errcode='23514';
  end if;
  if tg_op='INSERT' then
    new.name:=p.name;
    new.cost:=p.cost;
  end if;
  return new;
end $$;
revoke all on function public.repair_part_terms() from public,anon,authenticated,service_role;
create trigger repair_part_terms before insert or update of id,name,cost,price,returned on public.repair_parts
  for each row execute function public.repair_part_terms();

-- Fail the whole transaction on invalid source/destination even for older clients.
create function public.service_doc_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare dest uuid; source uuid;
begin
  if new.status='cancelled' then return new; end if;
  if new.type in ('in','inventory','transfer') then dest:=new.wh_to; end if;
  if new.type in ('writeoff','supret','transfer') then source:=new.wh_from; end if;
  if new.type='transfer' and source=dest then
    raise exception 'Выберите разные склады для перемещения' using errcode='23514';
  end if;
  if not exists(select 1 from points where service_wh in (dest,source)) then return new; end if;
  if has_role('seller') then
    raise exception 'Документы сервиса оформляет сотрудник склада' using errcode='42501';
  end if;
  if (new.type in ('in','inventory','transfer') and dest is null)
    or (new.type in ('writeoff','supret','transfer') and source is null)
    or exists(select 1 from warehouses w left join points pt on pt.id=w.point_id
      where w.id in (dest,source) and (not w.is_active or pt.is_active=false)) then
    raise exception 'Проверьте склады и активность точек' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.service_doc_check() from public,anon,authenticated,service_role;
create trigger service_doc_check before insert or update of type,wh_from,wh_to,status on public.stock_docs
  for each row execute function public.service_doc_check();


-- Direct changes are for drafts. Use post_doc and cancel_doc for movements.
create policy draft_only_insert on public.stock_docs as restrictive for insert to authenticated
  with check (status='draft');
create policy draft_only_update on public.stock_docs as restrictive for update to authenticated
  using (status='draft')
  with check (status='draft');
create policy draft_only_delete on public.stock_docs as restrictive for delete to authenticated
  using (status='draft');
create policy draft_only_insert on public.stock_doc_lines as restrictive for insert to authenticated
  with check (exists(select 1 from stock_docs d where d.id=doc_id and d.status='draft'));
create policy draft_only_update on public.stock_doc_lines as restrictive for update to authenticated
  using (exists(select 1 from stock_docs d where d.id=doc_id and d.status='draft'))
  with check (exists(select 1 from stock_docs d where d.id=doc_id and d.status='draft'));
create policy draft_only_delete on public.stock_doc_lines as restrictive for delete to authenticated
  using (exists(select 1 from stock_docs d where d.id=doc_id and d.status='draft'));

-- Save the original values once per product, including multi-line receipts.
create table public.service_receipt_costs(
  doc_id uuid not null references public.stock_docs(id),
  product_id uuid not null,
  previous_cost numeric(12,2) not null,
  previous_last numeric(12,2),
  posted_cost numeric(12,2),
  posted_last numeric(12,2),
  primary key(doc_id,product_id)
);
alter table public.service_receipt_costs enable row level security;
revoke all on public.service_receipt_costs from public,anon,authenticated,service_role;

-- A delivery is evidence of arrival, not a reservation. Do not infer past allocations.
alter table public.repair_part_requests add column received_qty integer not null default 0
  check (received_qty between 0 and qty);
update public.repair_part_requests set received_qty=qty where status='arrived';
create table public.repair_part_deliveries(
  doc_id uuid not null references public.stock_docs(id),
  request_id uuid not null references public.repair_part_requests(id) on delete cascade,
  qty integer not null check(qty>0),
  primary key(doc_id,request_id)
);
alter table public.repair_part_deliveries enable row level security;
revoke all on public.repair_part_deliveries from public,anon,authenticated,service_role;

create or replace function public.movements_repair_parts() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare q record; remaining integer:=new.qty; allocated integer; doc uuid;
begin
  if new.qty<=0 or new.type not in ('in','transfer_in') then return null; end if;
  select id into doc from stock_docs where num=new.ref and wh_to=new.warehouse_id and type in ('in','transfer');
  if doc is null then return null; end if;
  for q in
    select req.id,req.repair_id,req.qty-req.received_qty needed
    from repair_part_requests req join repairs r on r.id=req.repair_id
    join points pt on pt.id=r.point_id and pt.service_wh=new.warehouse_id
    where req.status='ordered' and req.product_id=new.product_id and r.status not in ('done','cancel')
    order by req.created_at,req.id for update of r,req
  loop
    exit when remaining=0;
    allocated:=least(remaining,q.needed);
    insert into repair_part_deliveries(doc_id,request_id,qty) values(doc,q.id,allocated)
      on conflict(doc_id,request_id) do update set qty=repair_part_deliveries.qty+excluded.qty;
    update repair_part_requests set received_qty=received_qty+allocated,
      status=case when allocated=q.needed then 'arrived' else 'ordered' end,
      arrived_at=case when allocated=q.needed then now() end where id=q.id;
    if allocated=q.needed then perform repair_parts_check(q.repair_id); end if;
    remaining:=remaining-allocated;
  end loop;
  return null;
end $$;

create function public.undo_service_delivery() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare q record;
begin
  for q in
    select c.*,p.cost,p.last_cost from service_receipt_costs c
    join products p on p.id=c.product_id
    where c.doc_id=new.id order by c.product_id for update of p
  loop
    -- Never overwrite later receipts or manual changes to a shared product.
    if (q.cost,q.last_cost) is distinct from (q.posted_cost,q.posted_last) or exists(
      select from stock_movements m join stock_docs d on d.num=m.ref
      where m.product_id=q.product_id and m.type='in' and d.status='posted'
        and m.id>(select max(id) from stock_movements where ref=new.num and type='in' and product_id=q.product_id)
    ) then
      raise exception 'Есть более поздний приход или изменение закупки. Проверьте их перед отменой или оформите возврат поставщику' using errcode='23514';
    end if;
    update products set cost=q.previous_cost,last_cost=q.previous_last where id=q.product_id;
  end loop;
  for q in
    select req.id,req.repair_id,req.product_id,req.status,link.qty,r.num,r.status as repair_status
    from repair_part_deliveries link join repair_part_requests req on req.id=link.request_id
    join repairs r on r.id=req.repair_id
    where link.doc_id=new.id order by r.id,req.id for update of r,req
  loop
    if q.status='cancelled' or q.repair_status='cancel' then continue; end if;
    if q.repair_status='done' or exists(
      select 1 from repair_parts where repair_id=q.repair_id and product_id=q.product_id and not returned
    ) then
      raise exception 'Поступление связано с ремонтом %. Проверьте списанные детали',q.num using errcode='23514';
    end if;
    update repair_part_requests set status='ordered',arrived_at=null,received_qty=received_qty-q.qty where id=q.id;
    update repairs set status='parts',ready_at=null where id=q.repair_id and status<>'parts';
    insert into repair_history(repair_id,status,note) values(q.repair_id,'parts','Отменено поступление по документу '||new.num);
    update tasks set status='cancelled' where ref_type='repair' and ref_id=q.repair_id::text
      and starts_with(auto_key,'rep-parts-'||q.num||'-') and status='open';
  end loop;
  return null;
end $$;
revoke all on function public.undo_service_delivery() from public,anon,authenticated,service_role;
create trigger undo_service_delivery after update of status on public.stock_docs for each row
  when (old.status='posted' and new.status='cancelled') execute function public.undo_service_delivery();

create or replace function public.repair_part_request_set(p_id uuid,p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare q repair_part_requests; r repairs; wh uuid;
begin
  if not has_role('owner','manager','master','seller','storekeeper') then raise exception 'Нет права'; end if;
  select * into r from repairs where id=(select repair_id from repair_part_requests where id=p_id)
    and status not in ('done','cancel') and can_work_at(point_id) for update;
  if not found then raise exception 'Ремонт закрыт или заявка недоступна'; end if;
  select * into q from repair_part_requests where id=p_id for update;
  if q.status=p_status then return; end if;
  if q.status<>'ordered' or p_status is null or p_status not in ('cancelled','arrived') then
    raise exception 'Проверьте статус заявки' using errcode='23514';
  end if;
  if p_status='arrived' and q.product_id is not null then
    select pt.service_wh into wh from points pt join warehouses w on w.id=pt.service_wh
      where pt.id=r.point_id and pt.is_active and w.is_active and w.point_id=pt.id;
    perform 1 from stock where product_id=q.product_id and warehouse_id=wh and qty>=q.qty for share;
    if not found then
      raise exception 'На складе сервиса недостаточно деталей. Проведите приход или перемещение' using errcode='23514';
    end if;
  end if;
  update repair_part_requests set status=p_status,
    received_qty=case when p_status='arrived' then qty else received_qty end,
    arrived_at=case when p_status='arrived' then now() end where id=p_id;
  if p_status='cancelled' then
    insert into repair_history(repair_id,status,note) values(r.id,r.status,'Отменена заявка на запчасть «'||q.name||'»');
  end if;
  perform repair_parts_check(q.repair_id);
end $$;

CREATE OR REPLACE FUNCTION public.repair_parts_check(p_repair uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs;
begin
  select * into r from repairs where id = p_repair for update;
  if r.status <> 'parts' then return; end if;
  if exists (select 1 from repair_part_requests where repair_id = p_repair and status = 'ordered') then return; end if;
  if not exists (select 1 from repair_part_requests where repair_id = p_repair and status = 'arrived') then
    update repairs set status='work' where id=p_repair;
    insert into repair_history(repair_id,status,note) values(p_repair,'work','Ожидающих заявок больше нет');
    return;
  end if;
  update repairs set status = 'work' where id = p_repair;
  insert into repair_history(repair_id, status, note) values (p_repair, 'work', 'Запчасти пришли — можно продолжать ремонт');
  insert into tasks(auto_key, title, due_date, note, customer_id, ref_type, ref_id, point_id, assignee)
  values ('rep-parts-' || r.num || '-' || gen_random_uuid()::text, 'Пришли запчасти для ремонта ' || r.num || ' (' || r.device || ')', current_date,
          (select string_agg(name, ', ') from repair_part_requests where repair_id = p_repair and status = 'arrived'), r.customer_id, 'repair', r.id::text, r.point_id, r.master_id)
  on conflict (auto_key) do nothing;
end $function$;


-- Keep fractional roubles for both serialized and ordinary lines.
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

CREATE OR REPLACE FUNCTION public.repair_part_request(p_repair uuid, p_product uuid, p_name text, p_qty integer DEFAULT 1, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs; v uuid; nm text;
begin
  if not has_role('owner','manager','master','seller') then raise exception 'Нет права'; end if;
  select * into r from repairs where id = p_repair for update;
  if r.id is null or r.status in ('done','cancel') then raise exception 'Ремонт закрыт'; end if;
  if can_work_at(r.point_id) is not true then raise exception 'Нет доступа к точке' using errcode='42501'; end if;
  if p_qty is null or p_qty<1 then raise exception 'Проверьте количество' using errcode='23514'; end if;
  if p_product is not null and not exists(
    select 1 from products pr where pr.id=p_product and not pr.track_serial and not pr.is_archived
      and not exists(
        with recursive family as (
          select id,parent_id,is_device from categories where id=pr.category_id
          union select c.id,c.parent_id,c.is_device from categories c join family f on c.id=f.parent_id
        ) select from family where is_device
      )
  ) then raise exception 'Выберите действующую запчасть' using errcode='23514'; end if;
  nm := coalesce(nullif(trim(p_name),''), (select name from products where id = p_product));
  if nm is null then raise exception 'Укажите запчасть'; end if;
  insert into repair_part_requests(repair_id, product_id, name, qty, note) values (p_repair, p_product, nm, greatest(1, coalesce(p_qty,1)), nullif(trim(p_note),'')) returning id into v;
  if r.status <> 'parts' then update repairs set status = 'parts' where id = p_repair; end if;
  insert into repair_history(repair_id, status, note) values (p_repair, 'parts', 'Заказана запчасть: ' || nm);
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_service_movement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not exists(select 1 from points where service_wh=new.warehouse_id) then return new; end if;
  if new.qty>0 and new.type in ('in','transfer_in','inventory','import')
    and exists(select 1 from products where id=new.product_id and is_archived) then
    raise exception 'Нельзя принять архивную запчасть' using errcode='23514';
  end if;
  if new.type in ('sale','tradein','return') then
    raise exception 'Выберите склад магазина' using errcode='23514';
  end if;
  if (new.type='repair' or (new.qty>0 and new.type in ('in','transfer_in','inventory','import'))) and exists (
    with recursive family as (
      select c.id,c.parent_id,c.is_device from products p join categories c on c.id=p.category_id where p.id=new.product_id
      union select c.id,c.parent_id,c.is_device from categories c join family f on c.id=f.parent_id
    )
    select 1 from family where is_device
    union all select 1 from products where id=new.product_id and track_serial
  ) then
    raise exception 'Устройства и серийные товары принимайте на склад магазина' using errcode='23514';
  end if;
  return new;
end $function$;

-- Recalculate from the posted documents of the order on both posting and reversal.
-- Distribute deliveries across repeated lines for a product only once.
create or replace function public.po_doc_posted() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare po purchase_orders;
begin
  if new.po_id is null or new.type<>'in' or new.status=old.status or new.status not in ('posted','cancelled') then
    return new;
  end if;
  select * into po from purchase_orders where id=new.po_id for update;
  if not found then return new; end if;
  if new.status='posted' and (po.status='cancelled' or (po.wh_id is not null and po.wh_id<>new.wh_to)) then
    raise exception 'Проверьте склад и статус заказа поставщику' using errcode='23514';
  end if;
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

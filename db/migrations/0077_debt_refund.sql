-- Extend v223 create_return without losing weighted restock or changing prior refunds.
-- amount remains gross for sales analytics. Actual payout = amount - debt_offset.
alter table public.returns add column if not exists debt_offset numeric(12,2) not null default 0;

CREATE OR REPLACE FUNCTION public.create_return(p_sale uuid, p_items jsonb, p_amount numeric, p_method pay_method, p_reason text, p_wh uuid DEFAULT NULL::uuid, p_defect boolean DEFAULT false, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s sales; v_ret uuid; v_num text; it jsonb; si sale_items; done_qty int; v_wh uuid; v_shift uuid; left_total int;
  line record; requested int; net_cents bigint; previous_cents bigint := 0;
  assigned_cents bigint; line_cents bigint; max_cents bigint := 0; remaining_cents bigint;
  subtotal_cents bigint;
  offset_amount numeric := 0; obligation debts; full_receipt boolean := true;
begin
  if not has_role('owner','manager','seller') then raise exception 'Нет права оформлять возвраты'; end if;
  select * into s from sales where id = p_sale for update;
  if s.id is null then raise exception 'Продажа не найдена'; end if;
  if can_work_at(coalesce(s.point_id,(select point_id from warehouses where id = s.warehouse_id))) is not true then
    raise exception 'Возврат оформляют на точке, где была продажа' using errcode='42501'; end if;

  if coalesce(s.tradein_amount,0)>0 or nullif(btrim(s.tradein_device),'') is not null then
    if has_role('owner','manager') is not true then
      raise exception 'Возврат с trade-in оформляет управляющий или владелец' using errcode='42501';
    end if;
    if coalesce(p_note,'') !~ '[^[:space:]]' then
      raise exception 'Укажите решение по зачёту trade-in' using errcode='23514';
    end if;
  end if;
  perform 1 from warehouses w
  where w.id=coalesce(p_wh,s.warehouse_id) and w.is_active
    and (has_role('owner','manager') or w.point_id=my_point())
  for share;
  if not found then
    raise exception 'Выберите доступный склад магазина' using errcode='42501';
  end if;
  if p_amount is null or p_amount < 0 or p_amount <> round(p_amount,2) then
    raise exception 'Введите сумму возврата с точностью до копейки' using errcode='23514';
  end if;
  if p_method in ('debt','prepaid') then raise exception 'Верните деньги наличными, картой, QR или переводом'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Выберите товары для возврата'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) j
      where coalesce(j->>'qty','') !~ '^[1-9][0-9]*$' or coalesce(j->>'sale_item_id','') !~ '^[1-9][0-9]*$')
    or (select count(distinct j->>'sale_item_id') from jsonb_array_elements(p_items) j) <> jsonb_array_length(p_items)
    or exists (select 1 from jsonb_array_elements(p_items) j where not exists
        (select 1 from sale_items x where x.sale_id=s.id and x.id=(j->>'sale_item_id')::bigint)) then
    raise exception 'Проверьте позиции и целые количества возврата' using errcode='23514';
  end if;

  -- Hold the sale lock through validation, inventory changes and ledger writes.
  net_cents := (s.total + coalesce(s.tradein_amount,0))*100;
  select net_cents - coalesce(sum(amount)*100,0) into remaining_cents from returns where sale_id=s.id;
  -- Use the same stable order as the browser. Subtract adjacent rounded endpoints
  -- so neither splitting a line nor returning lines out of order loses a kopek.
  for line in
    with items as (
      select x.id,x.qty,(x.qty*x.price-coalesce(x.line_discount,0))*100 as gross
      from sale_items x where x.sale_id=s.id
    )
    select i.*,sum(i.gross) over(order by i.id) as running, sum(i.gross) over() as subtotal,
      (select (j->>'qty')::integer from jsonb_array_elements(p_items) j where (j->>'sale_item_id')::bigint=i.id) as requested
    from items i order by i.id
  loop
    subtotal_cents := line.subtotal;
    assigned_cents := case when subtotal_cents > 0
      then div(2*line.running*net_cents+subtotal_cents,2*subtotal_cents) else 0 end;
    line_cents := assigned_cents - previous_cents;
    previous_cents := assigned_cents;
    requested := line.requested;
    if requested is distinct from line.qty then full_receipt := false; end if;
    if requested is null then continue; end if;
    select coalesce(sum(qty),0) into done_qty from return_items where sale_item_id=line.id;
    if requested > line.qty-done_qty then
      raise exception 'Нельзя вернуть больше, чем продано' using errcode='23514';
    end if;
    max_cents := max_cents
      + div(2::numeric*line_cents*(done_qty+requested)+line.qty,2::numeric*line.qty)
      - div(2::numeric*line_cents*done_qty+line.qty,2::numeric*line.qty);
  end loop;
  max_cents := least(max_cents,greatest(0,remaining_cents));
  -- A cancelled receivable reverses revenue but never leaves the drawer.
  select coalesce(sum(amount),0) into offset_amount from sale_payments where sale_id=s.id and method='debt';
  if offset_amount>0 or exists(select from debts where sale_id=s.id) then
    select * into obligation from debts where sale_id=s.id for update;
    if not full_receipt or max_cents<>s.total*100 or coalesce(s.tradein_amount,0)<>0
       or nullif(btrim(s.tradein_device),'') is not null
       or exists(select from returns where sale_id=s.id)
       or offset_amount<=0 or obligation.id is null or obligation.status<>'open'
       or obligation.direction<>'in' or obligation.kind<>'customer'
       or obligation.customer_id is distinct from s.customer_id or obligation.amount<>offset_amount
       or exists(select from debts where sale_id=s.id and id<>obligation.id)
       or exists(select from fin_ops where debt_id=obligation.id and cancelled_at is null)
       or exists(select from sale_payments where sale_id=s.id and method<>'debt' and (method<>p_method or amount<0))
       or (select coalesce(sum(amount),0) from sale_payments where sale_id=s.id)<>s.total
       or (select coalesce(sum(amount),0) from cash_ops where ref=s.num and type='sale' and method=p_method)<>s.total-offset_amount then
      raise exception 'Проверьте выплату по чеку с долгом. Нужен весь чек, исходный способ оплаты и непогашенный долг. Передайте чек управляющему для сверки.' using errcode='23514';
    end if;
    if p_amount<>s.total-offset_amount then
      raise exception 'Проверьте выплату по чеку с долгом. К выплате % ₽, списать долг % ₽',s.total-offset_amount,offset_amount using errcode='23514';
    end if;
  elsif p_amount*100 > max_cents or (p_amount*100 <> max_cents and not has_role('owner','manager')) then
    raise exception 'Проверьте сумму возврата. Расчётная сумма % ₽', round(max_cents/100::numeric,2) using errcode='23514';
  end if;
  -- Serialize drawer changes on different receipts with each other and close_shift.
  select sh.id into v_shift from shifts sh
    where sh.point_id=coalesce(s.point_id,(select point_id from warehouses where id=s.warehouse_id))
      and sh.status='open' for update;
  if p_method = 'cash' and (v_shift is null or shift_expected_cash(v_shift) < p_amount) then raise exception 'Нет открытой смены или наличных в кассе'; end if;
  v_wh := coalesce(p_wh, s.warehouse_id);
  insert into returns(sale_id,customer_id,amount,debt_offset,method,reason,note,warehouse_id,is_defect,shift_id)
    values (p_sale,s.customer_id,p_amount+offset_amount,offset_amount,p_method,p_reason,p_note,v_wh,p_defect,v_shift) returning id,num into v_ret,v_num;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into si from sale_items where id = (it->>'sale_item_id')::bigint and sale_id = p_sale;
    insert into return_items(return_id,sale_item_id,qty) values (v_ret,si.id,(it->>'qty')::int);
    if si.product_id is not null then
      if not p_defect and si.unit_id is null and si.cost is not null then
        declare weighted_return_qty numeric; incoming numeric := (it->>'qty')::int;
        begin
          perform 1 from products where id=si.product_id for update;
          select coalesce(sum(qty),0) into weighted_return_qty from stock where product_id=si.product_id;
          update products set cost=case when weighted_return_qty>0 then
            round((weighted_return_qty*cost+incoming*si.cost)/(weighted_return_qty+incoming),2)
            else si.cost end
          where id=si.product_id and not track_serial and cost is distinct from si.cost;
        end;
      end if;

    insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (si.product_id,v_wh,'return',(it->>'qty')::int,v_num);
    if p_defect then insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values (si.product_id,v_wh,'writeoff',-(it->>'qty')::int,v_num,'Брак по возврату'); end if;
    end if;
    if si.unit_id is not null then
      update units set status = case when p_defect then 'written_off' else 'in_stock' end::unit_status, warehouse_id = case when p_defect then null else v_wh end,
        sale_item_id = case when p_defect then sale_item_id end, last_ref = v_num where id = si.unit_id;
    end if;
  end loop;
  if offset_amount>0 then
    update debts set status='cancelled',closed_at=now() where id=obligation.id;
    insert into audit_log(action,ref,details) values ('Отмена долга при возврате',obligation.num,v_num||' · '||offset_amount);
  end if;
  if offset_amount=0 or p_amount>0 then
    insert into cash_ops(point_id,shift_id,type,method,amount,ref,note) values (coalesce(s.point_id,(select point_id from warehouses where id=s.warehouse_id)),v_shift,'refund',p_method,-p_amount,v_num,'Возврат по '||s.num);
  end if;
  select coalesce(sum(si2.qty),0) - coalesce((select sum(ri.qty) from return_items ri join sale_items x on x.id=ri.sale_item_id where x.sale_id=p_sale),0)
    into left_total from sale_items si2 where si2.sale_id = p_sale;
  update sales set status = case when left_total <= 0 then 'returned' else 'partial' end where id = p_sale;
  insert into audit_log(action,ref,details) values ('Возврат',v_num,s.num||' · '||p_amount);
  return v_ret;
end $function$;

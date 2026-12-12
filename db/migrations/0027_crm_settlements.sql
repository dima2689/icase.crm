CREATE OR REPLACE FUNCTION public.merge_customers(p_from uuid, p_to uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare a customers; b customers;
begin
  if not has_role('owner','manager') then raise exception 'Объединять клиентов может управляющий или владелец'; end if;
  if p_from = p_to then raise exception 'Это один и тот же клиент'; end if;
  select * into a from customers where id = p_from for update;
  select * into b from customers where id = p_to for update;
  if a.id is null or b.id is null then raise exception 'Клиент не найден'; end if;
  if a.merged_into is not null or b.merged_into is not null then
    raise exception 'Карточка уже объединена. Обновите список клиентов' using errcode='23514';
  end if;
  update customers set merged_into=p_to where merged_into=p_from;
  update tasks set customer_id=p_to where customer_id=p_from;
  update site_orders set customer_id=p_to where customer_id=p_from;
  update site_inquiries set customer_id=p_to where customer_id=p_from;
  update preorders set customer_id=p_to where customer_id=p_from;
  update debts set customer_id=p_to where customer_id=p_from;
  update waitlist set customer_id=p_to where customer_id=p_from;
  update buy_deals set customer_id=p_to where customer_id=p_from;
  update bonus_ops set customer_id=p_to where customer_id=p_from;
  update sales set customer_id = p_to where customer_id = p_from;
  update returns set customer_id = p_to where customer_id = p_from;
  update repairs set customer_id = p_to where customer_id = p_from;
  update products set consignor_id = p_to where consignor_id = p_from;
  update customers set phone = null, merged_into = p_to where id = p_from;
  update customers set note = nullif(concat_ws(E'\n', b.note, a.note), ''),
    tags = array(select distinct unnest(b.tags || a.tags)),
    blacklisted = b.blacklisted or a.blacklisted,
    black_reason = coalesce(nullif(b.black_reason,''),a.black_reason),
    phone2 = coalesce(nullif(b.phone2,''), a.phone, a.phone2) where id = p_to;
  insert into audit_log(action, ref) values ('Объединение клиентов', a.name || ' → ' || b.name);
end $function$;

CREATE OR REPLACE FUNCTION public.repair_pay(p_id uuid, p_amount numeric, p_method pay_method)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs;
begin
  if not has_role('owner','manager','seller','master') then raise exception 'Нет права'; end if;
  select * into r from repairs where id = p_id for update;
  if r.status in ('done','cancel') then raise exception 'Ремонт уже закрыт'; end if;
  if coalesce(p_amount,0) <= 0 or p_amount <> round(p_amount,2) then raise exception 'Укажите сумму'; end if;
  perform repair_cash(r, 'prepay', p_method, p_amount, 'Предоплата');
end $function$;

CREATE OR REPLACE FUNCTION public.preorder_pay(p_id uuid, p_amount numeric, p_method pay_method)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare o preorders;
begin
  if not has_role('owner','manager','seller') then raise exception 'Нет права'; end if;
  select * into o from preorders where id = p_id for update;
  if o.status not in ('waiting','arrived') then raise exception 'Предзаказ закрыт'; end if;
  if coalesce(p_amount,0) <= 0 or p_amount <> round(p_amount,2) then raise exception 'Укажите сумму'; end if;
  if preorder_paid(o.num) + p_amount > o.price then raise exception 'Внесено будет больше цены (% ₽)', round(o.price,2); end if;
  perform preorder_cash(o, 'prepay', p_method, p_amount, 'Доплата за предзаказ');
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Доплата по предзаказу', o.num, round(p_amount,2)::text || ' ₽');
end $function$;

CREATE OR REPLACE FUNCTION public.preorder_cancel(p_id uuid, p_refund numeric, p_method pay_method, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare o preorders; paid numeric; nxt uuid;
begin
  if not has_role('owner','manager','seller') then raise exception 'Нет права'; end if;
  select * into o from preorders where id = p_id for update;
  if o.status not in ('waiting','arrived') then raise exception 'Предзаказ уже закрыт'; end if;
  paid := preorder_paid(o.num);
  p_refund := coalesce(p_refund, paid);
  if p_refund <> round(p_refund,2) or p_refund < 0 or p_refund > paid then raise exception 'Вернуть можно от 0 до % ₽', round(paid,2); end if;
  if p_refund < paid and not has_role('owner','manager') then raise exception 'Удержать часть предоплаты может только управляющий'; end if;
  if p_refund > 0 then perform preorder_cash(o, 'refund', p_method, -p_refund, 'Возврат предоплаты'); end if;
  update preorders set status = 'cancelled', closed_at = now(), closed_by = auth.uid(), cancel_reason = nullif(trim(p_reason),''), unit_id = null where id = o.id;
  update tasks set status = 'cancelled' where auto_key = 'po-arrived-' || o.num and status = 'open';
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Предзаказ отменён', o.num,
    concat_ws(' · ', 'возврат ' || round(p_refund,2)::text || ' ₽', case when p_refund < paid then 'удержано ' || round(paid - p_refund,2)::text || ' ₽' end, nullif(trim(p_reason),'')));
  if o.unit_id is not null then
    update units set status = 'in_stock', last_ref = o.num where id = o.unit_id and status = 'reserved';   -- триггер отдаст экземпляр следующему предзаказу
  else
    select id into nxt from preorders where product_id = o.product_id and status = 'waiting' order by created_at limit 1;
    if nxt is not null then perform preorder_try_reserve(nxt); end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.repair_issue(p_id uuid, p_final numeric, p_payments jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs; paid numeric; due numeric; got numeric; x jsonb;
begin
  if not has_role('owner','manager','seller','master') then raise exception 'Нет права'; end if;
  select * into r from repairs where id = p_id for update;
  if r.status in ('done','cancel') then raise exception 'Ремонт уже закрыт'; end if;
  if r.id is null then raise exception 'Ремонт не найден'; end if;
  if p_final is null or p_final < 0 or p_final <> round(p_final,2) then raise exception 'Неверная сумма'; end if;
  if not has_role('owner','manager') and r.warranty_of is null and p_final < repair_total(p_id) then
    raise exception 'Скидку на ремонт даёт управляющий: итог не может быть меньше % ₽', round(repair_total(p_id),2); end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) e where e->>'method' in ('debt','prepaid')) then
    raise exception 'Выберите способ: наличные, карта, QR или перевод'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) e where (e->>'amount')::numeric > 0)
     and exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) e where (e->>'amount')::numeric < 0) then
    raise exception 'В одной выдаче нельзя и принимать, и возвращать деньги'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) e
      where (e->>'amount')::numeric is distinct from round((e->>'amount')::numeric,2)
         or e->>'amount' is null) then
    raise exception 'Укажите оплату с точностью до копейки' using errcode='23514';
  end if;
  paid := repair_paid(p_id); due := round(p_final - paid, 2);
  select coalesce(sum((e->>'amount')::numeric),0) into got from jsonb_array_elements(coalesce(p_payments,'[]')) e;
  if got <> due then raise exception 'Остаток %, а внесено %', due, got using errcode='23514'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_payments,'[]')) loop
    perform repair_cash(r, case when (x->>'amount')::numeric < 0 then 'refund' else 'repair' end::cashop_type, (x->>'method')::pay_method, (x->>'amount')::numeric,
      case when (x->>'amount')::numeric < 0 then 'Возврат переплаты' else 'Оплата при выдаче' end);
  end loop;
  update repairs set status = 'done', final_price = p_final, closed_at = now(), ready_at = coalesce(ready_at, now()) where id = p_id;
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Ремонт выдан', r.num, p_final::text || ' ₽');
end $function$;

CREATE OR REPLACE FUNCTION public.create_sale(p_wh uuid, p_customer uuid, p_items jsonb, p_payments jsonb, p_discount numeric DEFAULT 0, p_tradein_device text DEFAULT NULL::text, p_tradein_amount numeric DEFAULT 0, p_tradein_imei text DEFAULT NULL::text, p_channel sale_channel DEFAULT 'store'::sale_channel)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare v_sale uuid; v_num text; v_sub numeric := 0; v_total numeric; v_paid numeric; it jsonb; p products; u units; v_cost numeric;
        v_point uuid := (select point_id from warehouses where id = p_wh); v_shift uuid; v_si bigint;
        st settings; v_ti uuid; v_cat uuid; v_code text;
begin
  if not has_role('owner','manager','seller') then raise exception 'Нет права продавать'; end if;
  if p_channel = 'store' and not can_work_at(v_point) then raise exception 'Вы не можете продавать с этой точки'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'В чеке нет товаров'; end if;
  if coalesce(p_discount,0) < 0 or coalesce(p_tradein_amount,0) < 0 then raise exception 'Скидка и зачёт trade-in не могут быть отрицательными'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) x where coalesce((x->>'amount')::numeric,0) < 0) then raise exception 'Сумма оплаты не может быть отрицательной'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) x where x->>'method' = 'debt') and coalesce(current_setting('icase.sale_debt', true),'') <> '1' then
    raise exception 'Продажа в долг оформляется через «В долг» с телефоном покупателя'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) x where x->>'method' = 'prepaid') and coalesce(current_setting('icase.sale_trusted', true),'') <> '1' then
    raise exception 'Оплата «предоплатой» возможна только при выдаче предзаказа'; end if;
  v_shift := current_shift(v_point);
  select * into st from settings where id = 1;
  if st.require_shift and v_shift is null and p_channel = 'store' then raise exception 'Откройте кассовую смену'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if nullif(it->>'product_id','') is null then  -- произвольная позиция: товар или услуга не из справочника
      if nullif(trim(coalesce(it->>'name','')),'') is null then raise exception 'Укажите название произвольной позиции'; end if;
      if coalesce((it->>'qty')::numeric,0) < 1 or (it->>'qty')::numeric <> trunc((it->>'qty')::numeric) or coalesce((it->>'price')::numeric,-1) < 0
         or coalesce((it->>'discount')::numeric,0) < 0 or coalesce((it->>'discount')::numeric,0) > (it->>'qty')::numeric * (it->>'price')::numeric then
        raise exception 'Проверьте количество, цену и скидку «%»', it->>'name'; end if;
      v_sub := v_sub + (it->>'qty')::int * (it->>'price')::numeric - coalesce((it->>'discount')::numeric,0);
      continue;
    end if;
    select * into p from products where id = (it->>'product_id')::uuid;
    if p.id is null then raise exception 'Товар не найден'; end if;
    if coalesce((it->>'qty')::numeric,0) < 1 or (it->>'qty')::numeric <> trunc((it->>'qty')::numeric) then raise exception 'Проверьте количество «%»', p.name; end if;
    if coalesce((it->>'price')::numeric,-1) < 0 or coalesce((it->>'discount')::numeric,0) < 0
       or coalesce((it->>'discount')::numeric,0) > (it->>'qty')::numeric * (it->>'price')::numeric then raise exception 'Проверьте цену и скидку «%»', p.name; end if;
    if not has_role('owner','manager','storekeeper') and coalesce(current_setting('icase.sale_trusted', true),'') <> '1'
       and abs((it->>'price')::numeric - coalesce((select nullif(un.price,0) from units un where un.id = nullif(it->>'unit_id','')::uuid), p.price)) >= 0.01 then
      raise exception 'Цену «%» меняет только управляющий — дайте скидку', p.name; end if;
    v_cost := p.cost;
    if p.track_serial then
      if nullif(it->>'unit_id','') is null then raise exception 'Выберите IMEI / серийный номер для «%»', p.name; end if;
      if (it->>'qty')::int <> 1 then raise exception 'Серийный товар продаётся по одной штуке'; end if;
      select cost into v_cost from units where id = (it->>'unit_id')::uuid;
    end if;
    if (it->>'price')::numeric - coalesce((it->>'discount')::numeric,0)/(it->>'qty')::int < coalesce(v_cost,0) and not has_role('owner','manager') then
      raise exception '«%» дешевле закупки: нужно разрешение управляющего', p.name; end if;
    v_sub := v_sub + (it->>'qty')::int * (it->>'price')::numeric - coalesce((it->>'discount')::numeric,0);
  end loop;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments,'[]')) e
      where (e->>'amount')::numeric is distinct from round((e->>'amount')::numeric,2)
         or e->>'amount' is null) then
    raise exception 'Укажите оплату с точностью до копейки' using errcode='23514';
  end if;
  if coalesce(p_discount,0) > v_sub then raise exception 'Скидка больше суммы чека'; end if;
  v_total := greatest(0, v_sub - p_discount - p_tradein_amount);
  select coalesce(sum((x->>'amount')::numeric),0) into v_paid from jsonb_array_elements(p_payments) x;
  if v_paid <> v_total then raise exception 'Оплата % не равна сумме чека %', v_paid, v_total using errcode='23514'; end if;
  perform set_config('icase.sale_trusted','',true); perform set_config('icase.sale_debt','',true); -- сброс флагов доверия
  insert into sales(point_id,warehouse_id,shift_id,customer_id,channel,subtotal,discount,tradein_device,tradein_imei,tradein_amount,total)
    values (v_point,p_wh,v_shift,p_customer,p_channel,v_sub,p_discount,p_tradein_device,p_tradein_imei,p_tradein_amount,v_total) returning id,num into v_sale,v_num;
  for it in select * from jsonb_array_elements(p_items) loop
    if nullif(it->>'product_id','') is null then
      insert into sale_items(sale_id,product_id,name,kind,serial,qty,price,line_discount,cost,warranty_months)
        values (v_sale,null,trim(it->>'name'),case when it->>'kind'='goods' then 'goods' else 'service' end,nullif(trim(coalesce(it->>'serial','')),''),
          (it->>'qty')::int,(it->>'price')::numeric,coalesce((it->>'discount')::numeric,0),
          case when has_role('owner','manager') then coalesce((it->>'cost')::numeric,0) else 0 end,coalesce((it->>'warranty')::int,0));
      continue;
    end if;
    select * into p from products where id = (it->>'product_id')::uuid;
    u := null;
    if p.track_serial then
      select * into u from units where id = (it->>'unit_id')::uuid for update;
      if u.id is null or u.product_id <> p.id or u.status <> 'in_stock' or u.warehouse_id is distinct from p_wh then
        raise exception 'IMEI/SN % нет в наличии на складе «%»', coalesce(u.imei,u.serial_no,'?'), (select name from warehouses where id = p_wh);
      end if;
    end if;
    insert into sale_items(sale_id,product_id,unit_id,name,serial,qty,price,line_discount,cost,warranty_months,condition,battery_health,kit)
      values (v_sale,p.id,u.id,p.name,coalesce(u.imei,u.serial_no,p.serial),(it->>'qty')::int,(it->>'price')::numeric,coalesce((it->>'discount')::numeric,0),coalesce(u.cost,p.cost),
        case when exists(select 1 from categories c where c.id=p.category_id and (c.is_device or exists(select 1 from categories pc where pc.id=c.parent_id and pc.is_device)))
             then coalesce(nullif(p.warranty_months,0), st.device_warranty_months) else p.warranty_months end,
        coalesce(u.condition,p.condition),coalesce(u.battery_health,p.battery_health),coalesce(u.kit,p.kit))
      returning id into v_si;
    if u.id is not null then update units set status = 'sold', warehouse_id = null, sale_item_id = v_si, last_ref = v_num where id = u.id; end if;
    insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (p.id,p_wh,'sale',-(it->>'qty')::int,v_num);
  end loop;
  insert into sale_payments(sale_id,method,amount) select v_sale,(x->>'method')::pay_method,(x->>'amount')::numeric from jsonb_array_elements(p_payments) x;
  insert into cash_ops(shift_id,type,method,amount,ref) select v_shift,'sale',(x->>'method')::pay_method,(x->>'amount')::numeric,v_num from jsonb_array_elements(p_payments) x where (x->>'amount')::numeric <> 0;
  if p_tradein_device is not null then
    select id into v_cat from categories where is_device and parent_id is null order by name limit 1;
    v_code := nullif(trim(coalesce(p_tradein_imei,'')),'');
    insert into products(name,category_id,condition,serial,cost,price,description,track_serial)
      values (p_tradein_device,v_cat,'Б/у хорошее',null,p_tradein_amount,p_tradein_amount,'Trade-in по '||v_num,v_code is not null) returning id into v_ti;
    if v_code is not null then
      perform unit_receive(v_ti, p_wh, case when v_code ~ '^\d{15}$' then jsonb_build_object('imei',v_code) else jsonb_build_object('serial_no',v_code) end, p_tradein_amount, v_num);
    end if;
    insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (v_ti,p_wh,'tradein',1,v_num);
  end if;
  insert into integration_jobs(target,action,payload) values ('kassa','sale_receipt',jsonb_build_object('sale_id',v_sale));
  insert into audit_log(action,ref,details) values ('Продажа',v_num,v_total::text);
  return v_sale;
end $function$;

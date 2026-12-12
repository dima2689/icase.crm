-- Keep repair intake, work, inventory and settlement in the same transaction as their parent operation.

CREATE OR REPLACE FUNCTION public.repair_cash(r repairs, p_type cashop_type, p_method pay_method, p_amount numeric, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare s uuid := current_shift(r.point_id); st settings;
begin
  if coalesce(p_amount,0) = 0 then return; end if;
  if p_method is null or p_method not in ('cash','card','sbp','transfer') or p_amount <> round(p_amount,2) then
    raise exception 'Проверьте сумму и способ расчёта' using errcode='23514';
  end if;
  if s is not null then
    perform 1 from shifts where id=s and status='open' for update;
    if not found then raise exception 'Смена закрыта. Проверьте кассу'; end if;
  end if;
  select * into st from settings where id = 1;
  if s is null and (st.require_shift or p_method = 'cash') then raise exception 'Откройте кассовую смену на точке'; end if;
  insert into cash_ops(shift_id, point_id, type, method, amount, ref, note) values (s, r.point_id, p_type, p_method, p_amount, r.num, p_note);
end $function$;

CREATE OR REPLACE FUNCTION public.repair_create(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs; item jsonb;
  est numeric := coalesce(nullif(p->>'estimate','')::numeric,0);
  advance numeric := coalesce(nullif(p->>'prepay','')::numeric,0);
begin
  if not has_role('owner','manager','seller','master') then raise exception 'Нет права принимать ремонт'; end if;
  if nullif(p->>'customer_id','') is null then raise exception 'Укажите клиента'; end if;
  if coalesce(trim(p->>'device'),'') = '' then raise exception 'Укажите устройство'; end if;
  if coalesce(trim(p->>'problem'),'') = '' then raise exception 'Опишите неисправность'; end if;
  if est<0 or est<>round(est,2) or advance<0 or advance<>round(advance,2)
     or (est>0 and advance>est) or nullif(p->>'warranty_days','')::int<0 then
    raise exception 'Проверьте оценку, предоплату и срок гарантии' using errcode='23514';
  end if;
  insert into repairs(id,model_id,checklist,point_id, customer_id, device, imei, problem, kit, appearance, device_pass, master_id, master, estimate, due_date, warranty_days, source, warranty_of)
  values (coalesce(nullif(p->>'request_id','')::uuid,gen_random_uuid()),nullif(p->>'model_id','')::uuid,
    coalesce(p->'checklist','{}'::jsonb),coalesce(nullif(p->>'point_id','')::uuid, my_point()), (p->>'customer_id')::uuid, trim(p->>'device'), nullif(trim(p->>'imei'),''), trim(p->>'problem'),
    nullif(p->>'kit',''), nullif(p->>'appearance',''), nullif(p->>'device_pass',''), nullif(p->>'master_id','')::uuid,
    (select full_name from staff where id = nullif(p->>'master_id','')::uuid), est,
    nullif(p->>'due_date','')::date, coalesce(nullif(p->>'warranty_days','')::int, (select repair_warranty_days from settings where id=1)),
    nullif(p->>'source',''), nullif(p->>'warranty_of','')::uuid)
  returning * into r;
  for item in select value from jsonb_array_elements(p->'services') loop
    insert into repair_services(repair_id,service_id,name,price,qty)
    select r.id,s.id,s.name,sp.price,1 from service_prices sp join services s on s.id=sp.service_id
    where sp.model_id=r.model_id and s.id=(item->>'service_id')::uuid and s.is_active
      and sp.price=(item->>'price')::numeric and sp.price>=0;
    if not found then raise exception 'Прайс изменился. Обновите работы по модели'; end if;
  end loop;
  if repair_total(r.id)>0 and advance>repair_total(r.id) then
    raise exception 'Предоплата превышает стоимость ремонта' using errcode='23514';
  end if;
  if advance > 0 then
    perform repair_cash(r, 'prepay', coalesce(nullif(p->>'prepay_method',''),'cash')::pay_method, advance, 'Предоплата');
  end if;
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Принят в ремонт', r.num, r.device);
  return r.id;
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
  if r.id is null then raise exception 'Ремонт не найден'; end if;
  if repair_total(p_id)>0 and repair_paid(p_id)+p_amount>repair_total(p_id) then
    raise exception 'Предоплата превышает остаток по ремонту' using errcode='23514';
  end if;
  perform repair_cash(r, 'prepay', p_method, p_amount, 'Предоплата');
end $function$;

CREATE OR REPLACE FUNCTION public.repair_cancel(p_id uuid, p_reason text, p_fee numeric, p_method pay_method)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs; paid numeric; back numeric;
begin
  if not has_role('owner','manager','seller','master') then raise exception 'Нет права'; end if;
  select * into r from repairs where id = p_id for update;
  if r.status in ('done','cancel') then raise exception 'Ремонт уже закрыт'; end if;
  if p_method in ('debt','prepaid') then raise exception 'Выберите способ: наличные, карта, QR или перевод'; end if;
  if r.id is null then raise exception 'Ремонт не найден'; end if;
  if p_fee<0 or p_fee<>round(p_fee,2) then
    raise exception 'Проверьте стоимость диагностики' using errcode='23514';
  end if;
  update repair_part_requests set status='cancelled' where repair_id=p_id and status='ordered';
  paid := repair_paid(p_id); back := round(paid - coalesce(p_fee,0), 2);
  if back > 0 then perform repair_cash(r, 'refund', coalesce(p_method,'cash'), -back, 'Возврат предоплаты');
  elsif back < 0 then perform repair_cash(r, 'repair', coalesce(p_method,'cash'), -back, 'Оплата диагностики'); end if;
  update repair_parts set returned = true where repair_id = p_id and not returned;
  update repairs set status = 'cancel', cancel_reason = nullif(p_reason,''), diag_fee = coalesce(p_fee,0), final_price = coalesce(p_fee,0), closed_at = now() where id = p_id;
  insert into audit_log(staff_id, action, ref, details) values (auth.uid(), 'Ремонт отменён', r.num, coalesce(p_reason,''));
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
  if exists (select 1 from repair_part_requests where repair_id=p_id and status='ordered') then
    raise exception 'Отметьте поступление запчастей или отмените заявку' using errcode='23514';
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

CREATE OR REPLACE FUNCTION public.repair_update(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs; ns repair_status;
begin
  if not has_role('owner','manager','seller','master') then raise exception 'Нет права'; end if;
  select * into r from repairs where id = p_id for update;
  if r.id is null then raise exception 'Ремонт не найден'; end if;
  if r.status in ('done','cancel') and not has_role('owner','manager') then raise exception 'Ремонт закрыт — менять может управляющий'; end if;
  ns := coalesce(nullif(p->>'status','')::repair_status, r.status);
  if ns in ('done','cancel') and ns <> r.status then raise exception 'Закрыть ремонт можно только выдачей или отменой'; end if;
  if nullif(p->>'warranty_days','')::integer < 0
    or nullif(p->>'estimate','')::numeric < 0
    or nullif(p->>'estimate','')::numeric <> round(nullif(p->>'estimate','')::numeric,2) then
    raise exception 'Проверьте срок гарантии и оценку' using errcode='23514';
  end if;
  if ns='ready' and r.status<>'ready' then
    if exists (select 1 from repair_part_requests where repair_id=p_id and status='ordered') then
      raise exception 'Отметьте поступление запчастей или отмените заявку' using errcode='23514';
    end if;
  end if;
  update repairs set
    device = coalesce(nullif(trim(p->>'device'),''), device), imei = case when p ? 'imei' then nullif(trim(p->>'imei'),'') else imei end,
    problem = coalesce(nullif(trim(p->>'problem'),''), problem), kit = case when p ? 'kit' then nullif(p->>'kit','') else kit end,
    appearance = case when p ? 'appearance' then nullif(p->>'appearance','') else appearance end,
    device_pass = case when p ? 'device_pass' then nullif(p->>'device_pass','') else device_pass end,
    diagnosis = case when p ? 'diagnosis' then nullif(p->>'diagnosis','') else diagnosis end,
    estimate = coalesce(nullif(p->>'estimate','')::numeric, estimate), due_date = case when p ? 'due_date' then nullif(p->>'due_date','')::date else due_date end,
    master_id = case when p ? 'master_id' then nullif(p->>'master_id','')::uuid else master_id end,
    master = case when p ? 'master_id' then (select full_name from staff where id = nullif(p->>'master_id','')::uuid) else master end,
    approved = case when p ? 'approved' then (p->>'approved')::boolean else approved end,
    approved_sum = case when p ? 'approved_sum' then nullif(p->>'approved_sum','')::numeric else approved_sum end,
    warranty_days = coalesce(nullif(p->>'warranty_days','')::int, warranty_days),
    status = ns, ready_at = case when ns = 'ready' and r.status <> 'ready' then now() when ns <> 'ready' and ns not in ('done') then null else ready_at end
  where id = p_id;
  if nullif(p->>'note','') is not null then insert into repair_history(repair_id, status, note) values (p_id, ns, p->>'note'); end if;
end $function$;

CREATE OR REPLACE FUNCTION public.repair_part_request_set(p_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare q repair_part_requests;
begin
  if not has_role('owner','manager','master','seller','storekeeper') then raise exception 'Нет права'; end if;
  if p_status not in ('arrived','cancelled','ordered') then raise exception 'Неверный статус'; end if;
  perform 1 from repairs where id=(select repair_id from repair_part_requests where id=p_id)
    and status not in ('done','cancel') for update;
  if not found then raise exception 'Ремонт закрыт или заявка не найдена'; end if;
  select * into q from repair_part_requests where id = p_id for update;
  if q.id is null then raise exception 'Заявка не найдена'; end if;
  update repair_part_requests set status = p_status, arrived_at = case when p_status = 'arrived' then now() else arrived_at end where id = p_id;
  perform repair_parts_check(q.repair_id);
end $function$;

CREATE OR REPLACE FUNCTION public.movements_repair_parts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare q record; n int := new.qty; reps uuid[] := '{}';
begin
  if new.qty > 0 and new.type in ('in','transfer_in','return') then
    for q in select id, repair_id, qty from repair_part_requests where product_id = new.product_id and status = 'ordered'
      and exists (select 1 from repairs r where r.id=repair_part_requests.repair_id and r.status not in ('done','cancel'))
      order by created_at,id for update loop
      exit when n < q.qty;
      update repair_part_requests set status = 'arrived', arrived_at = now() where id = q.id;
      n := n - q.qty; reps := reps || q.repair_id;
    end loop;
    if array_length(reps,1) > 0 then perform repair_parts_check(x) from unnest(reps) x; end if;
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.repair_set(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
declare r repairs; sp service_prices; part products; wh uuid;
begin
  if not has_role('owner','manager','seller','master') then raise exception 'Нет права'; end if;
  select * into r from repairs where id = p_id for update;
  if r.id is null then raise exception 'Ремонт не найден'; end if;
  if r.status in ('done','cancel') and not has_role('owner','manager') and not (p ? 'checklist' and r.status = 'done' and r.closed_at > now() - interval '1 hour') then
    raise exception 'Ремонт закрыт'; end if;
  -- A model-price button adds its work and optional part as one operation.
  if p ? 'model_service' then
    if r.status in ('done','cancel') then raise exception 'Ремонт закрыт'; end if;
    select * into sp from service_prices where model_id=(p->>'model_id')::uuid
      and service_id=(p->>'model_service')::uuid and price=(p->>'price')::numeric and price>=0;
    if not found then raise exception 'Прайс изменился. Обновите работы по модели'; end if;
    if sp.part_product_id is distinct from nullif(p->>'part_id','')::uuid then
      raise exception 'Запчасть в прайсе изменилась. Обновите карточку' using errcode='23514';
    end if;
    if exists(select 1 from repair_services where repair_id=p_id and service_id=sp.service_id) then
      raise exception 'Работа уже добавлена';
    end if;
    insert into repair_services(repair_id,service_id,name,price,qty)
      select r.id,id,name,sp.price,1 from services where id=sp.service_id and is_active;
    if not found then raise exception 'Работа недоступна'; end if;
    if sp.part_product_id is not null then
      select * into part from products where id=sp.part_product_id;
      wh := nullif(p->>'warehouse_id','')::uuid;
      if wh is null then
        perform repair_part_request(p_id,part.id,null,1,null);
      elsif has_role('owner','manager','master') then
        if not exists(select 1 from warehouses where id=wh and is_active and point_id=r.point_id) then
          raise exception 'Проверьте склад ремонта';
        end if;
        insert into repair_parts(repair_id,product_id,warehouse_id,name,qty,price,cost)
          values(p_id,part.id,wh,part.name,1,0,part.cost);
      end if;
    end if;
  end if;
  update repairs set
    checklist = case when p ? 'checklist' then checklist || (p->'checklist') else checklist end,
    model_id = case when p ? 'model_id' then nullif(p->>'model_id','')::uuid else model_id end
  where id = p_id;
end $function$;

-- Only committed advances receive an acknowledgement. Retries reuse the form ID.
create table public.repair_payment_requests (
  request_id uuid primary key,
  repair_id uuid not null references public.repairs(id),
  operator_id uuid not null,
  amount numeric(12,2) not null,
  method public.pay_method not null,
  recorded_at timestamptz not null default now()
);
alter table public.repair_payment_requests enable row level security;
revoke all on public.repair_payment_requests from public, anon, authenticated, service_role;

create function public.repair_pay_once(p_request uuid,p_id uuid,p_amount numeric,p_method public.pay_method)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or has_role('owner','manager','seller','master') is not true
    or can_work_at((select point_id from repairs where id=p_id)) is not true then
    raise exception 'Проверьте доступ к ремонту' using errcode='42501';
  end if;
  -- Lock the parent before the foreign key check, including concurrent advances.
  perform 1 from repairs where id=p_id for update;
  insert into repair_payment_requests(request_id,repair_id,operator_id,amount,method)
  values(p_request,p_id,auth.uid(),p_amount,p_method) on conflict (request_id) do nothing;
  if found then
    perform repair_pay(p_id,p_amount,p_method);
  elsif not exists(select 1 from repair_payment_requests where request_id=p_request and operator_id=auth.uid()
                    and repair_id=p_id and amount=p_amount and method=p_method) then
    raise exception 'Предоплата уже записана с другими данными. Проверьте историю ремонта' using errcode='23514';
  end if;
end $$;
revoke all on function public.repair_pay_once(uuid,uuid,numeric,public.pay_method) from public, anon, authenticated, service_role;
grant execute on function public.repair_pay_once(uuid,uuid,numeric,public.pay_method) to authenticated;

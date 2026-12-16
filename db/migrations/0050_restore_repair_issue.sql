-- 0047 replaced the settlement and parts checks from 0029 with the old base function.
-- Restore 0029 so that upgrades and clean installs enforce the same rules.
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

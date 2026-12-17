-- The payroll period can differ from the cash movement date. Legacy operations
-- without an explicit period continue to count in the month of op_date.
alter table public.fin_ops add column payroll_month date
  check (extract(day from payroll_month) = 1);

create or replace function public.fin_op_create_payee(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; pt uuid; pl fin_plans; req uuid:=nullif(p->>'request_id','')::uuid;
  employee uuid:=nullif(p->>'payee_staff','')::uuid; period_start date; paid numeric(12,2);
begin
  if has_role('owner','manager') is not true then raise exception 'Только владелец или управляющий'; end if;
  if req is not null then
    insert into fin_op_requests(request_id,operator_id,payload_hash) values(req,auth.uid(),md5(p::text))
      on conflict (request_id) do nothing;
    if not found then
      select f.id into v from fin_op_requests r join fin_ops f on f.id=r.operation_id
        where r.request_id=req and r.operator_id=auth.uid() and r.payload_hash=md5(p::text) and f.cancelled_at is null;
      if found then return v; end if;
      raise exception 'Операция уже обработана. Проверьте историю платежей' using errcode='23514';
    end if;
  end if;
  if (p->>'amount')::numeric <> round((p->>'amount')::numeric,2) then
    raise exception 'Укажите сумму до копейки' using errcode='23514';
  end if;
  if employee is not null or p ? 'payroll_month' then
    if employee is null or p->>'kind' is distinct from 'out' or nullif(p->>'plan_id','') is not null
       or nullif(p->>'debt_id','') is not null then
      raise exception 'Проверьте получателя и тип выплаты' using errcode='23514';
    end if;
    -- Lock before reading the paid total; a retry with the same request_id
    -- already returned above, even if the outstanding balance has changed.
    perform 1 from staff where id=employee for update;
    if not found then raise exception 'Сотрудник не найден' using errcode='23514'; end if;
    if p ? 'payroll_month' then
      if coalesce(p->>'payroll_month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
        raise exception 'Проверьте месяц зарплаты' using errcode='23514';
      end if;
      period_start:=((p->>'payroll_month')||'-01')::date;
      select coalesce(sum(amount),0) into paid from fin_ops
        where payee_staff=employee and kind='out' and cancelled_at is null
          and coalesce(payroll_month,op_date)>=period_start
          and coalesce(payroll_month,op_date)<period_start+interval '1 month';
      if paid is distinct from (p->>'expected_paid')::numeric then
        raise exception 'Выплаты изменились. Обновите расчёт зарплаты' using errcode='23514';
      end if;
    end if;
  end if;
  if nullif(p->>'plan_id','') is not null then
    select * into pl from fin_plans where id=(p->>'plan_id')::uuid for update;
    if not found or not pl.is_active or pl.kind is distinct from p->>'kind'
       or (p ? 'plan_date' and pl.next_date is distinct from (p->>'plan_date')::date) then
      raise exception 'Платёж уже проведён или план изменился. Обновите список платежей' using errcode='23514';
    end if;
  end if;
  v := fin_op_create(p);
  if req is not null then update fin_op_requests set operation_id=v where request_id=req; end if;
  select coalesce(nullif(p->>'point_id','')::uuid, (select a.point_id from fin_accounts a join fin_ops o on o.account_id = a.id where o.id = v and a.kind = 'drawer')) into pt;
  update fin_ops set payee_staff = employee, payroll_month = period_start, point_id = pt, channel = nullif(p->>'channel','') where id = v;
  return v;
end $$;

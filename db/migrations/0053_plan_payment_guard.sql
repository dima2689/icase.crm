-- A retry of the same form after a lost response must return the original operation.
create table public.fin_op_requests (
  request_id uuid primary key,
  operator_id uuid not null,
  payload_hash text not null,
  operation_id uuid references public.fin_ops(id) on delete cascade
);
alter table public.fin_op_requests enable row level security;
revoke all on public.fin_op_requests from public, anon, authenticated, service_role;

create or replace function public.fin_op_create_payee(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; pt uuid; pl fin_plans; req uuid:=nullif(p->>'request_id','')::uuid;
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
  -- Check the installment shown in the dialog while holding the plan lock.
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
  update fin_ops set payee_staff = nullif(p->>'payee_staff','')::uuid, point_id = pt, channel = nullif(p->>'channel','') where id = v;
  return v;
end $$;

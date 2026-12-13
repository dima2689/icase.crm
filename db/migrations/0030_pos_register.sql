-- One committed result per form. No direct client access to request data.
create table if not exists public.pos_register_requests (
  request_id uuid primary key,
  operator_id uuid not null,
  point_id uuid not null,
  kind text not null,
  payload jsonb not null,
  result text not null,
  created_at timestamptz not null default now()
);
alter table public.pos_register_requests enable row level security;
revoke all on public.pos_register_requests from public, anon, authenticated, service_role;

create or replace function public.pos_shift_operation(
  p_request uuid, p_point uuid, p_shift uuid, p_kind text, p_amount numeric,
  p_note text, p_expected numeric default null
) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  previous pos_register_requests;
  payload_data jsonb:=jsonb_build_array(p_shift,p_amount,p_note,p_expected);
  sh shifts;
  balance numeric(12,2);
  label text;
begin
  if auth.uid() is null or has_role('owner','manager','seller') is not true
    or can_work_at(p_point) is not true
    or (p_kind='out' and has_role('owner','manager') is not true) then
    raise exception 'Нет права на эту операцию' using errcode='42501';
  end if;
  if p_request is null or p_kind is null or p_kind not in ('open','close','in','out')
    or p_amount is null or p_amount<0 or p_amount>=10000000000 or p_amount<>round(p_amount,2)
    or (p_kind in ('in','out') and (p_amount=0 or coalesce(btrim(p_note),'')='')) then
    raise exception 'Проверьте данные кассовой операции' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into previous from pos_register_requests where request_id=p_request;
  if found then
    if previous.operator_id<>auth.uid() or previous.point_id is distinct from p_point
      or previous.kind<>p_kind or previous.payload<>payload_data then
      raise exception 'Операция уже проведена с другими данными' using errcode='23505';
    end if;
    return previous.result;
  end if;

  if p_kind='open' then
    perform 1 from points where id=p_point and is_active for update;
    if not found or p_shift is not null or exists(select 1 from shifts where point_id=p_point and status='open') then
      raise exception 'Проверьте точку и открытую смену' using errcode='23514';
    end if;
    insert into shifts(point_id,open_cash) values(p_point,p_amount) returning * into sh;
    label:='Открытие смены';
  else
    select * into sh from shifts where id=p_shift and point_id=p_point and status='open' for update;
    if not found then
      raise exception 'Смена изменилась. Обновите кассу' using errcode='23514';
    end if;
    balance:=shift_expected_cash(sh.id);
    if p_kind='close' then
      if p_expected is distinct from balance then
        raise exception 'Остаток изменился. Обновите кассу и пересчитайте наличные' using errcode='23514';
      end if;
      perform close_shift(p_point,p_amount,btrim(p_note));
      label:='Закрытие смены';
    else
      if p_kind='out' and p_amount>balance then
        raise exception 'В кассе нет столько наличных' using errcode='23514';
      end if;
      insert into cash_ops(point_id,shift_id,type,method,amount,ref,note)
        values(p_point,sh.id,case when p_kind='in' then 'cashin'::cashop_type else 'cashout'::cashop_type end,
          'cash',case when p_kind='in' then p_amount else -p_amount end,sh.num,p_note);
      label:=case when p_kind='in' then 'Внесение' else 'Изъятие' end;
    end if;
  end if;
  insert into audit_log(staff_id,action,ref,details)
    values(auth.uid(),label,sh.num,concat_ws(' · ',p_amount::text||' ₽',nullif(p_note,''),
      case when p_kind='close' and p_amount<>balance then 'расхождение '||(p_amount-balance)::text end));
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),p_point,p_kind,payload_data,sh.num);
  return sh.num;
end $$;
revoke all on function public.pos_shift_operation(uuid,uuid,uuid,text,numeric,text,numeric) from public,anon,authenticated,service_role;
grant execute on function public.pos_shift_operation(uuid,uuid,uuid,text,numeric,text,numeric) to authenticated;

-- Online-only tenders have no offline queue. Keep sync_pos_sale and old clients unchanged.
create or replace function public.create_pos_sale_once(
  p_request uuid, p_point uuid, p_shift uuid, p jsonb, p_bonus numeric default 0
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  previous pos_register_requests;
  payload_data jsonb:=jsonb_build_array(p_shift,p,p_bonus);
  active_shift uuid;
  sale uuid;
begin
  if auth.uid() is null or has_role('owner','manager','seller') is not true or can_work_at(p_point) is not true then
    raise exception 'Проверьте кассира и точку' using errcode='42501';
  end if;
  if p_request is null then raise exception 'Укажите номер операции' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into previous from pos_register_requests where request_id=p_request;
  if found then
    if previous.operator_id<>auth.uid() or previous.point_id is distinct from p_point
      or previous.kind<>'sale' or previous.payload<>payload_data then
      raise exception 'Чек уже проведён с другими данными' using errcode='23505';
    end if;
    return previous.result::uuid;
  end if;
  perform 1 from points where id=p_point and is_active for share;
  if not found then raise exception 'Точка недоступна' using errcode='23514'; end if;
  select id into active_shift from shifts where point_id=p_point and status='open' for share;
  if active_shift is distinct from p_shift then
    raise exception 'Смена изменилась. Проверьте чек' using errcode='23514';
  end if;
  sale:=create_pos_sale(p_point,p,p_bonus);
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),p_point,'sale',payload_data,sale::text);
  return sale;
end $$;
revoke all on function public.create_pos_sale_once(uuid,uuid,uuid,jsonb,numeric) from public,anon,authenticated,service_role;
grant execute on function public.create_pos_sale_once(uuid,uuid,uuid,jsonb,numeric) to authenticated;

create or replace function public.pos_return_once(
  p_request uuid, p_shift uuid, p_sale uuid, p_items jsonb, p_amount numeric,
  p_method pay_method, p_reason text, p_wh uuid, p_defect boolean, p_note text
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  previous pos_register_requests;
  payload_data jsonb:=jsonb_build_array(p_shift,p_sale,p_items,p_amount,p_method,p_reason,p_wh,p_defect,p_note);
  pt uuid;
  active_shift uuid;
  refund uuid;
begin
  if auth.uid() is null or has_role('owner','manager','seller') is not true then
    raise exception 'Нет права на возврат' using errcode='42501';
  end if;
  if p_request is null then raise exception 'Укажите номер операции' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select coalesce(s.point_id,w.point_id) into pt from sales s left join warehouses w on w.id=s.warehouse_id
    where s.id=p_sale for update of s;
  if pt is null or can_work_at(pt) is not true then
    raise exception 'Нет доступа к точке продажи' using errcode='42501';
  end if;
  select * into previous from pos_register_requests where request_id=p_request;
  if found then
    if previous.operator_id<>auth.uid() or previous.point_id<>pt
      or previous.kind<>'return' or previous.payload<>payload_data then
      raise exception 'Возврат уже проведён с другими данными' using errcode='23505';
    end if;
    return previous.result::uuid;
  end if;
  perform 1 from points where id=pt for share;
  select id into active_shift from shifts where point_id=pt and status='open' for update;
  if active_shift is distinct from p_shift then
    raise exception 'Смена изменилась. Проверьте возврат' using errcode='23514';
  end if;
  refund:=create_return(p_sale,p_items,p_amount,p_method,p_reason,p_wh,p_defect,p_note);
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),pt,'return',payload_data,refund::text);
  return refund;
end $$;
revoke all on function public.pos_return_once(uuid,uuid,uuid,jsonb,numeric,pay_method,text,uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.pos_return_once(uuid,uuid,uuid,jsonb,numeric,pay_method,text,uuid,boolean,text) to authenticated;

-- Resolve a lost acknowledgement before testing a possibly refreshed balance or stock.
create or replace function public.pos_register_result(p_request uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  return (select result from pos_register_requests where request_id=p_request
    and operator_id=auth.uid() and can_work_at(point_id));
end $$;
revoke all on function public.pos_register_result(uuid) from public,anon,authenticated,service_role;
grant execute on function public.pos_register_result(uuid) to authenticated;

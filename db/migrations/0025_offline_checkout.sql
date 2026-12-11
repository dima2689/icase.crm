-- One immutable acknowledgement per device-generated request. Only the RPC can write.
create table public.pos_receipt_requests (
  request_id uuid primary key,
  operator_id uuid not null,
  point_id uuid not null,
  shift_id uuid not null,
  confirmed_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  payload jsonb not null,
  sale_id uuid not null unique references public.sales(id)
);
alter table public.pos_receipt_requests enable row level security;
revoke all on public.pos_receipt_requests from public, anon, authenticated, service_role;

create function public.sync_pos_sale(p_request uuid, p_operator uuid, p_point uuid, p_shift uuid,
                                    p_confirmed timestamptz, p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  previous public.pos_receipt_requests%rowtype;
  result_id uuid;
begin
  if auth.uid() is null or auth.uid() is distinct from p_operator
    or public.has_role('owner','manager','seller') is not true
    or public.can_work_at(p_point) is not true then
    raise exception 'Проверьте кассира и доступ к точке' using errcode = '42501';
  end if;
  if p_request is null or p_confirmed is null or p is null then
    raise exception 'Неполные данные чека' using errcode = '23514';
  end if;
  -- Serialize concurrent retries, including two tabs. Acknowledgements survive shift close.
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into previous from public.pos_receipt_requests where request_id = p_request;
  if found then
    if previous.operator_id is distinct from p_operator or previous.point_id is distinct from p_point
      or previous.shift_id is distinct from p_shift or previous.confirmed_at is distinct from p_confirmed
      or previous.payload is distinct from p then
      raise exception 'Номер локального чека уже использован с другими данными' using errcode = '23505';
    end if;
    return previous.sale_id;
  end if;
  perform 1 from public.shifts where id = p_shift and point_id = p_point and status = 'open' for share;
  if not found then
    raise exception 'Исходная смена закрыта или изменилась. Нужна сверка' using errcode = '23514';
  end if;
  if jsonb_typeof(p->'p_payments') is distinct from 'array' or jsonb_array_length(p->'p_payments') = 0
    or exists (select 1 from jsonb_array_elements(p->'p_payments') x
      where coalesce(x->>'method','') not in ('cash','card','sbp') or coalesce((x->>'amount')::numeric,0) <= 0)
    or coalesce((p->>'p_tradein_amount')::numeric,0) <> 0 or nullif(p->>'p_tradein_device','') is not null then
    raise exception 'Способ оплаты недоступен для отложенной отправки' using errcode = '23514';
  end if;
  result_id := public.create_pos_sale(p_point, p, 0);
  insert into public.pos_receipt_requests(request_id, operator_id, point_id, shift_id, confirmed_at, payload, sale_id)
    values (p_request,p_operator,p_point,p_shift,p_confirmed,p,result_id);
  return result_id;
end $$;
revoke all on function public.sync_pos_sale(uuid,uuid,uuid,uuid,timestamptz,jsonb) from public, anon, service_role;
grant execute on function public.sync_pos_sale(uuid,uuid,uuid,uuid,timestamptz,jsonb) to authenticated;

-- Take the shift lock before reading expected cash so an in-flight sale is included.
create or replace function public.close_shift(p_point uuid, p_counted numeric, p_note text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare s uuid; e numeric;
begin
  if public.has_role('owner','manager','seller') is not true then raise exception 'Закрыть смену может продавец, управляющий или владелец'; end if;
  if public.can_work_at(p_point) is not true then raise exception 'Нет доступа к этой точке'; end if;
  select id into s from public.shifts where point_id = p_point and status = 'open' for update;
  if s is null then raise exception 'Нет открытой смены на точке'; end if;
  e := public.shift_expected_cash(s);
  if abs(p_counted - e) >= 1 and coalesce(p_note,'') = '' then raise exception 'Опишите причину расхождения %', p_counted - e; end if;
  update public.shifts set status='closed', closed_by=auth.uid(), closed_at=now(), counted_cash=p_counted, expected_cash=e, diff=p_counted-e, close_note=p_note where id = s;
end $$;

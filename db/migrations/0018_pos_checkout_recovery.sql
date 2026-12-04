-- A committed checkout and its recovery reference must survive together.
-- The private row contains no receipt body or customer/IMEI fields.
create table public.pos_checkout_recovery (
  staff_id uuid not null,
  request_id uuid not null,
  point_id uuid not null,
  payload_sha256 bytea,
  sale_id uuid references public.sales(id),
  check ((sale_id is null) = (payload_sha256 is null)),
  created_at timestamptz not null default now(),
  primary key (staff_id, request_id)
);
alter table public.pos_checkout_recovery enable row level security;
revoke all on public.pos_checkout_recovery from public, anon, authenticated, service_role;

create function public.pos_checkout_lock(p_point uuid, p_request uuid)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := auth.uid();
begin
  if actor is null or p_request is null or p_point is null
     or not public.has_role('owner','manager','seller')
     or public.can_work_at(p_point) is not true then
    raise exception 'Нет доступа к этому чеку' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('icase-pos:' || actor::text || ':' || p_request::text,0));
  return actor;
end;
$$;
revoke all on function public.pos_checkout_lock(uuid,uuid) from public, anon, authenticated, service_role;

-- A cashier can look for the committed receipt without attempting another sale.
create function public.pos_checkout_result(p_point uuid, p_request uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pos_checkout_lock(p_point,p_request); recovered public.pos_checkout_recovery;
begin
  select * into recovered from public.pos_checkout_recovery a
   where a.staff_id=actor and a.request_id=p_request and a.point_id=p_point;
  if not found then return jsonb_build_object('state','missing'); end if;
  if recovered.sale_id is null then return jsonb_build_object('state','cancelled'); end if;
  return jsonb_build_object('state','committed','sale_id',recovered.sale_id);
end;
$$;

create function public.create_pos_sale_once(p_point uuid, p_request uuid, p jsonb, p_bonus numeric default 0)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pos_checkout_lock(p_point,p_request);
        prior public.pos_checkout_recovery;
        fingerprint bytea;
        finished uuid;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Не задан состав кассового чека' using errcode='22023';
  end if;
  fingerprint := sha256(convert_to(jsonb_build_array(p, coalesce(p_bonus,0))::text,'UTF8'));
  select * into prior from public.pos_checkout_recovery a
   where a.staff_id=actor and a.request_id=p_request;
  if found then
    if prior.point_id <> p_point then
      raise exception 'Состав сохранённой попытки не совпадает. Сверьте чек.' using errcode='22023';
    end if;
    if prior.sale_id is null then
      raise exception 'Эта попытка отменена и не может быть проведена' using errcode='22023';
    end if;
    if prior.payload_sha256 <> fingerprint then
      raise exception 'Состав сохранённой попытки не совпадает. Сверьте чек.' using errcode='22023';
    end if;
    -- Do not re-check today's warehouse for the receipt already committed.
    return prior.sale_id;
  end if;
  -- The normal point, assigned warehouse, shift, payment and stock guards
  -- still run for an attempt that has never been committed.
  finished := public.create_pos_sale(p_point,p,coalesce(p_bonus,0));
  insert into public.pos_checkout_recovery(staff_id,request_id,point_id,payload_sha256,sale_id)
    values(actor,p_request,p_point,fingerprint,finished);
  return finished;
end;
$$;
-- Cancel only an unrecorded attempt, under the same lock. A delayed initial
-- request carrying this ID can no longer post. Never cancel a posted receipt.
create function public.pos_checkout_cancel_pending(p_point uuid, p_request uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pos_checkout_lock(p_point,p_request);
        prior public.pos_checkout_recovery;
begin
  select * into prior from public.pos_checkout_recovery a
   where a.staff_id=actor and a.request_id=p_request;
  if found then
    if prior.point_id <> p_point then
      raise exception 'Нет доступа к этому чеку' using errcode='42501';
    end if;
    if prior.sale_id is not null then
      return jsonb_build_object('state','committed','sale_id',prior.sale_id);
    end if;
  else
    insert into public.pos_checkout_recovery(staff_id,request_id,point_id) values(actor,p_request,p_point);
  end if;
  return jsonb_build_object('state','cancelled');
end;
$$;
revoke all on function public.pos_checkout_result(uuid,uuid), public.create_pos_sale_once(uuid,uuid,jsonb,numeric),
  public.pos_checkout_cancel_pending(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.pos_checkout_result(uuid,uuid), public.create_pos_sale_once(uuid,uuid,jsonb,numeric),
  public.pos_checkout_cancel_pending(uuid,uuid) to authenticated;

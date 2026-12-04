create or replace function public.create_pos_sale(p_point uuid, p jsonb, p_bonus numeric default 0)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  receipt record;
begin
  if not public.has_role('owner', 'manager', 'seller') or public.can_work_at(p_point) is not true then
    raise exception 'Вы не можете продавать с этой точки' using errcode = '42501';
  end if;

  select * into receipt from jsonb_to_record(p) as checkout(
    p_wh uuid, p_customer uuid, p_items jsonb, p_payments jsonb, p_discount numeric,
    p_tradein_device text, p_tradein_amount numeric, p_tradein_imei text, p_due date
  );
  perform 1 from public.points pt
  where pt.id = p_point and pt.is_active and pt.cash_wh = receipt.p_wh
  for share;
  if not found then
    raise exception 'Для точки нужен действующий склад кассы' using errcode = '23514';
  end if;

  perform 1 from public.warehouses w
  where w.id = receipt.p_wh and w.point_id = p_point and w.is_active
  for share;
  if not found then
    raise exception 'Для точки нужен действующий склад кассы' using errcode = '23514';
  end if;

  if coalesce(p_bonus, 0) <> 0 then
    return public.create_sale_bonus(p_bonus, p);
  end if;
  if exists (select 1 from jsonb_array_elements(receipt.p_payments) payment where payment->>'method' = 'debt') then
    return public.create_sale_debt(
      receipt.p_wh, receipt.p_customer, receipt.p_items, receipt.p_payments, coalesce(receipt.p_discount, 0),
      receipt.p_tradein_device, coalesce(receipt.p_tradein_amount, 0), receipt.p_tradein_imei, receipt.p_due
    );
  end if;
  return public.create_sale(
    receipt.p_wh, receipt.p_customer, receipt.p_items, receipt.p_payments, coalesce(receipt.p_discount, 0),
    receipt.p_tradein_device, coalesce(receipt.p_tradein_amount, 0), receipt.p_tradein_imei, 'store'
  );
end;
$$;

revoke execute on function public.create_pos_sale(uuid, jsonb, numeric) from public, anon, service_role;
grant execute on function public.create_pos_sale(uuid, jsonb, numeric) to authenticated;

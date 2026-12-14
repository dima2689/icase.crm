-- Both clients and pos_return_once use this lock and refund calculation.
-- Stop on unexpected function drift rather than replacing another installation's logic.
do $migration$
declare
  src text:=pg_get_functiondef('public.create_return(uuid,jsonb,numeric,public.pay_method,text,uuid,boolean,text)'::regprocedure);
  validation text:='  if p_amount is null or p_amount < 0 or p_amount <> round(p_amount,2) then';
  ledger text:='insert into cash_ops(shift_id,type,method,amount,ref,note) values (v_shift,';
begin
  if strpos(src,validation)=0 or strpos(src,ledger)=0 or strpos(src,'where id = p_sale for update')=0 then
    raise exception 'Unexpected create_return body, compare with 0026';
  end if;
  src:=replace(src,validation,$check$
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
$check$||validation);
  src:=replace(src,ledger,'insert into cash_ops(point_id,shift_id,type,method,amount,ref,note) values (coalesce(s.point_id,(select point_id from warehouses where id=s.warehouse_id)),v_shift,');
  execute src;
end $migration$;

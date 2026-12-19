-- A legacy request has no identity. Do not accept a potentially repeated payment.
create or replace function public.preorder_pay(p_id uuid, p_amount numeric, p_method pay_method)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  raise exception 'Обновите CRM и сверьте доплаты по предзаказу. Эта версия не поддерживает безопасный повтор.' using errcode='23514';
end $$;

create or replace function public.preorder_pay_once(p_request uuid, p_id uuid, p_amount numeric, p_method pay_method)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  o preorders;
  prior pos_register_requests;
  args jsonb:=jsonb_build_array(p_id,p_amount,p_method);
begin
  if has_role('owner','manager','seller') is not true then
    raise exception 'Нет права принимать доплату' using errcode='42501';
  end if;
  if exists(select from staff where id=auth.uid() and role<>'owner' and 'sale'=any(denied_access)) then
    raise exception 'Операция запрещена индивидуальными правами сотрудника. Обратитесь к владельцу.' using errcode='42501';
  end if;
  if p_request is null or p_method is null or p_method not in ('cash','card','sbp','transfer')
     or coalesce(p_amount,0)<=0 or p_amount<>round(p_amount,2) or p_amount>=10000000000 then
    raise exception 'Проверьте код операции, сумму и способ оплаты' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  select * into o from preorders where id=p_id for update;
  if o.id is null or can_work_at(o.point_id) is not true then
    raise exception 'Нет доступа к предзаказу на этой точке' using errcode='42501';
  end if;
  select * into prior from pos_register_requests where request_id=p_request;
  if found then
    if prior.kind<>'preorder_pay' or prior.operator_id is distinct from auth.uid()
       or prior.point_id is distinct from o.point_id or prior.payload<>args then
      raise exception 'Код операции уже использован с другими данными. Сверьте доплаты' using errcode='23505';
    end if;
    return prior.result::uuid;
  end if;
  if o.status not in ('waiting','arrived') then raise exception 'Предзаказ закрыт' using errcode='23514'; end if;
  if preorder_paid(o.num)+p_amount>o.price then
    raise exception 'Внесено будет больше цены (% ₽)',round(o.price,2) using errcode='23514';
  end if;
  perform preorder_cash(o,'prepay',p_method,p_amount,'Доплата за предзаказ');
  insert into audit_log(staff_id,action,ref,details)
    values(auth.uid(),'Доплата по предзаказу',o.num,round(p_amount,2)::text||' ₽');
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),o.point_id,'preorder_pay',args,p_request::text);
  return p_request;
end $$;
revoke all on function public.preorder_pay_once(uuid,uuid,numeric,pay_method) from public,anon,authenticated,service_role;
grant execute on function public.preorder_pay_once(uuid,uuid,numeric,pay_method) to authenticated;

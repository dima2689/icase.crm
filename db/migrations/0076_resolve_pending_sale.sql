-- Only after the operator has checked settlement. Never cancel a committed sale.
create or replace function public.pos_resolve_sale(p_request uuid, p_point uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  previous public.pos_register_requests;
begin
  if auth.uid() is null or has_role('owner','manager','seller') is not true
     or can_work_at(p_point) is not true or p_point is null or p_request is null
     or exists(select 1 from staff where id=auth.uid() and role<>'owner' and 'sale'=any(denied_access)) then
    raise exception 'Проверьте кассира и точку' using errcode='42501';
  end if;
  -- Same critical section as create_pos_sale_once. Its kind check rejects late POSTs.
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into previous from pos_register_requests where request_id=p_request;
  if found then
    if previous.operator_id<>auth.uid() or previous.point_id is distinct from p_point
       or previous.kind not in ('sale','sale_closed') then
      raise exception 'Проверьте код операции' using errcode='42501';
    end if;
    return previous.result;
  end if;
  insert into pos_register_requests(request_id,operator_id,point_id,kind,payload,result)
    values(p_request,auth.uid(),p_point,'sale_closed','{}','closed');
  return 'closed';
end $$;
revoke all on function public.pos_resolve_sale(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.pos_resolve_sale(uuid,uuid) to authenticated;

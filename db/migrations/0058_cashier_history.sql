-- The general activity feed is bounded. Filter the cashier history before
-- paging, with a stable cursor even when several events share a timestamp.
create index if not exists audit_cashier_history_idx on public.audit_log(created_at desc,id desc)
  where action like 'Касса: %';

create or replace function public.cashier_history(
  p_shift uuid, p_from timestamptz, p_until timestamptz, p_staff uuid,
  p_action text, p_query text, p_before_at timestamptz, p_before_id bigint
) returns table(event_id text, at_time timestamptz, employee text, event_name text, location_ref text, description text)
language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare shift_number text; separators text:='. '||chr(160)||chr(8239);
  needle text:=translate(lower(p_query),separators,',');
begin
  if has_role('owner','manager') is not true then raise insufficient_privilege; end if;
  if p_shift is not null then
    select num into strict shift_number from shifts where id=p_shift;
  elsif p_from is null or p_until is null or p_from>=p_until then
    raise exception 'Проверьте даты журнала' using errcode='22023';
  end if;
  return query
    select a.id::text,a.created_at,s.full_name::text,a.action,a.ref,a.details
      from audit_log a left join staff s on s.id=a.staff_id
      where a.action like 'Касса: %'
        and (p_shift is null or (a.entity='shift' and a.entity_id=p_shift)
          -- Before v162 ref contained the point name and the unique shift number.
          or (a.entity_id is null and (a.ref=shift_number or right(a.ref,length(shift_number)+3)=' · '||shift_number)))
        and (p_from is null or a.created_at>=p_from) and (p_until is null or a.created_at<p_until)
        and (p_staff is null or a.staff_id=p_staff) and (p_action is null or a.action=p_action)
        and (nullif(needle,'') is null or strpos(translate(lower(concat_ws(' ',a.action,a.ref,a.details,s.full_name)),
          separators,','),needle)>0)
        and (p_before_at is null or (a.created_at,a.id)<(p_before_at,p_before_id))
      order by a.created_at desc,a.id desc limit 51;
end $$;
revoke all on function public.cashier_history(uuid,timestamptz,timestamptz,uuid,text,text,timestamptz,bigint) from public,anon,service_role;
grant execute on function public.cashier_history(uuid,timestamptz,timestamptz,uuid,text,text,timestamptz,bigint) to authenticated;

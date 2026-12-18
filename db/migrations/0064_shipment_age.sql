-- Keep the v171 RPC and visibility rules. A partial receipt changes updated_at,
-- but the clock for goods still in transit starts at the original dispatch.
create or replace function public.shipment_board(p_offset integer default 0,p_archive boolean default false,p_state text default '',p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare local_only boolean:=has_role('seller'); branch uuid:=my_point(); q text:=upper(trim(coalesce(p_query,'')));
begin
  if not has_role('owner','manager','storekeeper','seller') then raise insufficient_privilege; end if;
  if length(q)>200 then raise exception 'Сократите запрос до 200 символов' using errcode='23514'; end if;
  return jsonb_build_object('stores',coalesce((
    select jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'local',not local_only or w.point_id=branch) order by w.name)
    from warehouses w join points pt on pt.id=w.point_id and pt.is_active
    where retail_warehouse(w.id) and (not local_only or pt.cash_wh=w.id)
  ),'[]'),'docs',coalesce((
    select jsonb_agg(jsonb_build_object('id',d.id,'num','МП-'||d.seq,'src',d.src,'dst',d.dst,'fromName',d.a,'toName',d.b,
      'roadHours',floor(extract(epoch from statement_timestamp()-d.sent_at)/3600),
      'state',d.state,'revision',d.revision,'history',case when local_only then
        (select jsonb_agg(jsonb_build_object('action',e->'action','at',e->'at','qty',e->'qty',
           'note',case when e->>'by'=auth.uid()::text then e->'note' end) order by n) from jsonb_array_elements(d.history) with ordinality h(e,n)) else d.history end,
      'mine',d.author=auth.uid(),'lines',(select jsonb_agg(jsonb_build_object('product',l.product,'name',p.name,'serial',l.serial,
        'qty',l.qty,'received',l.received,'labels',case when local_only then '[]'::jsonb else l.labels end,
        'receivedIds',case when local_only then '{}'::uuid[] else l.received_ids end) order by p.name,p.id)
        from shipment_lines l join products p on p.id=l.product where l.shipment=d.id))
      order by case when p_state='aged' then d.sent_at end,d.updated_at desc,d.id)
    from (select s.*,a.name a,b.name b,dispatch.sent_at from store_shipments s join warehouses a on a.id=s.src join warehouses b on b.id=s.dst
      left join lateral (
        select (e->>'at')::timestamptz sent_at from jsonb_array_elements(s.history) e
        where s.state in ('sent','partial') and e->>'action'='send' limit 1
      ) dispatch on true
      where (not local_only or b.point_id=branch) and (s.state in ('received','loss','cancelled'))=p_archive
        and (p_state='' or s.state=p_state or (p_state='road' and s.state in ('sent','partial'))
          or (p_state='aged' and dispatch.sent_at<=statement_timestamp()-interval '48 hours'))
        and (q='' or q in (s.seq::text,'МП-'||s.seq) or exists(
          select from shipment_lines sl join products pr on pr.id=sl.product where sl.shipment=s.id and (
            strpos(upper(pr.name),q)>0 or q in (upper(pr.sku),upper(pr.barcode)) or
            case when local_only then false else exists(
              select from jsonb_array_elements(sl.labels) u where q in (upper(u->>'imei'),upper(u->>'imei2'),upper(u->>'sn'))
            ) end)))
      order by case when p_state='aged' then dispatch.sent_at end,s.updated_at desc,s.id limit 51 offset greatest(0,p_offset)) d
  ),'[]'));
end $$;
revoke all on function public.shipment_board(integer,boolean,text,text) from public,anon,authenticated,service_role;
grant execute on function public.shipment_board(integer,boolean,text,text) to authenticated;

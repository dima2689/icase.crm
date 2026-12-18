-- A shipment has two separate ledger legs. Outstanding quantities belong to
-- the manifest, never to a sellable or inventory-countable warehouse.
alter type public.unit_status add value if not exists 'in_transit';
create table public.store_shipments (
  id uuid primary key,
  seq bigint generated always as identity unique,
  src uuid not null references public.warehouses,
  dst uuid not null references public.warehouses,
  state text not null default 'requested' check(state in ('requested','packed','sent','partial','received','cancelled','loss')),
  author uuid not null references public.staff,
  revision integer not null default 0,
  history jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  check(src<>dst)
);
create table public.shipment_lines (
  shipment uuid references public.store_shipments,
  product uuid references public.products,
  qty integer not null check(qty between 1 and 100000),
  received integer not null default 0 check(received between 0 and qty),
  serial boolean not null,
  packed_ids uuid[] not null default '{}',
  received_ids uuid[] not null default '{}',
  labels jsonb not null default '[]',
  primary key(shipment,product)
);
alter table public.store_shipments enable row level security;
alter table public.shipment_lines enable row level security;
revoke all on table public.store_shipments,public.shipment_lines from public,anon,authenticated,service_role;
revoke all on sequence public.store_shipments_seq_seq from public,anon,authenticated,service_role;
create index store_shipments_dst_idx on public.store_shipments(dst,updated_at desc);
create index shipment_units_idx on public.shipment_lines using gin(packed_ids);

-- No edit, re-receipt, trade-in or direct status change can claim a parcel.
-- The transition must already be recorded on the locked manifest.
create function public.guard_shipped_unit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op<>'INSERT' and old.status::text='in_transit' then
    if tg_op='DELETE' or new.product_id<>old.product_id or new.id<>old.id or
       not exists(select from shipment_lines l join store_shipments d on d.id=l.shipment
         where l.packed_ids @> array[old.id] and old.last_ref='МП-'||d.seq and new.last_ref=old.last_ref
           and ((d.state in ('sent','partial') and old.id=any(l.received_ids) and new.status='in_stock' and new.warehouse_id=d.dst)
             or (d.state='loss' and not(old.id=any(l.received_ids)) and new.status='written_off' and new.warehouse_id is null))) then
      raise exception 'Устройство в пути. Откройте перемещение %',old.last_ref using errcode='23514';
    end if;
  elsif tg_op<>'DELETE' and new.status::text='in_transit' then
    if tg_op='INSERT' or old.status<>'in_stock' or new.warehouse_id is not null or
       not exists(select from shipment_lines l join store_shipments d on d.id=l.shipment
         where l.packed_ids @> array[new.id] and l.product=new.product_id and d.src=old.warehouse_id
           and d.state='packed' and new.last_ref='МП-'||d.seq and current_setting('icase.dispatch',true)=d.id::text) then
      raise exception 'Сначала оформите отправку' using errcode='23514';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.guard_shipped_unit() from public,anon,authenticated,service_role;
create trigger guard_shipped_unit before insert or update or delete on public.units
  for each row execute function public.guard_shipped_unit();

-- Sellers get a destination-scoped list and a name-only directory for routing.
-- Other branches' stock, staff directory, costs and manifests remain private.
create function public.shipment_board(p_offset integer default 0,p_archive boolean default false,p_state text default '') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare local_only boolean:=has_role('seller'); branch uuid:=my_point();
begin
  if not has_role('owner','manager','storekeeper','seller') then raise insufficient_privilege; end if;
  return jsonb_build_object('stores',coalesce((
    select jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'local',not local_only or w.point_id=branch) order by w.name)
    from warehouses w join points pt on pt.id=w.point_id and pt.is_active
    where retail_warehouse(w.id) and (not local_only or pt.cash_wh=w.id)
  ),'[]'),'docs',coalesce((
    select jsonb_agg(jsonb_build_object('id',d.id,'num','МП-'||d.seq,'src',d.src,'dst',d.dst,'fromName',d.a,'toName',d.b,
      'state',d.state,'revision',d.revision,'history',case when local_only then
        (select jsonb_agg(jsonb_build_object('action',e->'action','at',e->'at','qty',e->'qty',
           'note',case when e->>'by'=auth.uid()::text then e->'note' end) order by n) from jsonb_array_elements(d.history) with ordinality h(e,n)) else d.history end,
      'mine',d.author=auth.uid(),'lines',(select jsonb_agg(jsonb_build_object('product',l.product,'name',p.name,'serial',l.serial,
        'qty',l.qty,'received',l.received,'labels',case when local_only then '[]'::jsonb else l.labels end,
        'receivedIds',case when local_only then '{}'::uuid[] else l.received_ids end) order by p.name,p.id)
        from shipment_lines l join products p on p.id=l.product where l.shipment=d.id)) order by d.updated_at desc,d.id)
    from (select s.*,a.name a,b.name b from store_shipments s join warehouses a on a.id=s.src join warehouses b on b.id=s.dst
      where (not local_only or b.point_id=branch) and (s.state in ('received','loss','cancelled'))=p_archive
        and (p_state='' or s.state=p_state or (p_state='road' and s.state in ('sent','partial')))
      order by s.updated_at desc,s.id limit 51 offset greatest(0,p_offset)) d
  ),'[]'));
end $$;
revoke all on function public.shipment_board(integer,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.shipment_board(integer,boolean,text) to authenticated;

-- Compact projection for replenishment. Never count a request as stock.
create function public.shipment_supply() returns table(src uuid,dst uuid,product_id uuid,qty bigint,dispatched boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.src,d.dst,l.product,sum(l.qty-l.received),d.state in ('sent','partial')
  from store_shipments d join shipment_lines l on l.shipment=d.id
  where (select has_role('owner','manager','storekeeper')) and d.state in ('requested','packed','sent','partial') and l.qty>l.received
  group by 1,2,3,5 order by 1,2,3,5
$$;
revoke all on function public.shipment_supply() from public,anon,authenticated,service_role;
grant execute on function public.shipment_supply() to authenticated;

create function public.shipment_action(p_id uuid,p_revision integer,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d store_shipments; l shipment_lines; pr products; u units; item jsonb; lines jsonb:=p_data->'lines';
  privileged boolean:=has_role('owner','manager','storekeeper'); code text; ids uuid[]; matches uuid[];
  v_labels jsonb; qty_now integer; moved integer:=0; remaining integer; doc_num text; next_state text;
  note text:=trim(coalesce(p_data->>'note','')); log_items jsonb:='[]';
begin
  if not privileged and not has_role('seller') then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('request','pack','send','receive','cancel','loss') or length(note)>500 then
    raise exception 'Проверьте операцию и комментарий' using errcode='23514';
  end if;
  if p_action='request' then
    if not privileged and not exists(select from points where id=my_point() and is_active and cash_wh=(p_data->>'dst')::uuid) then
      raise insufficient_privilege using message='Можно запросить товар только на свою кассу';
    end if;
    insert into store_shipments(id,src,dst,author) values(p_id,(p_data->>'src')::uuid,(p_data->>'dst')::uuid,auth.uid()) returning * into d;
  else
    select * into d from store_shipments where id=p_id for update;
    if d.id is null or (not privileged and not (p_action='cancel' and d.author=auth.uid() and d.state='requested'
       and exists(select from warehouses where id=d.dst and point_id=my_point()))) then raise insufficient_privilege; end if;
  end if;
  if d.revision is distinct from p_revision then raise exception 'Перемещение изменилось. Откройте его заново' using errcode='23514'; end if;
  if has_role('storekeeper') and my_point() is not null and not exists(
    select from warehouses where id=case when p_action in ('request','receive') then d.dst else d.src end and point_id=my_point()
  ) then raise insufficient_privilege using message='Операция доступна сотруднику соответствующей точки'; end if;
  doc_num:='МП-'||d.seq;
  if p_action='cancel' and d.state in ('requested','packed') then next_state:='cancelled';
  elsif p_action='request' then next_state:='requested';
  elsif p_action='pack' and d.state in ('requested','packed') then next_state:='packed';
  elsif p_action='send' and d.state='packed' then next_state:='sent';
  elsif p_action='receive' and d.state in ('sent','partial') then next_state:='partial';
  elsif p_action='loss' and d.state='partial' and has_role('owner','manager') and note<>'' then next_state:='loss';
  else raise exception 'Операция недоступна на этом этапе' using errcode='23514'; end if;
  if p_action not in ('cancel','loss') then
    perform 1 from warehouses w join points pt on pt.id=w.point_id and pt.is_active
      where (w.id=d.dst or (p_action<>'receive' and w.id=d.src)) and retail_warehouse(w.id)
        and (privileged or (pt.cash_wh=w.id and (w.id<>d.dst or pt.id=my_point()))) order by w.id for share of w,pt;
    get diagnostics qty_now=row_count;
    if qty_now<>(case when p_action='receive' then 1 else 2 end) then
      raise exception 'Выберите два действующих склада магазинов' using errcode='23514';
    end if;
  end if;
  if p_action in ('request','pack','receive') then
    if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 or
       jsonb_array_length(lines)<>(select count(distinct (x->>'product')::uuid) from jsonb_array_elements(lines) x) then
      raise exception 'Укажите от 1 до 200 разных товаров' using errcode='23514';
    end if;
    if p_action='request' then
      insert into shipment_lines(shipment,product,qty,serial)
        select d.id,p.id,(x->>'qty')::integer,p.track_serial from jsonb_array_elements(lines) x
          join products p on p.id=(x->>'product')::uuid where not p.is_archived and (x->>'qty')~'^[1-9][0-9]{0,5}$';
    end if;
    if (select count(*) from shipment_lines where shipment=d.id)<>jsonb_array_length(lines) then
      raise exception 'Проверьте товары и количество' using errcode='23514';
    end if;
  end if;
  if p_action='loss' then update store_shipments set state='loss' where id=d.id; end if;
  if p_action='send' then perform set_config('icase.dispatch',d.id::text,true); end if;
  if p_action in ('pack','send','receive','loss') then
    -- Same lock order as stock posting. Packing is a checklist, not a hold;
    -- repeat every availability and identity check at actual dispatch.
    perform 1 from products where id in(select product from shipment_lines where shipment=d.id) order by id for no key update;
    for l in select * from shipment_lines where shipment=d.id order by product loop
      select * into strict pr from products where id=l.product;
      if p_action in ('pack','send') then
        if pr.is_archived or pr.track_serial<>l.serial or not exists(select from stock where product_id=l.product and warehouse_id=d.src and qty>=l.qty for update) then
          raise exception 'Проверьте остаток «%» у отправителя',pr.name using errcode='23514';
        end if;
      end if;
      if p_action in ('receive','pack') then
        select x into item from jsonb_array_elements(lines) x where (x->>'product')::uuid=l.product;
        if item is null or coalesce(item->>'qty','')!~'^[0-9]{1,6}$' then raise exception 'Проверьте количество «%»',pr.name using errcode='23514'; end if;
        qty_now:=(item->>'qty')::integer;
        if qty_now>l.qty-l.received or (p_action='pack' and qty_now<>l.qty) or
            jsonb_typeof(item->'codes') is distinct from 'array' or jsonb_array_length(item->'codes')<>(case when l.serial then qty_now else 0 end) then
          raise exception 'Проверьте количество и номера «%»',pr.name using errcode='23514';
        end if;
        ids:='{}'; v_labels:='[]';
        for code in select jsonb_array_elements_text(item->'codes') loop
          if coalesce(trim(code),'')='' then raise exception 'Пустой номер устройства' using errcode='23514'; end if;
          select array_agg(id) into matches from units where imei=trim(code) or imei2=trim(code) or upper(serial_no)=upper(trim(code));
          if cardinality(matches) is distinct from 1 or matches[1]=any(ids) or matches[1]=any(l.received_ids) or
             (p_action='receive' and not(matches[1]=any(l.packed_ids))) then
            raise exception 'Номер не из партии или уже учтён: %',code using errcode='23514';
          end if;
          select * into strict u from units where id=matches[1] for update;
          if u.product_id<>l.product or (p_action='pack' and (u.status<>'in_stock' or u.warehouse_id is distinct from d.src))
             or not coalesce(trim(code)=u.imei or trim(code)=u.imei2 or upper(trim(code))=upper(u.serial_no),false) then
            raise exception 'Устройство недоступно: %',code using errcode='23514';
          end if;
          ids:=array_append(ids,u.id);
          v_labels:=v_labels||jsonb_build_object('id',u.id,'imei',u.imei,'imei2',u.imei2,'sn',u.serial_no);
        end loop;
        if p_action='pack' then
          update shipment_lines set packed_ids=ids,labels=v_labels where shipment=d.id and product=l.product;
        else
          update shipment_lines set received=received+qty_now,received_ids=received_ids||ids where shipment=d.id and product=l.product;
        end if;
      elsif p_action='send' then
        ids:=l.packed_ids; qty_now:=l.qty;
        for item in select value from jsonb_array_elements(l.labels) loop
          select * into u from units where id=(item->>'id')::uuid for update;
          if u.id is null or u.product_id<>l.product or u.warehouse_id is distinct from d.src or u.status<>'in_stock'
            or u.imei is distinct from item->>'imei' or u.imei2 is distinct from item->>'imei2' or u.serial_no is distinct from item->>'sn' then
            raise exception 'Устройство изменилось или занято. Соберите партию заново' using errcode='23514';
          end if;
        end loop;
        update units set status='in_transit',warehouse_id=null,last_ref=doc_num where id=any(ids);
        insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values(l.product,d.src,'transfer_out',-qty_now,doc_num,'Отправлено в магазин');
      else
        qty_now:=l.qty-l.received;
        ids:=array(select x from unnest(l.packed_ids) x where not(x=any(l.received_ids)));
      end if;
      if p_action in ('receive','loss') and qty_now>0 then
        if p_action='receive' and pr.track_serial<>l.serial then raise exception 'Изменён тип учёта «%»',pr.name using errcode='23514'; end if;
        update units set status=case when p_action='loss' then 'written_off' else 'in_stock' end::unit_status,
          warehouse_id=case when p_action='receive' then d.dst end where id=any(ids) and product_id=l.product and status='in_transit' and last_ref=doc_num;
        get diagnostics remaining=row_count;
        if remaining<>cardinality(ids) then raise exception 'Проверьте состав отправления' using errcode='23514'; end if;
        if p_action='receive' then
          insert into stock_movements(product_id,warehouse_id,type,qty,ref,note) values(l.product,d.dst,'transfer_in',qty_now,doc_num,'Принято из магазина');
        end if;
      end if;
      moved:=moved+qty_now;
      if qty_now>0 then log_items:=log_items||jsonb_build_object('product',l.product,'qty',qty_now,'ids',ids); end if;
    end loop;
  end if;
  if p_action='send' then perform set_config('icase.dispatch','',true); end if;
  if p_action='receive' then
    select sum(qty-received) into remaining from shipment_lines where shipment=d.id;
    if remaining=0 then next_state:='received';
    elsif note='' then raise exception 'Укажите причину расхождения' using errcode='23514'; end if;
  end if;
  update store_shipments set state=next_state,revision=revision+1,updated_at=clock_timestamp(),
    history=history||jsonb_build_object('action',p_action,'at',clock_timestamp(),'name',(select full_name from staff where id=auth.uid()),
      'by',auth.uid(),'note',note,'qty',moved,'items',log_items) where id=d.id;
  insert into audit_log(action,ref,details) values('Между магазинами: '||next_state,doc_num,note);
  return jsonb_build_object('id',d.id,'num',doc_num,'state',next_state);
end $$;
revoke all on function public.shipment_action(uuid,integer,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.shipment_action(uuid,integer,text,jsonb) to authenticated;

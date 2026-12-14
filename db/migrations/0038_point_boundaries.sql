-- Sales used to write shift_id without duplicating the point in cash_ops.
-- Read historical rows via the shift without rewriting the cash journal.
create policy point_cash on public.cash_ops as restrictive to authenticated
 using (not (select has_role('seller','master')) or point_id=(select my_point())
   or (point_id is null and shift_id in (select id from shifts)));

-- Restrict existing role grants, never turn a denied action into an allowed one.
-- Historical records with no point and no related document remain management-only.
alter table public.customers add column point_id uuid references public.points(id);
alter table public.customers alter column point_id set default public.my_point();
alter table public.site_orders add column point_id uuid references public.points(id);
alter table public.site_orders alter column point_id set default public.my_point();
update public.site_orders o set point_id=s.point_id from public.sales s
  where s.id=o.sale_id and s.point_id is not null;

-- Avoid recursive RLS between customers and repairs. Only the caller's own
-- point can contribute to this set, including historical counterparties.
create function public.local_customer_ids() returns setof uuid
language sql stable security definer set search_path=public,pg_temp as $$
  with current_point as (select my_point() id where has_role('seller','master'))
  select customer_id from repairs join current_point p on point_id=p.id
  union select customer_id from sales join current_point p on point_id=p.id
  union select customer_id from preorders join current_point p on point_id=p.id
  union select customer_id from buy_deals join current_point p on point_id=p.id
  union select customer_id from site_orders join current_point p on point_id=p.id
$$;
revoke all on function public.local_customer_ids() from public,anon;
grant execute on function public.local_customer_ids() to authenticated;

-- Keep child policies independent of the DELETE policy on repairs, which
-- already examines repair_parts to protect installed components.
create function public.local_repair_ids() returns setof uuid
language sql stable security definer set search_path=public,pg_temp as $$
  select id from repairs where point_id=(select my_point()) and (select has_role('seller','master'))
$$;
revoke all on function public.local_repair_ids() from public,anon;
grant execute on function public.local_repair_ids() to authenticated;

-- A job may include a whole document. It is not an employee work queue.
create policy point_jobs on public.integration_jobs as restrictive to authenticated
 using (not (select has_role('seller','master')));

create policy point_directory on public.points as restrictive to authenticated
 using (not (select has_role('seller','master')) or id=(select my_point()));
create policy point_people on public.staff as restrictive to authenticated
 using (not (select has_role('seller','master')) or id=(select auth.uid())
   or role in ('owner','manager') or point_id=(select my_point()));
create policy point_clients on public.customers as restrictive to authenticated
 using (not (select has_role('seller','master')) or point_id=(select my_point())
        or id in (select local_customer_ids()))
 with check (not (select has_role('seller','master')) or point_id=(select my_point())
        or id in (select local_customer_ids()));
create policy point_bonus on public.bonus_ops as restrictive to authenticated
 using (not (select has_role('seller','master')) or sale_id in (select id from sales)
   or (sale_id is null and customer_id in (select id from customers)));
create policy point_returns on public.returns as restrictive to authenticated
 using (not (select has_role('seller','master')) or sale_id in (select id from sales));
create policy point_return_lines on public.return_items as restrictive to authenticated
 using (not (select has_role('seller','master')) or return_id in (select id from returns));
create policy point_documents on public.stock_docs as restrictive to authenticated
 using (not (select has_role('seller','master')) or
   (wh_from in (select id from warehouses) or wh_to in (select id from warehouses)));
create policy point_document_lines on public.stock_doc_lines as restrictive to authenticated
 using (not (select has_role('seller','master')) or doc_id in (select id from stock_docs));

-- Child rows inherit visibility from their parent, including when a direct URL is used.
do $$
declare t text;
begin
  foreach t in array array['warehouses','sales','repairs','shifts','preorders','buy_deals',
    'tasks','lost_demand','waitlist','evotor_receipts','site_orders','site_inquiries'] loop
    execute format('create policy local_point on public.%I as restrictive to authenticated
      using (not (select has_role(''seller'',''master'')) or point_id=(select my_point()))',t);
  end loop;
  foreach t in array array['repair_history','repair_photos','repair_parts','repair_services','repair_part_requests'] loop
    execute format('create policy local_repair on public.%I as restrictive to authenticated
      using (not (select has_role(''seller'',''master'')) or repair_id in (select public.local_repair_ids()))',t);
  end loop;
  foreach t in array array['sale_items','sale_payments'] loop
    execute format('create policy local_sale on public.%I as restrictive to authenticated
      using (not (select has_role(''seller'',''master'')) or sale_id in (select id from public.sales))',t);
  end loop;
  foreach t in array array['stock','stock_movements','units'] loop
    execute format('create policy local_warehouse on public.%I as restrictive to authenticated
      using (not (select has_role(''seller'',''master'')) or warehouse_id in (select id from public.warehouses))',t);
  end loop;
end $$;

-- RPCs run with elevated table privileges. Validate both sides, even when
-- the change originates from another function, a trigger or a bulk update.
create function public.check_point_write() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare pt uuid; target uuid; prior uuid;
begin
  if tg_table_name='cash_ops' and tg_op='INSERT' then
    if new.shift_id is not null then
      select point_id into target from shifts where id=new.shift_id;
      if new.point_id is null then new.point_id:=target;
      elsif new.point_id is distinct from target then
        raise exception 'Смена другой точки' using errcode='42501';
      end if;
    elsif new.point_id is null then
      select point_id into new.point_id from sales where num=new.ref;
    end if;
  end if;
  if has_role('seller','master') then
    pt:=my_point();
    if tg_op<>'DELETE' and tg_table_name in ('sales','repairs','preorders','buy_deals','site_orders','site_inquiries') then
      if new.customer_id is not null and not exists(
        select from customers where id=new.customer_id and point_id=pt
      ) and not exists(select from local_customer_ids() x where x=new.customer_id) then
        raise exception 'Клиент недоступен на этой точке' using errcode='42501';
      end if;
    end if;
    if tg_argv[0]='warehouse' then
      if tg_op<>'INSERT' then select point_id into prior from warehouses where id=old.warehouse_id; end if;
      if tg_op<>'DELETE' then select point_id into target from warehouses where id=new.warehouse_id; end if;
    elsif tg_argv[0]='repair' then
      if tg_op<>'INSERT' then select point_id into prior from repairs where id=old.repair_id; end if;
      if tg_op<>'DELETE' then select point_id into target from repairs where id=new.repair_id; end if;
    else
      if tg_op<>'INSERT' then prior:=old.point_id; end if;
      if tg_op<>'DELETE' then target:=new.point_id; end if;
    end if;
    if pt is null or (tg_op<>'INSERT' and prior is distinct from pt)
      or (tg_op<>'DELETE' and target is distinct from pt) then
      raise exception 'Нет доступа к точке' using errcode='42501';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.check_point_write() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['sales','repairs','shifts','cash_ops','preorders','buy_deals',
    'evotor_receipts','site_orders','site_inquiries'] loop
    execute format('create trigger enforce_point before insert or update or delete on public.%I
      for each row execute function public.check_point_write(''point'')',t);
  end loop;
  foreach t in array array['repair_history','repair_parts','repair_photos','repair_services','repair_part_requests'] loop
    execute format('create trigger enforce_point before insert or update or delete on public.%I
      for each row execute function public.check_point_write(''repair'')',t);
  end loop;
  foreach t in array array['stock_movements','stock','units'] loop
    execute format('create trigger enforce_point before insert or update or delete on public.%I
      for each row execute function public.check_point_write(''warehouse'')',t);
  end loop;
end $$;

-- Direct calls to summary functions must use the caller's visibility.
-- Called from a definer function, these still calculate the complete document.
alter function public.repair_total(uuid) security invoker;
alter function public.repair_paid(uuid) security invoker;
alter function public.preorder_paid(text) security invoker;

-- Maintain the approved company loyalty balance for permitted customers only.
create or replace function public.bonus_balance(p_customer uuid) returns numeric
language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(sum(amount),0) from bonus_ops where customer_id=p_customer and (
    not (select has_role('seller','master'))
    or exists(select from customers where id=p_customer and point_id=(select my_point()))
    or p_customer in (select local_customer_ids()))
$$;
revoke all on function public.bonus_balance(uuid) from public,anon;

create or replace function public.repair_link_sale() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare u units;
begin
  if new.imei is not null and (new.sale_id is null or new.unit_id is null) then
    select * into u from units where
      (imei=trim(new.imei) or imei2=trim(new.imei) or upper(serial_no)=upper(trim(new.imei)))
      and (not has_role('seller','master') or warehouse_id in (select id from warehouses where point_id=my_point())) limit 1;
    if u.id is not null then
      new.unit_id:=coalesce(new.unit_id,u.id);
      if u.sale_item_id is not null then
        new.sale_id:=coalesce(new.sale_id,(select i.sale_id from sale_items i join sales s on s.id=i.sale_id
          where i.id=u.sale_item_id and (not has_role('seller','master') or s.point_id=my_point())));
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.repair_link_sale() from public,anon,authenticated;


-- Guard the locked row before using any of its data, including no-op writes.
-- Keep the approved payment and state-transition bodies unchanged.
do $$
declare f record; body text; needle text; rowvar text; patched text;
begin
  for f in select oid,proname from pg_proc where pronamespace='public'::regnamespace
    and proname in ('repair_update','repair_set','repair_pay','repair_issue','repair_cancel',
      'preorder_update','preorder_cancel','preorder_pay','preorder_sell','preorder_move',
      'buy_deal_return','device_lookup','crm_order_save') loop
    body:=pg_get_functiondef(f.oid);
    if f.proname='device_lookup' then
      patched:=replace(body,'where un.imei = v_c or un.imei2 = v_c or upper(un.serial_no) = v_c',
        'where (un.imei = v_c or un.imei2 = v_c or upper(un.serial_no) = v_c)
           and (not has_role(''seller'',''master'') or un.warehouse_id in
            (select id from warehouses where point_id=my_point()))');
    elsif f.proname='crm_order_save' then
      patched:=replace(body,'insert into public.site_orders(',
        'insert into public.site_orders(point_id,');
      patched:=replace(patched,'''store'', v_num, ''confirmed'', v_cust',
        'coalesce(v_point,public.my_point()), ''store'', v_num, ''confirmed'', v_cust');
      if patched not like '%coalesce(v_point,public.my_point()), ''store''%' then
        raise exception 'Unexpected order implementation';
      end if;
    else
      rowvar:=case when f.proname like 'repair_%' then 'r' when f.proname like 'preorder_%' then 'o' else 'd' end;
      needle:=format('select * into %s from %s where id = p_id for update;',rowvar,
        case rowvar when 'r' then 'repairs' when 'o' then 'preorders' else 'buy_deals' end);
      patched:=replace(body,needle,needle||format('
        if has_role(''seller'',''master'') and can_work_at(%s.point_id) is not true then
          raise exception ''Нет доступа к точке'' using errcode=''42501'';
        end if;',rowvar));
    end if;
    if body=patched then raise exception 'Unexpected signature %',f.proname; end if;
    execute patched;
    execute format('alter function %s set search_path=public,pg_temp',f.oid::regprocedure);
  end loop;
end $$;

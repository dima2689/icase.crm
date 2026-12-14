create or replace function public.check_point_write() returns trigger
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
      -- A sold unit no longer sits in a warehouse. Only its own receipt
      -- can supply the missing point on either side of this transition.
      if tg_table_name='units' then
        if tg_op<>'INSERT' and old.warehouse_id is null and old.status in ('sold','written_off') then
          select s.point_id into prior from sale_items i join sales s on s.id=i.sale_id
            where i.id=old.sale_item_id and i.unit_id=old.id and i.product_id=old.product_id;
        end if;
        if tg_op<>'DELETE' and new.warehouse_id is null and new.status in ('sold','written_off') then
          select s.point_id into target from sale_items i join sales s on s.id=i.sale_id
            where i.id=new.sale_item_id and i.unit_id=new.id and i.product_id=new.product_id;
        end if;
      end if;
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

-- 0055 may already be recorded on an installation that used the old
-- create_sale patch. Reassert the invariant independently on every upgrade.
create or replace function public.guard_sale_warehouse() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if retail_warehouse(new.warehouse_id) then return new; end if;
  if new.channel='site' and current_setting('icase.site_checkout',true)='1'
     and new.warehouse_id=(select site_reserve_wh from settings where id=1) then
    return new;
  end if;
  raise exception 'Выберите действующий склад магазина' using errcode='23514';
end $$;
revoke all on function public.guard_sale_warehouse() from public,anon,authenticated,service_role;
drop trigger if exists guard_sale_warehouse on public.sales;
create trigger guard_sale_warehouse before insert on public.sales
  for each row execute function public.guard_sale_warehouse();

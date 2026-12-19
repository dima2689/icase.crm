-- Empty restrictions preserve all existing assignments. Only the owner can update staff (w_staff).
alter table public.staff add column denied_access text[] not null default '{}'
  check (cardinality(denied_access)<=80 and coalesce(array_ndims(denied_access),1)=1);

create function public.check_employee_access() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor uuid := auth.uid();
  denied text[];
  op text := tg_argv[0];
begin
  if actor is null then return new; end if;
  select denied_access into denied from public.staff where id=actor and role<>'owner';
  if coalesce(cardinality(denied),0)=0 then return new; end if;
  if tg_table_name='stock_docs' then
    if new.type='in' and 'receive'=any(denied) and (tg_op='INSERT' or new.status='posted') then
      op:='receive';
    elsif new.status='posted' and new.type in ('transfer','writeoff') and new.type::text=any(denied) then op:=new.type::text;
    elsif new.status='posted' then op:='docPost';
    elsif new.status='cancelled' then op:='docCancel';
    end if;
  elsif tg_table_name='cash_ops' then
    if new.type='cashout' and 'cashout'=any(denied) then op:='cashout';
    elsif new.type in ('cashout','cashin') then op:='shift'; end if;
  elsif tg_table_name='repairs' and tg_op='UPDATE' then
    if new.status is not distinct from old.status then return new; end if;
    if new.status='done' then op:='repairIssue';
    elsif new.status='cancel' then op:='repairCancel'; end if;
  end if;
  if op=any(denied) then
    raise exception 'Операция запрещена индивидуальными правами сотрудника. Обратитесь к владельцу.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.check_employee_access() from public, anon, authenticated, service_role;

create trigger access_sale before insert on public.sales for each row execute function public.check_employee_access('sale');
create trigger access_return before insert on public.returns for each row execute function public.check_employee_access('ret');
create trigger access_shift before insert or update of status on public.shifts for each row execute function public.check_employee_access('shift');
create trigger access_cash before insert on public.cash_ops for each row execute function public.check_employee_access();
create trigger access_document before insert or update of type,status on public.stock_docs for each row execute function public.check_employee_access();
create trigger access_product_price before update of price on public.products for each row when (new.price is distinct from old.price) execute function public.check_employee_access('price');
create trigger access_unit_price before update of price on public.units for each row when (new.price is distinct from old.price) execute function public.check_employee_access('price');
create trigger access_client_edit before update of name,phone,phone2,email,birthday,discount on public.customers for each row
when (new.name is distinct from old.name or
      new.phone is distinct from old.phone or
      new.phone2 is distinct from old.phone2 or
      new.email is distinct from old.email or
      new.birthday is distinct from old.birthday or
      new.discount is distinct from old.discount) execute function public.check_employee_access('clientWrite');
create trigger access_client before insert on public.customers for each row execute function public.check_employee_access('clientWrite');
create trigger access_repair before insert on public.repairs for each row execute function public.check_employee_access('repairCreate');
create trigger access_repair_status before update of status on public.repairs for each row execute function public.check_employee_access();
create trigger access_finance before insert or update on public.fin_ops for each row execute function public.check_employee_access('financeWrite');
create trigger access_preorder before insert on public.preorders for each row execute function public.check_employee_access('preorderCreate');
create trigger access_settings before update on public.settings for each row execute function public.check_employee_access('settings');
create or replace function public.pos_startup_context()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with employee as (
    select id, role, point_id, full_name, phone, is_active, must_change_password, denied_access
    from public.staff
    where id = (select auth.uid())
  )
  select jsonb_build_object(
    'employee', (select to_jsonb(e) from employee e),
    'points', case
      when exists (select 1 from employee where is_active and not must_change_password)
        then coalesce((select jsonb_agg(to_jsonb(p)) from public.points p), '[]'::jsonb)
      else '[]'::jsonb
    end
  );
$$;

revoke execute on function public.pos_startup_context() from public, anon, service_role;
grant execute on function public.pos_startup_context() to authenticated;

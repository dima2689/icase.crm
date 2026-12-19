-- RLS already limits DELETE to owners and managers. Do not silently detach
-- tasks, debts or inquiries, or cascade through loyalty and waiting lists.
create or replace function public.guard_customer_history()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.merged_into is not null or old.auth_user is not null or old.woo_id is not null
     or exists (select from public.customers where merged_into=old.id)
     or exists (select from public.sales where customer_id=old.id)
     or exists (select from public.returns where customer_id=old.id)
     or exists (select from public.repairs where customer_id=old.id)
     or exists (select from public.preorders where customer_id=old.id)
     or exists (select from public.buy_deals where customer_id=old.id)
     or exists (select from public.bonus_ops where customer_id=old.id)
     or exists (select from public.debts where customer_id=old.id)
     or exists (select from public.tasks where customer_id=old.id)
     or exists (select from public.waitlist where customer_id=old.id)
     or exists (select from public.site_inquiries where customer_id=old.id)
     or exists (select from public.site_orders where customer_id=old.id)
  then
    raise exception 'У клиента есть история или связанные записи. Карточка сохранена.' using errcode='23503';
  end if;
  return old;
end $$;
revoke all on function public.guard_customer_history() from public, anon, authenticated;
drop trigger if exists guard_customer_history on public.customers;
create trigger guard_customer_history before delete on public.customers
for each row execute function public.guard_customer_history();

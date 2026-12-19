-- Only the employee's own bootstrap row is needed before changing a temporary password.
create policy staff_first_login on public.staff for select to authenticated
  using (id=(select auth.uid()) and must_change_password);
create or replace function public.my_role() returns staff_role
language sql stable security definer set search_path = public, pg_temp as $$
  select role from public.staff where id=auth.uid() and is_active and not must_change_password
$$;

create function public.employee_password_updated() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.staff set must_change_password=false where id=new.id and must_change_password;
  return new;
end $$;
revoke all on function public.employee_password_updated() from public,anon,authenticated,service_role;

-- The client can report success, but cannot clear the flag.
create or replace function public.staff_password_changed() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_staff() then raise exception 'Сначала смените временный пароль' using errcode='42501'; end if;
  insert into public.audit_log(action,ref) select 'Смена пароля',full_name from public.staff where id=auth.uid();
end $$;

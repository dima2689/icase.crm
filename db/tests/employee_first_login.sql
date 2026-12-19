begin;
insert into auth.users(id) values ('b2200000-0000-4000-8000-000000000001');
insert into public.staff(id,full_name,role,must_change_password,denied_access)
values ('b2200000-0000-4000-8000-000000000001','QA First login','manager',true,'{ret}');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
do $$
begin
  if public.my_role() is not null then raise exception 'temporary session has role'; end if;
  if not exists(select from staff where id=auth.uid() and must_change_password) then raise exception 'missing own prompt'; end if;
  if exists(select from settings) then raise exception 'premature access'; end if;
  begin
    perform public.staff_password_changed();
    raise exception 'prompt dismissed without password change';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update public.staff set must_change_password=false where id=auth.uid();
set local role authenticated;
do $$
begin
  if public.my_role() is distinct from 'manager' or not exists(select from staff where id=auth.uid() and 'ret'=any(denied_access)) then raise exception 'wrong role or restrictions'; end if;
end $$;
rollback;

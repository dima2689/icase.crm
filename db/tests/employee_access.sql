begin;
insert into auth.users(id) values ('b2190000-0000-4000-8000-000000000001'),('b2190000-0000-4000-8000-000000000002'),('b2190000-0000-4000-8000-000000000003');
insert into public.staff(id,full_name,role) values
('b2190000-0000-4000-8000-000000000001','QA Owner','owner'),
('b2190000-0000-4000-8000-000000000002','QA Restricted','manager'),
('b2190000-0000-4000-8000-000000000003','QA Normal','manager');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000001',true);
update staff set denied_access='{view:reports,ret,sale,shift,receive,clientWrite,repairCreate,financeWrite,transfer,writeoff,docCancel,settings,preorderCreate}' where id='b2190000-0000-4000-8000-000000000002';
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000002',true);
do $$
begin
  update staff set denied_access='{}' where id=auth.uid();
  if not (pos_startup_context()->'employee'->'denied_access' ? 'sale') is true then raise exception 'missing restrictions'; end if;
end $$;
reset role;
-- Run as definer with original caller claims, including writes bypassing RLS.
do $$
declare cmd text;
begin
  foreach cmd in array array['insert into sales default values','insert into returns default values',
    'insert into shifts default values','insert into stock_docs(type) values (''in'')',
    'insert into customers(name) values (''blocked'')','insert into repairs default values',
    'insert into fin_ops default values','insert into preorders default values',
    'insert into stock_docs(type,status) values (''transfer'',''posted'')',
    'insert into stock_docs(type,status) values (''writeoff'',''posted'')',
    'insert into stock_docs(type,status) values (''inventory'',''cancelled'')'] loop
    begin
      execute cmd;
      raise exception 'unguarded %',cmd;
    exception when insufficient_privilege then
      if sqlerrm not like 'Операция запрещена%' then raise; end if;
    end;
  end loop;
end $$;
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000003',true);
insert into customers(name) values ('allowed');
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000001',true);
update staff set denied_access='{}' where id='b2190000-0000-4000-8000-000000000002';
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000002',true);
insert into customers(name) values ('restored');
rollback;

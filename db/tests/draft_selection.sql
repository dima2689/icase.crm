begin;
insert into auth.users(id) values ('b2220000-0000-4000-8000-000000000001');
insert into staff(id,full_name,role) values ('b2220000-0000-4000-8000-000000000001','Draft QA','manager');
insert into stock_docs(id,num,type,status) values
 ('b2220000-0000-4000-8000-000000000002','Q222-2','in','draft'),
 ('b2220000-0000-4000-8000-000000000003','Q222-3','in','cancelled');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2220000-0000-4000-8000-000000000001',true);
do $$
declare a uuid:='b2220000-0000-4000-8000-000000000002'; b uuid:='b2220000-0000-4000-8000-000000000003';
begin
  begin
    perform delete_draft_docs(array[a,b]);
    raise exception 'partial deletion accepted';
  exception when sqlstate 'P0222' then null;
  end;
  if delete_draft_docs(array[a])<>1 or not exists(select from stock_docs where id=b) then raise exception 'wrong selection'; end if;
end $$;
rollback;

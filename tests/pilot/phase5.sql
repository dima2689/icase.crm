-- Synthetic data in the disposable restored database only. No proposal functions.
insert into purchase_orders(id,wh_id,status)
  values ('bad55000-0000-4000-8000-000000000050','bad55000-0000-4000-8000-000000000020','sent');
insert into purchase_order_lines(po_id,product_id,qty,cost)
  values ('bad55000-0000-4000-8000-000000000050','bad55000-0000-4000-8000-000000000030',3,20);
set local role authenticated;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000001';
select id, full_name, role from staff limit 1;
select id,num,point_id,status,master_id,master,device,appearance,final_price,approved_sum,estimate,closed_at,created_at from repairs limit 1;
select id,repair_id,product_id,qty,returned from repair_parts limit 1;
select id, num, point_id, status, diff, opened_at, opened_by, closed_at, closed_by from shifts limit 1;
select id, sale_id, method, amount from sale_payments limit 1;
select id, cost from costs_sale_items() limit 1;
select id, cost from costs_repair_parts() limit 1;
select id, name, price_updated_at from suppliers limit 1;
select id, kind, amount, point_id, op_date, category_id, cancelled_at from fin_ops limit 1;
select id, name, in_pnl from fin_categories limit 1;
select id, doc_id, supplier_id, status, amount from debts limit 1;
select id, po_id, type, status, supplier_id from stock_docs limit 1;
select id, repair_id, qty from repair_services limit 1;
do $$
begin
  if not exists (
    select 1 from purchase_orders p join purchase_order_lines l on l.po_id=p.id
    where p.wh_id='bad55000-0000-4000-8000-000000000020' and l.qty-l.received=3
  ) then raise exception 'missing order'; end if;
end $$;
insert into tasks(auto_key,title,due_date,point_id,assignee,created_by) values
  ('qa-other','QA',current_date,'bad55000-0000-4000-8000-000000000011',auth.uid(),auth.uid());
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000002';
do $$
declare
  pt uuid := 'bad55000-0000-4000-8000-000000000010';
  task_id uuid;
begin
  if exists(select from tasks where auto_key='qa-other') then raise exception 'foreign point'; end if;
  insert into tasks(auto_key,title,due_date,point_id,assignee,created_by)
    values ('qa-mine','QA',current_date,pt,auth.uid(),auth.uid()) returning id into strict task_id;
  begin
    insert into tasks(auto_key,title,point_id,assignee,created_by)
      values ('qa-mine','QA',pt,auth.uid(),auth.uid());
    raise exception 'duplicate task';
  exception when unique_violation then null;
  end;
  update tasks set status='done', done_at=now(), done_by=auth.uid()
    where id=task_id and point_id=pt and assignee=auth.uid() and status='open';
  if not found then raise exception 'task was not finished'; end if;
  update tasks set status='cancelled' where id=task_id and point_id=pt and assignee=auth.uid() and status='open';
  if found then raise exception 'lost update'; end if;
end $$;
rollback;

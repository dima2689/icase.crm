-- Пилот ТЦ Союз. Задача и смена статуса ремонта фиксируются одной транзакцией.
create function public.repair_pickup_task() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  task_key text := 'rep-ready-call-' || new.id;
begin
  if new.point_id is distinct from '69cd3890-5578-4228-bde5-6428708b4f48'::uuid then return new; end if;
  if tg_op = 'UPDATE' then
    if new.status = old.status then return new; end if;
  end if;
  if new.status = 'ready' then
    insert into tasks(auto_key,title,due_date,customer_id,ref_type,ref_id,point_id)
      values(task_key,'Позвонить клиенту: готов ремонт ' || new.num,current_date,new.customer_id,'repair',new.id::text,new.point_id)
      on conflict (auto_key) do update set status='open',due_date=excluded.due_date,
        customer_id=excluded.customer_id,done_at=null,done_by=null;
  else
    update tasks set status=case when new.status='done' then 'done' else 'cancelled' end,
      done_at=now(),done_by=auth.uid() where auto_key=task_key and status='open';
  end if;
  return new;
end $$;
revoke all on function public.repair_pickup_task() from public,anon,authenticated,service_role;
create trigger repair_pickup_task after insert or update of status on public.repairs
for each row execute function public.repair_pickup_task();

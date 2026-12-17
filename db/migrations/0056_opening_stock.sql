-- Opening balances are a one-time receipt per source store. Earlier clients
-- recorded only the destination. Keep those receipts effective as well.
create or replace function public.guard_opening_stock() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  label constant text:='Перенос из МойСклад';
  prior text;
begin
  if new.type<>'in' or new.status<>'posted' or not starts_with(coalesce(new.note,''),label) then return new; end if;
  if tg_op='UPDATE' and old.status='posted' then return new; end if;
  if not has_role('owner','manager') then raise insufficient_privilege; end if;
  -- Serialize only opening imports, including legacy clients and remapping
  -- the same source store to another destination in a parallel session.
  perform pg_advisory_xact_lock(56001,1);
  select d.num into prior from stock_docs d
    where d.type='in' and d.status='posted' and starts_with(d.note,label) and d.id<>new.id
      and ((d.note=new.note and new.note<>label) or
           (d.wh_to=new.wh_to and (d.note=label or new.note=label)))
    order by d.posted_at desc limit 1;
  if found then
    raise exception 'Остатки уже перенесены документом %. Проверьте приход в разделе «Документы».',prior using errcode='23505';
  end if;
  return new;
end $$;
revoke all on function public.guard_opening_stock() from public,anon,authenticated,service_role;
drop trigger if exists guard_opening_stock on public.stock_docs;
create trigger guard_opening_stock before insert or update of status on public.stock_docs
  for each row when (new.status='posted' and new.type='in' and new.note like 'Перенос из МойСклад%')
  execute function public.guard_opening_stock();

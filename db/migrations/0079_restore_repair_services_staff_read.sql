-- Restore the SELECT policy created by the baseline and removed by 0078.
-- No data changes. Preserve existing policies and the point boundary from 0038.
do $restore$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'repair_services'
      and policyname = 'local_repair' and permissive = 'RESTRICTIVE'
      and cmd = 'ALL' and 'authenticated' = any(roles)
  ) then
    raise exception 'Missing restrictive local_repair policy on repair_services';
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'repair_services' and policyname = 'staff_read'
  ) then
    create policy staff_read on public.repair_services
      for select using ((select public.is_staff()));
  end if;
end
$restore$;

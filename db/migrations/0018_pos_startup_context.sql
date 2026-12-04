create or replace function public.pos_startup_context()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with employee as (
    select id, role, point_id, full_name, phone, is_active, must_change_password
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

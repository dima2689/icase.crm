create or replace function public.claim_owner(p_name text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Нужно войти' using errcode='42501'; end if;
  if exists (select 1 from staff) then raise exception 'Владелец уже назначен'; end if;
  lock table public.staff in share row exclusive mode;
  if exists (select 1 from staff) then raise exception 'Владелец уже назначен'; end if;
  -- Only a server-authorized user may bootstrap an empty installation.
  -- User-editable metadata, a display name and order of arrival confer no privileges.
  perform 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and u.email is not null
    and u.raw_app_meta_data @> '{"icase_owner":true}'::jsonb for share;
  if not found then
    raise exception 'Сначала подтвердите почту и приглашение владельца' using errcode='42501';
  end if;
  insert into staff(id, full_name, role, email)
    values (auth.uid(), coalesce(nullif(btrim(p_name),''),'Владелец'), 'owner',
            (select email from auth.users where id = auth.uid()));
  delete from staff_requests where id = auth.uid();
  return 'owner';
end $$;
revoke all on function public.claim_owner(text) from public,anon;
grant execute on function public.claim_owner(text) to authenticated;

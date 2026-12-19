-- System table definitions are managed by Auth and are not in public.dump.
-- Reattach after restore. The lightweight SQL-only fixture has no Auth passwords.
do $$
begin
  if exists (select from pg_attribute where attrelid='auth.users'::regclass and attname='encrypted_password' and not attisdropped) then
    create or replace trigger icase_employee_password after update of encrypted_password on auth.users
      for each row when (new.encrypted_password is distinct from old.encrypted_password and new.encrypted_password is not null)
      execute function public.employee_password_updated();
  end if;
end $$;

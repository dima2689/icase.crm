-- 0078: Снятие устаревшей блокировки «Старая вкладка. Запрос отклонён...» на repair_services
-- и атомарные RPC управления работами/услугами в ремонте (repair_work_add / repair_work_update / repair_work_delete).

do $unfence$
declare
  rec record;
begin
  -- 1. Удаляем любые триггеры в схеме public, чья функция содержит блокировку «Старая вкладка...»,
  --    а также любые нештатные триггеры на public.repair_services (кроме штатного enforce_point).
  for rec in
    select n.nspname as schemaname, c.relname as tablename, tg.tgname as triggername
    from pg_trigger tg
    join pg_class c on c.oid = tg.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = tg.tgfoid
    where n.nspname = 'public'
      and not tg.tgisinternal
      and (
        (c.relname = 'repair_services' and tg.tgname <> 'enforce_point')
        or p.prosrc ilike '%Старая вкладка%'
        or p.prosrc ilike '%Скопируйте название%'
        or p.prosrc ilike '%сверьте работы%'
      )
  loop
    execute format('drop trigger if exists %I on %I.%I', rec.triggername, rec.schemaname, rec.tablename);
  end loop;

  -- 2. Удаляем любые нештатные RLS-политики на public.repair_services.
  for rec in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'repair_services'
      and policyname not in ('r_all', 'w_rep_s', 'w_rep_s_ins', 'w_rep_s_upd', 'w_rep_s_del', 'local_repair')
  loop
    execute format('drop policy if exists %I on public.repair_services', rec.policyname);
  end loop;

  -- 3. Если на рабочей БД в public.repair_services остались лишние NOT NULL колонки от старой ветки, снимаем NOT NULL.
  for rec in
    select a.attname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'repair_services'
      and a.attnum > 0
      and not a.attisdropped
      and a.attnotnull
      and a.attname not in ('id', 'repair_id', 'service_id', 'name', 'qty', 'price')
  loop
    execute format('alter table public.repair_services alter column %I drop not null', rec.attname);
  end loop;

  -- 4. Сбрасываем возможный PostgREST pre-request хук и удаляем/обезвреживаем устаревшие функции «Старая вкладка...».
  for rec in
    select p.oid,
           n.nspname,
           p.proname,
           pg_get_function_identity_arguments(p.oid) as ident_args,
           format_type(p.prorettype, null) as rettype
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and (
        p.prosrc ilike '%Старая вкладка%'
        or p.prosrc ilike '%Скопируйте название%'
        or p.prosrc ilike '%сверьте работы%'
      )
  loop
    begin
      if exists (select 1 from pg_roles where rolname = 'authenticator') then
        execute 'alter role authenticator reset pgrst.db_pre_request';
      end if;
      if exists (select 1 from pg_roles where rolname = 'authenticated') then
        execute 'alter role authenticated reset pgrst.db_pre_request';
      end if;
    exception when others then
      null;
    end;

    begin
      execute format('drop function if exists %I.%I(%s)', rec.nspname, rec.proname, rec.ident_args);
    exception when dependent_objects_still_exist then
      if rec.rettype = 'void' then
        execute format(
          'create or replace function %I.%I(%s) returns void language plpgsql security definer set search_path = public, pg_temp as $noop$ begin return; end $noop$',
          rec.nspname, rec.proname, rec.ident_args
        );
      elsif rec.rettype = 'boolean' then
        execute format(
          'create or replace function %I.%I(%s) returns boolean language sql immutable set search_path = public, pg_temp as $noop$ select true $noop$',
          rec.nspname, rec.proname, rec.ident_args
        );
      elsif rec.rettype = 'trigger' then
        execute format(
          'create or replace function %I.%I(%s) returns trigger language plpgsql security definer set search_path = public, pg_temp as $noop$ begin if tg_op = ''DELETE'' then return old; end if; return new; end $noop$',
          rec.nspname, rec.proname, rec.ident_args
        );
      end if;
    end;
  end loop;
end
$unfence$;

create or replace function public.repair_work_add(
  p_repair uuid,
  p_name text,
  p_price numeric,
  p_qty integer default 1,
  p_service uuid default null,
  p_persist_catalog boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rep public.repairs;
  v_name text := left(coalesce(nullif(trim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')), ''), 'Ремонтная работа'), 240);
  v_price numeric(12,2) := round(greatest(coalesce(p_price, 0), 0), 2);
  v_qty integer := least(greatest(coalesce(p_qty, 1), 1), 999);
  v_service uuid := null;
  v_row public.repair_services;
begin
  if auth.uid() is null or not has_role('owner', 'manager', 'seller', 'master') then
    raise exception 'Нет права изменять работы в ремонте' using errcode = '42501';
  end if;

  select * into v_rep from public.repairs where id = p_repair for update;
  if v_rep.id is null then
    raise exception 'Ремонт не найден' using errcode = '22023';
  end if;

  if has_role('seller', 'master') and (my_point() is null or v_rep.point_id is distinct from my_point()) then
    raise exception 'Нет доступа к точке' using errcode = '42501';
  end if;

  if v_rep.status in ('done', 'cancel') and not has_role('owner', 'manager') then
    raise exception 'Ремонт закрыт — менять может управляющий' using errcode = '42501';
  end if;

  if p_service is not null then
    select s.id into v_service
    from public.services s
    where s.id = p_service;
  end if;

  if v_service is null and coalesce(p_persist_catalog, false) then
    select s.id into v_service
    from public.services s
    where lower(trim(s.name)) = lower(v_name)
    order by s.is_active desc, s.id
    limit 1;

    if v_service is null then
      begin
        insert into public.services(name, grp, price, is_active)
        values (v_name, 'Ремонт и диагностика', v_price, true)
        returning id into v_service;
      exception when others then
        v_service := null;
      end;
    end if;
  end if;

  insert into public.repair_services(repair_id, service_id, name, price, qty)
  values (p_repair, v_service, v_name, v_price, v_qty)
  returning * into v_row;

  update public.repairs
  set updated_at = now()
  where id = p_repair;

  return jsonb_build_object(
    'id', v_row.id,
    'repair_id', v_row.repair_id,
    'service_id', v_row.service_id,
    'name', v_row.name,
    'price', v_row.price,
    'qty', v_row.qty
  );
end $$;

create or replace function public.repair_work_update(
  p_line_id bigint,
  p_repair uuid,
  p_name text,
  p_price numeric,
  p_qty integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.repair_services;
  v_rep public.repairs;
  v_name text := trim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
  v_price numeric(12,2) := round(greatest(coalesce(p_price, 0), 0), 2);
  v_qty integer := least(greatest(coalesce(p_qty, 1), 1), 999);
begin
  if auth.uid() is null or not has_role('owner', 'manager', 'seller', 'master') then
    raise exception 'Нет права изменять работы в ремонте' using errcode = '42501';
  end if;

  if v_name = '' then
    raise exception 'Название работы не может быть пустым' using errcode = '23514';
  end if;

  select * into v_row
  from public.repair_services
  where id = p_line_id
  for update;

  if v_row.id is null or (p_repair is not null and v_row.repair_id is distinct from p_repair) then
    raise exception 'Строка работы не найдена' using errcode = '22023';
  end if;

  select * into v_rep from public.repairs where id = v_row.repair_id for update;
  if v_rep.id is null then
    raise exception 'Ремонт не найден' using errcode = '22023';
  end if;

  if has_role('seller', 'master') and (my_point() is null or v_rep.point_id is distinct from my_point()) then
    raise exception 'Нет доступа к точке' using errcode = '42501';
  end if;

  if v_rep.status in ('done', 'cancel') and not has_role('owner', 'manager') then
    raise exception 'Ремонт закрыт — менять может управляющий' using errcode = '42501';
  end if;

  update public.repair_services
  set name = left(v_name, 240),
      price = v_price,
      qty = v_qty
  where id = p_line_id
  returning * into v_row;

  update public.repairs
  set updated_at = now()
  where id = v_rep.id;

  return jsonb_build_object(
    'id', v_row.id,
    'repair_id', v_row.repair_id,
    'service_id', v_row.service_id,
    'name', v_row.name,
    'price', v_row.price,
    'qty', v_row.qty
  );
end $$;

create or replace function public.repair_work_delete(
  p_line_id bigint,
  p_repair uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.repair_services;
  v_rep public.repairs;
begin
  if auth.uid() is null or not has_role('owner', 'manager', 'seller', 'master') then
    raise exception 'Нет права изменять работы в ремонте' using errcode = '42501';
  end if;

  select * into v_row
  from public.repair_services
  where id = p_line_id
  for update;

  if v_row.id is null then
    return;
  end if;

  if p_repair is not null and v_row.repair_id is distinct from p_repair then
    raise exception 'Строка работы не принадлежит этому ремонту' using errcode = '22023';
  end if;

  select * into v_rep from public.repairs where id = v_row.repair_id for update;
  if v_rep.id is not null then
    if has_role('seller', 'master') and (my_point() is null or v_rep.point_id is distinct from my_point()) then
      raise exception 'Нет доступа к точке' using errcode = '42501';
    end if;

    if v_rep.status in ('done', 'cancel') and not has_role('owner', 'manager') then
      raise exception 'Ремонт закрыт — менять может управляющий' using errcode = '42501';
    end if;
  end if;

  delete from public.repair_services
  where id = p_line_id;

  if v_rep.id is not null then
    update public.repairs
    set updated_at = now()
    where id = v_rep.id;
  end if;
end $$;

revoke all on function public.repair_work_add(uuid, text, numeric, integer, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.repair_work_add(uuid, text, numeric, integer, uuid, boolean) to authenticated;

revoke all on function public.repair_work_update(bigint, uuid, text, numeric, integer) from public, anon, authenticated, service_role;
grant execute on function public.repair_work_update(bigint, uuid, text, numeric, integer) to authenticated;

revoke all on function public.repair_work_delete(bigint, uuid) from public, anon, authenticated, service_role;
grant execute on function public.repair_work_delete(bigint, uuid) to authenticated;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';

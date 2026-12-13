begin;

insert into auth.users(id) values
  ('b1040000-0000-4000-8000-000000000001'),
  ('b1040000-0000-4000-8000-000000000002'),
  ('b1040000-0000-4000-8000-000000000003');
insert into public.staff(id, full_name, role) values
  ('b1040000-0000-4000-8000-000000000001', 'Тестовый владелец точки', 'owner'),
  ('b1040000-0000-4000-8000-000000000002', 'Тестовый управляющий точки', 'manager'),
  ('b1040000-0000-4000-8000-000000000003', 'Тестовый продавец точки', 'seller');
insert into public.warehouses(name) values ('Тест: занятый склад');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1040000-0000-4000-8000-000000000001', true);

do $$
declare
  new_point_id constant uuid := 'b1040000-0000-4000-8000-000000000010';
begin
  if public.create_point_with_warehouse(new_point_id, 'Тест: новая точка', 'Тестовый адрес',
      null, null, null, true) is distinct from true then
    raise exception 'Владелец не смог создать точку';
  end if;

  if not exists (
    select 1 from public.points p
    join public.warehouses w on w.id = p.cash_wh join public.warehouses sw on sw.id=p.service_wh and sw.point_id=p.id and sw.is_active and sw.id<>w.id
    where p.id = new_point_id and w.point_id = p.id
      and w.name = p.name and w.address = p.address and w.is_active
  ) then
    raise exception 'Нужны разные склады кассы и сервиса';
  end if;

  begin
    update points set service_wh=cash_wh where id=new_point_id;
    raise exception 'Shared warehouse accepted';
  exception when check_violation then null; end;
  begin
    update warehouses set is_active=false where id=(select service_wh from points where id=new_point_id);
    raise exception 'Disabled assigned service warehouse';
  exception when check_violation then null; end;
  if public.create_point_with_warehouse(new_point_id, 'Тест: новая точка', 'Тестовый адрес',
      null, null, null, true) is distinct from false then
    raise exception 'Повтор уже выполненной операции должен вернуть прежний результат';
  end if;

  if (select count(*) from public.warehouses w where w.point_id = new_point_id) <> 2
    or (select count(*) from public.audit_log a where a.staff_id = auth.uid()
      and a.action = 'Новая точка' and a.ref = 'Тест: новая точка') <> 1 then
    raise exception 'Повтор создал дубликат склада или записи в журнале';
  end if;

  begin
    perform public.create_point_with_warehouse('b1040000-0000-4000-8000-000000000014',
      'Тест: новая точка', null, null, null, null, true);
    raise exception 'Запрос для другой точки должен вернуть ошибку занятого имени';
  exception when unique_violation then
    if sqlerrm <> 'Точка с таким названием уже есть' then raise; end if;
  end;

  begin
    perform public.create_point_with_warehouse('b1040000-0000-4000-8000-000000000011',
      'Тест: занятый склад', null, null, null, null, true);
    raise exception 'Создание должно завершиться ошибкой при занятом имени склада';
  exception when unique_violation then
    null;
  end;

  if exists (select 1 from public.points where id = 'b1040000-0000-4000-8000-000000000011')
    or exists (select 1 from public.audit_log where ref = 'Тест: занятый склад')
    or not exists (select 1 from public.warehouses w where w.name = 'Тест: занятый склад' and w.point_id is null) then
    raise exception 'Ошибка создания склада оставила частично записанные изменения';
  end if;
end $$;

select set_config('request.jwt.claim.sub', 'b1040000-0000-4000-8000-000000000002', true);
do $$
begin
  if public.create_point_with_warehouse('b1040000-0000-4000-8000-000000000012',
      'Тест: точка управляющего', null, null, null, null, false) is distinct from true then
    raise exception 'Управляющий не смог создать точку';
  end if;
  if not exists (select 1 from public.points p
    join public.warehouses w on w.id = p.cash_wh join public.warehouses sw on sw.id=p.service_wh and sw.point_id=p.id and sw.is_active and sw.id<>w.id
    where p.name = 'Тест: точка управляющего' and not p.is_active and w.is_active) then
    raise exception 'Закрытая точка должна получить склад, готовый к открытию точки';
  end if;
end $$;

select set_config('request.jwt.claim.sub', 'b1040000-0000-4000-8000-000000000003', true);
do $$
begin
  begin
    perform public.create_point_with_warehouse('b1040000-0000-4000-8000-000000000013',
      'Тест: запрещённая точка', null, null, null, null, true);
    raise exception 'Продавец получил право создать точку';
  exception when insufficient_privilege then
    null;
  end;

  if exists (select 1 from public.points where name = 'Тест: запрещённая точка')
    or exists (select 1 from public.warehouses where name = 'Тест: запрещённая точка')
    or exists (select 1 from public.audit_log where ref = 'Тест: запрещённая точка') then
    raise exception 'Запрещённый запрос изменил данные';
  end if;

  if has_function_privilege('anon', 'public.create_point_with_warehouse(uuid,text,text,text,text,text,boolean)', 'execute') then
    raise exception 'Анонимный пользователь получил право вызвать операцию';
  end if;
end $$;

rollback;

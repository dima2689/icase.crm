-- Очистка тестовых складов и точек
-- Оставляем только реальные рабочие склады и точки

-- Удаляем все тестовые склады (QA, тестовые и т.д.)
-- Перед удалением нужно убедиться что на них нет остатков
do $$
declare
  test_wh uuid;
  test_point uuid;
begin
  -- Удаляем склады с тестовыми названиями (QA, Test, Тестов)
  for test_wh in 
    select id from warehouses 
    where name ~* '(qa-|test|тестов|другая точка|service qa)'
    and id not in (select unnest(site_warehouses) from settings where id = 1)
    and id != (select site_reserve_wh from settings where id = 1)
  loop
    -- Проверяем что нет остатков
    if exists(select 1 from stock where warehouse_id = test_wh and qty != 0) then
      raise notice 'Склад % имеет остатки, пропускаем', (select name from warehouses where id = test_wh);
      continue;
    end if;
    
    -- Проверяем что не используется точкой
    if exists(select 1 from points where cash_wh = test_wh or service_wh = test_wh) then
      raise notice 'Склад % используется точкой, пропускаем', (select name from warehouses where id = test_wh);
      continue;
    end if;
    
    -- Удаляем склад
    delete from warehouses where id = test_wh;
    raise notice 'Удалён тестовый склад: %', test_wh;
  end loop;
  
  -- Удаляем тестовые точки (только если у них нет привязанных складов)
  for test_point in 
    select id from points 
    where name ~* '(qa-|test|тестов|другая точка|service qa)'
  loop
    -- Проверяем что нет складов
    if exists(select 1 from warehouses where point_id = test_point) then
      raise notice 'Точка % имеет склады, пропускаем', (select name from points where id = test_point);
      continue;
    end if;
    
    -- Проверяем что нет сотрудников
    if exists(select 1 from staff where point_id = test_point) then
      raise notice 'Точка % имеет сотрудников, пропускаем', (select name from points where id = test_point);
      continue;
    end if;
    
    -- Удаляем точку
    delete from points where id = test_point;
    raise notice 'Удалена тестовая точка: %', test_point;
  end loop;
end $$;

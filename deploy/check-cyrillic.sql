-- Standalone psql probe. No application tables or privileges required.
\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if lower('КАБЕЛЬ ЁЖ') <> 'кабель ёж'
     or strpos(lower('Касса Кабель 100'), lower('кабель')) = 0 then
    raise exception 'ICASE_CYRILLIC_SEARCH — PostgreSQL не приводит русские буквы к нижнему регистру. Проверьте поиск в истории кассы на копии базы.';
  end if;
end $$;
commit;
select 'Поиск по кириллице прошёл проверку' as result;

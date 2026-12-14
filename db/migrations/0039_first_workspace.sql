-- One already provisioned installation, one organization. No tenant selection from the browser.
create function public.setup_first_point(p_id uuid,p_company text,p_point text) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare company text:=nullif(btrim(p_company),''); title text:=nullif(btrim(p_point),'');
begin
  if not has_role('owner') then
    raise exception 'Первую настройку выполняет владелец' using errcode='42501';
  end if;
  if p_id is null or company is null or title is null then
    raise exception 'Укажите название компании и точки' using errcode='22023';
  end if;
  perform 1 from settings where id=1 for update;
  if not found then raise exception 'Не найдены настройки компании'; end if;
  if exists(select from points) then
    if exists(select from points p join settings s on s.id=1
      where p.id=p_id and p.name=title and s.shop_name=company and p.cash_wh<>p.service_wh) then
      return false;
    end if;
    raise exception 'Компания уже настроена. Обновите данные и проверьте точки.' using errcode='23514';
  end if;
  if not create_point_with_warehouse(p_id,title,null,null,null,null,true) then
    raise exception 'Точка уже существует' using errcode='23514';
  end if;
  update settings set shop_name=company where id=1;
  return true;
end $$;
revoke all on function public.setup_first_point(uuid,text,text) from public,anon;
grant execute on function public.setup_first_point(uuid,text,text) to authenticated;

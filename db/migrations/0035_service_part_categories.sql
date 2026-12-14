-- Classification is shared by service points. Membership still comes only from stock documents.
create table public.service_part_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 64)
);
create unique index service_part_category_name on public.service_part_categories(lower(name));
insert into public.service_part_categories(name) values
 ('Дисплеи'),('Аккумуляторы'),('Шлейфы'),('Камеры'),('Корпуса'),
 ('Разъёмы'),('Динамики и микрофоны'),('Кнопки'),('Компоненты плат'),('Расходные материалы');

create table public.service_part_assignments (
  product_id uuid primary key references public.products(id) on delete cascade,
  category_id uuid not null references public.service_part_categories(id)
);
alter table public.service_part_categories enable row level security;
alter table public.service_part_assignments enable row level security;
revoke all on public.service_part_categories, public.service_part_assignments from public,anon,authenticated,service_role;
grant select on public.service_part_categories, public.service_part_assignments to authenticated;
create policy read_service_categories on public.service_part_categories for select to authenticated using (is_staff());
create policy read_service_assignments on public.service_part_assignments for select to authenticated using (
  exists (select from public.stock s join public.points pt on pt.service_wh=s.warehouse_id
    where s.product_id=service_part_assignments.product_id and pt.is_active and can_work_at(pt.id))
);

create function public.save_service_category(p_id uuid,p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  label text:=trim(regexp_replace(coalesce(p_name,''),'[[:space:]]+',' ','g'));
  result uuid;
begin
  if not has_role('owner','manager','storekeeper') then
    raise exception 'Нет доступа к категориям запчастей' using errcode='42501';
  end if;
  if char_length(label) not between 1 and 64 or lower(label) in ('без категории','все категории') then
    raise exception 'Укажите другое название длиной до 64 символов' using errcode='23514';
  end if;
  if p_id is null then
    insert into service_part_categories(name) values(label) returning id into result;
  else
    update service_part_categories set name=label where id=p_id returning id into result;
    if not found then raise exception 'Категория не найдена' using errcode='23514'; end if;
  end if;
  return result;
exception when unique_violation then
  raise exception 'Такая категория уже есть' using errcode='23505';
end $$;

create function public.set_service_category(p_product uuid,p_wh uuid,p_category uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role('owner','manager','storekeeper') then
    raise exception 'Нет доступа к категориям запчастей' using errcode='42501';
  end if;
  perform 1 from products pr join stock s on s.product_id=pr.id
    join points pt on pt.service_wh=s.warehouse_id join warehouses w on w.id=pt.service_wh and w.point_id=pt.id
    where pr.id=p_product and s.warehouse_id=p_wh and pt.is_active and w.is_active and can_work_at(pt.id)
      and not pr.is_archived and not pr.track_serial and not exists (
        with recursive family as (
          select id,parent_id,is_device from categories where id=pr.category_id
          union select c.id,c.parent_id,c.is_device from categories c join family f on c.id=f.parent_id
        ) select from family where is_device
      ) for share of pr,s,pt,w;
  if not found then raise exception 'Запчасть недоступна на складе сервиса' using errcode='23514'; end if;
  if p_category is null then
    delete from service_part_assignments where product_id=p_product;
  else
    insert into service_part_assignments(product_id,category_id) values(p_product,p_category)
      on conflict(product_id) do update set category_id=excluded.category_id;
  end if;
end $$;
revoke all on function public.save_service_category(uuid,text),public.set_service_category(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_service_category(uuid,text),public.set_service_category(uuid,uuid,uuid) to authenticated;
do $$
begin
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.service_part_categories,public.service_part_assignments;
  end if;
end $$;

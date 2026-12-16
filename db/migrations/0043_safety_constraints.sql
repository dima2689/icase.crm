-- Захисні тригери та обмеження для запобігання втрати даних
-- Міграція 0043, 16 грудня 2026

-- 1. Заборона видалення складу з товаром
create or replace function check_warehouse_delete() returns trigger 
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  stock_count int;
  draft_docs int;
begin
  -- Перевірка залишків
  select count(*) into stock_count from stock where warehouse_id = old.id and qty > 0;
  if stock_count > 0 then
    raise exception 'Склад "%" містить товар (% позицій). Спочатку переведіть залишки на інший склад або спишіть', 
      old.name, stock_count;
  end if;
  
  -- Перевірка чорнових документів
  select count(*) into draft_docs from stock_docs 
    where (wh_from = old.id or wh_to = old.id) and status = 'draft';
  if draft_docs > 0 then
    raise exception 'Склад "%" використовується в % чорнових документах. Спочатку видаліть їх або проведіть', 
      old.name, draft_docs;
  end if;
  
  return old;
end $$;

drop trigger if exists trg_warehouse_delete on warehouses;
create trigger trg_warehouse_delete before delete on warehouses 
  for each row execute function check_warehouse_delete();

-- 2. Заборона видалення товару з залишками або в чорновиках
create or replace function check_product_delete() returns trigger 
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  stock_qty int;
  draft_lines int;
begin
  -- Перевірка залишків
  select coalesce(sum(qty), 0) into stock_qty from stock where product_id = old.id;
  if stock_qty > 0 then
    raise exception 'Товар "%" має залишок % од. на складі. Спочатку списайте або переведіть', 
      old.name, stock_qty;
  end if;
  
  -- Перевірка чорнових документів
  select count(*) into draft_lines from stock_doc_lines l 
    join stock_docs d on d.id = l.doc_id 
    where l.product_id = old.id and d.status = 'draft';
  if draft_lines > 0 then
    raise exception 'Товар "%" використовується в % чорнових документах. Спочатку видаліть їх або проведіть', 
      old.name, draft_lines;
  end if;
  
  return old;
end $$;

drop trigger if exists trg_product_delete on products;
create trigger trg_product_delete before delete on products 
  for each row execute function check_product_delete();

-- 3. CHECK-обмеження на порожні рядки штрих-кодів та серійників
alter table products drop constraint if exists chk_barcode_not_empty;
alter table products add constraint chk_barcode_not_empty 
  check (barcode is null or barcode <> '');

alter table products drop constraint if exists chk_serial_not_empty;
alter table products add constraint chk_serial_not_empty 
  check (serial is null or serial <> '');

alter table products drop constraint if exists chk_sku_not_empty;
alter table products add constraint chk_sku_not_empty 
  check (sku is null or sku <> '');



-- 5. Додаємо функцію для масового видалення чорнових документів
create or replace function delete_draft_docs(p_doc_ids uuid[])
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  deleted_count int := 0;
  doc_id uuid;
begin
  if not has_role('owner','manager','storekeeper') then 
    raise exception 'Немає права видаляти документи'; 
  end if;
  
  foreach doc_id in array p_doc_ids loop
    -- Перевіряємо що документ є чорновик
    if exists(select 1 from stock_docs where id = doc_id and status = 'draft') then
      delete from stock_doc_lines where doc_id = doc_id;
      delete from stock_docs where id = doc_id;
      deleted_count := deleted_count + 1;
    end if;
  end loop;
  
  return deleted_count;
end $$;

grant execute on function delete_draft_docs(uuid[]) to authenticated;

-- 6. Функція для перевірки дубля клієнта по телефону
create or replace function find_customer_by_phone(p_phone text)
returns table(id uuid, name text, phone text, created_at timestamptz) 
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Нормалізуємо телефон: видаляємо всі символи крім цифр
  p_phone := regexp_replace(p_phone, '[^0-9]', '', 'g');
  
  -- Якщо починається з 8, замінюємо на 7
  if p_phone ~ '^8' then
    p_phone := '7' || substring(p_phone from 2);
  end if;
  
  -- Якщо 10 цифр, додаємо 7 на початок
  if length(p_phone) = 10 then
    p_phone := '7' || p_phone;
  end if;
  
  return query
    select c.id, c.name, c.phone, c.created_at
    from customers c
    where regexp_replace(c.phone, '[^0-9]', '', 'g') = p_phone
    order by c.created_at desc
    limit 5;
end $$;

grant execute on function find_customer_by_phone(text) to authenticated;

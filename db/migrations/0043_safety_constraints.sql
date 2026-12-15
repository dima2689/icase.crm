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

-- 4. Блокування stock перед продажем (захист від race condition)
-- Видаляємо стару версію та створюємо нову з блокуванням
drop function if exists create_sale(uuid, uuid, jsonb, jsonb, numeric, text, numeric, text, sale_channel);

create function create_sale(
  p_wh uuid, p_customer uuid, p_items jsonb, p_payments jsonb,
  p_total numeric, p_imei text default null, p_repair numeric default 0, 
  p_note text default null, p_channel sale_channel default 'store'
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale uuid; v_shift uuid; v_num text; v_point uuid; it record; pm record;
  v_stock_qty int;
begin
  if not has_role('seller','manager','owner') then 
    raise exception 'Немає права створювати продажі'; 
  end if;
  
  select point_id into v_point from warehouses where id = p_wh;
  if p_channel = 'store' then 
    v_shift := current_shift(v_point); 
  end if;
  
  v_num := 'ПР-' || nextval('sale_num_seq');
  v_sale := gen_random_uuid();
  
  insert into sales(id, num, point_id, warehouse_id, customer_id, total, imei, repair_charge, note, shift_id, channel, status)
    values (v_sale, v_num, v_point, p_wh, p_customer, p_total, p_imei, p_repair, p_note, v_shift, p_channel, 'completed');
  
  -- Перевіряємо та блокуємо залишки перед вставкою
  for it in select * from jsonb_to_recordset(p_items) as x(product_id uuid, qty int, price numeric, cost numeric) loop
    -- Блокуємо рядок stock щоб уникнути race condition
    select coalesce(qty, 0) into v_stock_qty from stock 
      where product_id = it.product_id and warehouse_id = p_wh
      for update;
    
    if v_stock_qty < it.qty then
      raise exception 'Недостатньо товару "%". На складі: %, потрібно: %', 
        (select name from products where id = it.product_id), v_stock_qty, it.qty;
    end if;
    
    insert into sale_items(sale_id, product_id, qty, price, cost)
      values (v_sale, it.product_id, it.qty, it.price, coalesce(it.cost, 0));
    
    insert into stock_movements(product_id, warehouse_id, type, qty, ref, sale_id)
      values (it.product_id, p_wh, 'sale', -it.qty, v_num, v_sale);
  end loop;
  
  for pm in select * from jsonb_to_recordset(p_payments) as x(method pay_method, amount numeric) loop
    if p_channel = 'store' and v_shift is not null then
      insert into cash_ops(shift_id, type, method, amount, ref)
        values (v_shift, 'sale', pm.method, pm.amount, v_num);
    end if;
  end loop;
  
  insert into audit_log(action, ref, details) 
    values ('Продаж', v_num, p_total::text);
  
  return v_sale;
end $$;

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

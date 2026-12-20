-- Preserve the source offset verbatim. A legacy upload has no source timestamps.
alter table public.supplier_prices
  add column if not exists published_at varchar(40),
  add column if not exists valid_until varchar(40);

create or replace function public.supplier_price_load(p_supplier uuid, p_rows jsonb, p_mode text default 'replace') returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not coalesce(has_role('owner','manager','storekeeper'),false) then raise exception 'Нет права загружать прайсы'; end if;
  if not exists (select 1 from suppliers where id = p_supplier) then raise exception 'Поставщик не найден'; end if;
  if p_mode = 'replace' then delete from supplier_prices where supplier_id = p_supplier; end if;
  insert into supplier_prices(supplier_id, name, sku, brand, price, stock, note, published_at, valid_until, product_id)
  select p_supplier, left(trim(r->>'name'),300), nullif(trim(r->>'sku'),''), nullif(trim(r->>'brand'),''),
         coalesce(substring(regexp_replace(replace(coalesce(r->>'price',''),',','.'),'\s','','g') from '[0-9]+(?:\.[0-9]+)?')::numeric,0),
         nullif(trim(r->>'stock'),''), nullif(trim(r->>'note'),''),
         nullif(trim(r->>'published_at'),''), nullif(trim(r->>'valid_until'),''),
         coalesce(
           (select p.id from products p where nullif(trim(r->>'sku'),'') is not null and (p.sku = trim(r->>'sku') or p.barcode = trim(r->>'sku')) limit 1),
           (select p.id from products p where lower(p.name) = lower(trim(r->>'name')) and not p.is_archived limit 1))
  from jsonb_array_elements(p_rows) r
  where nullif(trim(r->>'name'),'') is not null;
  get diagnostics n = row_count;
  update suppliers set price_updated_at = now() where id = p_supplier;
  return n;
end $$;

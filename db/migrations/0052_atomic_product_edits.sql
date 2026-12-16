-- One preview, one transaction. Use the same policies as individual edits.
create or replace function public.edit_products_batch(p_rows jsonb) returns integer
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  n integer;
  r record;
  j jsonb;
begin
  if has_role('owner','manager','storekeeper') is not true then
    raise exception 'Нет права изменять товары';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)=0 then
    raise exception 'Товары не выбраны' using errcode='23514';
  end if;
  -- Lock in a stable order before reading the separately granted purchase prices.
  perform 1 from products where id in (select (value->>'id')::uuid from jsonb_array_elements(p_rows))
    order by id for update;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_rows) then
    raise exception 'Список товаров изменился. Обновите склад' using errcode='23514';
  end if;
  for r in select x.*, p.price, p.old_price, c.cost from jsonb_to_recordset(p_rows)
    as x(id uuid, before_price numeric, before_old numeric, before_cost numeric, patch jsonb)
    join products p on p.id=x.id left join costs_products() c on c.id=x.id
  loop
    j:=r.patch;
    if r.cost is null or r.price is distinct from r.before_price or r.old_price is distinct from r.before_old
       or r.cost is distinct from r.before_cost then
      raise exception 'Цены изменились. Обновите склад и проверьте предпросмотр' using errcode='23514';
    end if;
    if jsonb_typeof(j) is distinct from 'object' or j='{}'::jsonb or
       j - array['price','old_price','cost','category_id','brand','min_qty','warranty_months','on_site','on_avito'] <> '{}'::jsonb or
       (j ? 'old_price' and j->'old_price'<>'null'::jsonb) or
       exists(select from jsonb_each(j) where key in ('price','cost','min_qty','warranty_months') and
         (jsonb_typeof(value)<>'number' or value::numeric<0 or value::numeric<>round(value::numeric,2))) then
      raise exception 'Проверьте параметры товаров' using errcode='23514';
    end if;
    -- cost is intentionally not SELECTable through the products table.
    update products set
      price=coalesce((j->>'price')::numeric,price),
      cost=coalesce((j->>'cost')::numeric,r.cost),
      old_price=case when j ? 'old_price' then null else old_price end,
      category_id=case when j ? 'category_id' then (j->>'category_id')::uuid else category_id end,
      brand=case when j ? 'brand' then j->>'brand' else brand end,
      min_qty=coalesce((j->>'min_qty')::integer,min_qty),
      warranty_months=coalesce((j->>'warranty_months')::integer,warranty_months),
      on_site=coalesce((j->>'on_site')::boolean,on_site),
      on_avito=coalesce((j->>'on_avito')::boolean,on_avito),
      updated_at=now()
    where id=r.id;
    if not found then raise exception 'Не удалось изменить товар'; end if;
  end loop;
  insert into audit_log(staff_id,action,ref) values(auth.uid(),'Массовое изменение товаров','Обновлено: '||n||' шт.');
  return n;
end $$;
revoke all on function public.edit_products_batch(jsonb) from public, anon;
grant execute on function public.edit_products_batch(jsonb) to authenticated;

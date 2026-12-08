-- Полноценный двусторонний обмен CRM и сайта: заказы, заявки Trade-In, сервис, предзаказы, мост CMS и лояльность.
alter table public.settings add column if not exists site_inquiries boolean not null default true, add column if not exists site_cms_url text;
alter table public.site_orders add column if not exists source text not null default 'site' check (source in ('site','woocommerce','store','cms')),
add column if not exists ext_id text, add column if not exists trade_in jsonb,
add column if not exists bonus_used numeric(12,2) not null default 0 check (bonus_used >= 0), add column if not exists promo_code text;
update public.site_orders set source = 'woocommerce', ext_id = woo_id::text where woo_id is not null and ext_id is null;
create unique index if not exists site_orders_source_ext_idx on public.site_orders(source, ext_id) where ext_id is not null;
create sequence if not exists public.site_inquiry_num_seq start 1001;
revoke all on sequence public.site_inquiry_num_seq from public, anon, authenticated;
grant usage, select on sequence public.site_inquiry_num_seq to service_role;
create table if not exists public.site_inquiries ( id uuid primary key default gen_random_uuid(),
num text not null unique default 'ЗС-' || nextval('public.site_inquiry_num_seq'),
source text not null default 'site' check (source in ('site','woocommerce','store','cms')), ext_id text,
kind text not null check (kind in ('trade_in','service','preorder','waitlist','callback')),
status text not null default 'new' check (status in ('new','in_progress','converted','done','cancelled')),
customer_id uuid references public.customers(id) on delete set null, point_id uuid references public.points(id) on delete set null,
order_id uuid references public.site_orders(id) on delete set null, product_id uuid references public.products(id) on delete set null,
unit_id uuid references public.units(id) on delete set null, name text, phone text, email text, title text not null, estimate numeric(12,2), final_estimate numeric(12,2),
payload jsonb not null default '{}'::jsonb, note text, manager_note text, deal_id uuid references public.buy_deals(id) on delete set null,
repair_id uuid references public.repairs(id) on delete set null, preorder_id uuid references public.preorders(id) on delete set null,
waitlist_id uuid references public.waitlist(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now() );
create unique index if not exists site_inquiries_source_ext_idx on public.site_inquiries(source, ext_id) where ext_id is not null;
create index if not exists site_inquiries_status_kind_idx on public.site_inquiries(status, kind, created_at desc);
create index if not exists site_inquiries_customer_idx on public.site_inquiries(customer_id);
create index if not exists site_inquiries_point_idx on public.site_inquiries(point_id);
create index if not exists site_inquiries_order_idx on public.site_inquiries(order_id);
create index if not exists site_inquiries_product_idx on public.site_inquiries(product_id);
create index if not exists site_inquiries_unit_idx on public.site_inquiries(unit_id);
create index if not exists site_inquiries_deal_idx on public.site_inquiries(deal_id);
create index if not exists site_inquiries_repair_idx on public.site_inquiries(repair_id);
create index if not exists site_inquiries_preorder_idx on public.site_inquiries(preorder_id);
create index if not exists site_inquiries_waitlist_idx on public.site_inquiries(waitlist_id);
alter table public.site_inquiries enable row level security;
revoke all on public.site_inquiries from public, anon, authenticated, service_role;
grant select on public.site_inquiries to authenticated;
grant select, insert, update, delete on public.site_inquiries to service_role;
drop policy if exists site_inquiries_staff_read on public.site_inquiries;
create policy site_inquiries_staff_read on public.site_inquiries for select using (public.has_role('owner','manager','seller','storekeeper','master'));
do $$ begin alter publication supabase_realtime add table public.site_inquiries; exception when others then null; end $$;
create or replace function public.site_config() returns jsonb language plpgsql security definer set search_path = public, vault as $$ declare st public.settings; begin
select * into st from public.settings where id = 1;
return jsonb_build_object( 'mode', st.site_mode, 'hook_url', st.site_hook_url, 'cms_url', st.site_cms_url, 'sync', st.site_sync, 'orders', st.site_orders,
'inquiries', st.site_inquiries, 'url', st.site_url, 'new_status', st.site_new_status, 'fields', st.site_fields,
'woo_key', (select decrypted_secret from vault.decrypted_secrets where name = 'icase_woo_key'),
'woo_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'icase_woo_secret'),
'api_key', (select decrypted_secret from vault.decrypted_secrets where name = 'icase_site_api_key'),
'hook_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'icase_site_hook_secret') );
end $$;
revoke all on function public.site_config() from public, anon, authenticated;
grant execute on function public.site_config() to service_role;
create or replace function public.site_feed(p_ids uuid[] default null) returns jsonb language plpgsql stable security definer set search_path = public as $$ declare
st public.settings;
p public.products;
u public.units;
out jsonb := '[]'::jsonb;
cat text[];
c public.categories;
pc public.categories;
q int;
w int;
whs jsonb;
begin select * into st from public.settings where id = 1;
for p in select * from public.products where (p_ids is null and (on_site or woo_id is not null or id in (select product_id from public.units where woo_id is not null)))
or id = any(p_ids) loop select * into c from public.categories where id = p.category_id;
select * into pc from public.categories where id = c.parent_id;
cat := array_remove(array[pc.name, c.name], null);
w := case when coalesce(c.is_device, false) or coalesce(pc.is_device, false) then coalesce(nullif(p.warranty_months, 0), st.device_warranty_months) else p.warranty_months
end;
if p.track_serial and public.site_is_used(p) then for u in select * from public.units where product_id = p.id
and (woo_id is not null or (status = 'in_stock' and on_site and warehouse_id = any(st.site_warehouses))) loop
select coalesce(jsonb_agg(jsonb_build_object('id', wh.id, 'name', wh.name, 'point_id', wh.point_id, 'qty', 1)), '[]'::jsonb) into whs from public.warehouses wh
where wh.id = u.warehouse_id and u.status = 'in_stock' and u.on_site and u.warehouse_id = any(st.site_warehouses);
out := out || jsonb_build_object( 'kind', 'unit', 'crm_id', u.id, 'unit_id', u.id, 'product_id', p.id, 'woo_id', u.woo_id,
'sku', 'U-' || coalesce(u.imei, u.serial_no, left(u.id::text, 8)), 'barcode', p.barcode,
'name', concat_ws(' · ', p.name, coalesce(u.condition, p.condition), case when u.battery_health is not null then 'АКБ ' || u.battery_health || '%' end),
'price', coalesce(u.price, p.price), 'old_price', p.old_price,
'qty', case when p.on_site and not p.is_archived and u.status = 'in_stock' and u.on_site and u.warehouse_id = any(st.site_warehouses) then 1 else 0 end,
'visible', p.on_site and not p.is_archived and u.status = 'in_stock' and u.on_site and u.warehouse_id = any(st.site_warehouses), 'categories', to_jsonb(cat),
'brand', p.brand, 'model', p.model, 'memory', p.memory, 'color', p.color, 'condition', coalesce(u.condition, p.condition), 'battery', u.battery_health,
'kit', coalesce(u.kit, p.kit), 'diagnostics', coalesce(u.diagnostics, p.diagnostics), 'used', coalesce(u.attrs, '{}'::jsonb), 'attrs', coalesce(p.attrs, '{}'::jsonb),
'warranty', w, 'description', p.description, 'photos', to_jsonb(p.photos), 'warehouses', whs );
end loop;
else if p.track_serial then select count(*) into q from public.units where product_id = p.id and status = 'in_stock' and warehouse_id = any(st.site_warehouses);
select coalesce(jsonb_agg(jsonb_build_object('id', wh.id, 'name', wh.name, 'point_id', wh.point_id, 'qty', cnt) order by wh.sort, wh.name), '[]'::jsonb) into whs from (
select warehouse_id, count(*)::int as cnt from public.units where product_id = p.id and status = 'in_stock' and warehouse_id = any(st.site_warehouses)
group by warehouse_id ) uq join public.warehouses wh on wh.id = uq.warehouse_id;
else select coalesce(sum(qty), 0) into q from public.stock where product_id = p.id and warehouse_id = any(st.site_warehouses);
select coalesce(jsonb_agg(jsonb_build_object('id', wh.id, 'name', wh.name, 'point_id', wh.point_id, 'qty', s.qty) order by wh.sort, wh.name), '[]'::jsonb) into whs
from public.stock s join public.warehouses wh on wh.id = s.warehouse_id where s.product_id = p.id and s.warehouse_id = any(st.site_warehouses) and s.qty > 0;
end if;
out := out || jsonb_build_object( 'kind', 'product', 'crm_id', p.id, 'product_id', p.id, 'woo_id', p.woo_id,
'sku', coalesce(p.sku, p.barcode, 'CRM-' || left(p.id::text, 8)), 'barcode', p.barcode, 'name', p.name, 'price', p.price, 'old_price', p.old_price,
'qty', case when p.on_site and not p.is_archived then q else 0 end, 'visible', p.on_site and not p.is_archived, 'categories', to_jsonb(cat), 'brand', p.brand,
'model', p.model, 'memory', p.memory, 'color', p.color, 'condition', p.condition, 'kit', p.kit, 'diagnostics', p.diagnostics, 'attrs', coalesce(p.attrs, '{}'::jsonb),
'warranty', w, 'description', p.description, 'photos', to_jsonb(p.photos), 'warehouses', case when p.on_site and not p.is_archived then whs else '[]'::jsonb end );
end if;
end loop;
return out;
end $$;
revoke all on function public.site_feed(uuid[]) from public, anon, authenticated;
grant execute on function public.site_feed(uuid[]) to service_role;
create or replace function public.site_resolve_item( p_woo bigint, p_sku text, p_product_id uuid default null, p_unit_id uuid default null, out o_product uuid,
out o_unit uuid ) language plpgsql stable security definer set search_path = public as $$ begin if p_unit_id is not null then
select product_id, id into o_product, o_unit from public.units where id = p_unit_id;
if o_unit is not null then return; end if;
end if;
if p_product_id is not null then select id into o_product from public.products where id = p_product_id;
if o_product is not null then return; end if;
select product_id, id into o_product, o_unit from public.units where id = p_product_id;
if o_unit is not null then return; end if;
end if;
select r.o_product, r.o_unit into o_product, o_unit from public.site_resolve(p_woo, p_sku) r;
end $$;
revoke all on function public.site_resolve_item(bigint, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.site_resolve_item(bigint, text, uuid, uuid) to service_role;
create or replace function public.site_customer_ensure( p_phone text, p_name text, p_email text default null, p_source text default 'Сайт'
) returns uuid language plpgsql security definer set search_path = public as $$ declare v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
v_name text := nullif(btrim(coalesce(p_name, '')), '');
v_email text := nullif(btrim(coalesce(p_email, '')), '');
v_cust public.customers;
v_id uuid;
begin if length(v_phone) = 10 then select * into v_cust from public.customers where phone = v_phone and merged_into is null limit 1;
if v_cust.id is not null then if (v_name is not null and (v_cust.name is null or v_cust.name = '' or v_cust.name = 'Без имени'))
or (v_email is not null and coalesce(v_cust.email, '') = '') then update public.customers
set name = case when v_name is not null and (name is null or name = '' or name = 'Без имени') then v_name else name end, email = coalesce(nullif(email, ''), v_email),
updated_at = now() where id = v_cust.id;
end if;
return v_cust.id;
end if;
insert into public.customers(name, phone, email, source) values (coalesce(v_name, 'Без имени'), v_phone, v_email, coalesce(nullif(btrim(p_source), ''), 'Сайт'))
returning id into v_id;
return v_id;
end if;
return null;
end $$;
revoke all on function public.site_customer_ensure(text, text, text, text) from public, anon, authenticated;
grant execute on function public.site_customer_ensure(text, text, text, text) to service_role;
create or replace function public.site_inquiry_upsert(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ declare
v_source text := coalesce(nullif(btrim(p->>'source'), ''), 'site');
v_ext_id text := nullif(btrim(coalesce(p->>'ext_id', p->>'id', '')), '');
v_kind text := coalesce(nullif(btrim(p->>'kind'), ''), 'callback');
v_phone text := right(regexp_replace(coalesce(p#>>'{customer,phone}', p->>'phone', ''), '\D', '', 'g'), 10);
v_name text := nullif(btrim(coalesce(p#>>'{customer,name}', p->>'name', '')), '');
v_email text := nullif(btrim(coalesce(p#>>'{customer,email}', p->>'email', '')), '');
v_title text := nullif(btrim(coalesce(p->>'title', p->>'device', p->>'request', '')), '');
v_est numeric(12,2);
v_note text := nullif(btrim(coalesce(p->>'comment', p->>'note', '')), '');
v_payload jsonb := coalesce(p->'payload', '{}'::jsonb);
v_cust uuid;
v_prod uuid;
v_unit uuid;
v_order uuid := null;
v_point uuid := null;
v_pid_raw text := nullif(btrim(coalesce(p->>'product_id', v_payload->>'product_id', '')), '');
v_uid_raw text := nullif(btrim(coalesce(p->>'unit_id', v_payload->>'unit_id', '')), '');
v_oid_raw text := nullif(btrim(coalesce(p->>'order_id', '')), '');
v_ptid_raw text := nullif(btrim(coalesce(p->>'point_id', '')), '');
v_sku text := nullif(btrim(coalesce(p->>'sku', v_payload->>'sku', v_payload->>'target_sku', '')), '');
v_row public.site_inquiries;
v_kind_label text;
begin if v_source not in ('site','woocommerce','store','cms') then v_source := 'site'; end if;
if v_kind = 'repair' then v_kind := 'service'; end if;
if v_kind in ('one_click','quick_order','lead','question') then v_kind := 'callback'; end if;
if v_kind not in ('trade_in','service','preorder','waitlist','callback') then raise exception 'Неизвестный тип заявки: %', v_kind;
end if;
begin if p ? 'estimate' and nullif(btrim(p->>'estimate'), '') is not null then v_est := round((p->>'estimate')::numeric, 2);
elsif v_payload ? 'estimate' and nullif(btrim(v_payload->>'estimate'), '') is not null then v_est := round((v_payload->>'estimate')::numeric, 2);
end if;
exception when others then v_est := null;
end;
if v_pid_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_prod := v_pid_raw::uuid; end if;
if v_uid_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_unit := v_uid_raw::uuid; end if;
if v_oid_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then select id into v_order from public.site_orders where id = v_oid_raw::uuid;
end if;
if v_ptid_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then select id into v_point from public.points where id = v_ptid_raw::uuid;
end if;
select r.o_product, r.o_unit into v_prod, v_unit from public.site_resolve_item(null, v_sku, v_prod, v_unit) r;
if v_title is null then v_title := concat_ws(' ', nullif(btrim(coalesce(v_payload->>'brand', '')), ''),
nullif(btrim(coalesce(v_payload->>'model', v_payload->>'device', '')), ''), nullif(btrim(coalesce(v_payload->>'memory', '')), ''),
nullif(btrim(coalesce(v_payload->>'color', '')), '') );
end if;
if coalesce(v_title, '') = '' and v_prod is not null then select name into v_title from public.products where id = v_prod;
end if;
if coalesce(v_title, '') = '' then v_title := case v_kind when 'trade_in' then 'Оценка Trade-In' when 'service' then 'Заявка на ремонт'
when 'preorder' then 'Предзаказ с сайта' when 'waitlist' then 'Лист ожидания' else 'Обратный звонок с сайта' end;
end if;
v_cust := public.site_customer_ensure(v_phone, v_name, v_email, 'Сайт');
if v_ext_id is not null then select * into v_row from public.site_inquiries where source = v_source and ext_id = v_ext_id for update;
end if;
if v_row.id is not null then update public.site_inquiries set customer_id = coalesce(customer_id, v_cust), point_id = coalesce(point_id, v_point),
order_id = coalesce(order_id, v_order), product_id = coalesce(product_id, v_prod), unit_id = coalesce(unit_id, v_unit), name = coalesce(v_name, name),
phone = coalesce(nullif(v_phone, ''), phone), email = coalesce(v_email, email), title = coalesce(nullif(v_title, ''), title), estimate = coalesce(v_est, estimate),
payload = v_row.payload || v_payload, note = coalesce(v_note, note), updated_at = now() where id = v_row.id returning * into v_row;
else insert into public.site_inquiries( source, ext_id, kind, customer_id, point_id, order_id, product_id, unit_id, name, phone, email, title, estimate, payload, note
) values ( v_source, v_ext_id, v_kind, v_cust, v_point, v_order, v_prod, v_unit,
v_name, nullif(v_phone, ''), v_email, left(v_title, 300), v_est, v_payload, left(v_note, 2000) ) returning * into v_row;
v_kind_label := case v_kind when 'trade_in' then 'Trade-In с сайта' when 'service' then 'Заявка на ремонт с сайта' when 'preorder' then 'Предзаказ с сайта'
when 'waitlist' then 'Запрос наличия с сайта' else 'Заявка с сайта' end;
insert into public.tasks(auto_key, title, note, due_date, point_id, customer_id, ref_type, ref_id) values ( 'site_inq:' || v_row.id::text,
v_kind_label || ' ' || v_row.num || ': ' || left(v_row.title, 120), concat_ws(' · ', v_row.name, case when v_row.phone is not null then '+7 ' || v_row.phone end,
case when v_row.estimate is not null then round(v_row.estimate)::text || ' ₽' end, left(v_row.note, 200)), current_date, v_row.point_id, v_row.customer_id,
'site_inquiry', v_row.id::text ) on conflict (auto_key) do nothing;
insert into public.audit_log(action, ref, details)
values (v_kind_label, v_row.num, left(concat_ws(' · ', v_row.title, coalesce(round(v_row.estimate)::text || ' ₽', '')), 250));
end if;
return jsonb_build_object( 'id', v_row.id, 'num', v_row.num, 'kind', v_row.kind, 'status', v_row.status, 'title', v_row.title, 'estimate', v_row.estimate,
'final_estimate', v_row.final_estimate, 'created_at', v_row.created_at );
end $$;
revoke all on function public.site_inquiry_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.site_inquiry_upsert(jsonb) to service_role;
create or replace function public.site_inquiry_public( p_num text, p_phone4 text default null, p_source text default null, p_ext_id text default null
) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$ declare v_row public.site_inquiries;
v_norm_num text := replace(upper(btrim(coalesce(p_num, ''))), '3C-', 'ЗС-');
v_digits text := regexp_replace(coalesce(p_phone4, ''), '\D', '', 'g');
begin if p_ext_id is not null and btrim(p_ext_id) <> '' then select * into v_row from public.site_inquiries where ext_id = btrim(p_ext_id)
and (p_source is null or btrim(p_source) = '' or source = btrim(p_source)) order by created_at desc limit 1;
elsif v_norm_num <> '' and length(v_digits) >= 4 then select * into v_row from public.site_inquiries where upper(num) = v_norm_num
and right(coalesce(phone, ''), 4) = right(v_digits, 4) limit 1;
end if;
if v_row.id is null then return null; end if;
return jsonb_build_object( 'id', v_row.id, 'ext_id', v_row.ext_id, 'source', v_row.source, 'num', v_row.num, 'kind', v_row.kind, 'status', v_row.status,
'title', v_row.title, 'estimate', v_row.estimate, 'final_estimate', v_row.final_estimate, 'manager_note', v_row.manager_note,
'deal_num', (select num from public.buy_deals where id = v_row.deal_id), 'repair_num', (select num from public.repairs where id = v_row.repair_id),
'preorder_num', (select num from public.preorders where id = v_row.preorder_id), 'created_at', v_row.created_at, 'updated_at', v_row.updated_at );
end $$;
revoke all on function public.site_inquiry_public(text, text, text, text) from public, anon, authenticated;
grant execute on function public.site_inquiry_public(text, text, text, text) to service_role;
create or replace function public.site_inquiry_update( p_id uuid, p_status text, p_final_estimate numeric default null, p_manager_note text default null,
p_deal_id uuid default null, p_preorder_id uuid default null ) returns void language plpgsql security definer set search_path = public, pg_temp as $$ declare
q public.site_inquiries;
begin if not public.has_role('owner','manager','seller','storekeeper','master') then raise exception 'Нет права';
end if;
if p_status not in ('new','in_progress','converted','done','cancelled') then raise exception 'Недопустимый статус заявки';
end if;
select * into q from public.site_inquiries where id = p_id for update;
if q.id is null then raise exception 'Заявка не найдена'; end if;
update public.site_inquiries set status = p_status, final_estimate = coalesce(p_final_estimate, final_estimate),
manager_note = case when p_manager_note is not null then nullif(btrim(p_manager_note), '') else manager_note end, deal_id = coalesce(p_deal_id, deal_id),
preorder_id = coalesce(p_preorder_id, preorder_id), updated_at = now() where id = p_id returning * into q;
if p_status in ('converted','done','cancelled') then update public.tasks set status = case when p_status = 'cancelled' then 'cancelled' else 'done' end, done_at = now(),
done_by = auth.uid() where auto_key = 'site_inq:' || q.id::text and status = 'open';
end if;
perform public.site_enqueue('inquiry_status', jsonb_build_object( 'inquiry_id', q.id, 'id', coalesce(q.ext_id, q.id::text), 'ext_id', q.ext_id, 'num', q.num,
'source', q.source, 'kind', q.kind, 'status', q.status, 'final_estimate', q.final_estimate, 'manager_note', q.manager_note,
'deal_num', (select num from public.buy_deals where id = q.deal_id), 'repair_num', (select num from public.repairs where id = q.repair_id),
'preorder_num', (select num from public.preorders where id = q.preorder_id) ));
end $$;
revoke all on function public.site_inquiry_update(uuid, text, numeric, text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.site_inquiry_update(uuid, text, numeric, text, uuid, uuid) to authenticated;
create or replace function public.site_inquiry_to_repair( p_id uuid, p_point_id uuid default null, p_problem text default null, p_estimate numeric default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ declare q public.site_inquiries; v_cust uuid; v_rep_id uuid; v_rep_num text;
v_problem text;
v_device text;
v_pt uuid;
begin if not public.has_role('owner','manager','seller','master') then raise exception 'Нет права принимать ремонт';
end if;
select * into q from public.site_inquiries where id = p_id for update;
if q.id is null then raise exception 'Заявка не найдена'; end if;
if q.repair_id is not null then select num into v_rep_num from public.repairs where id = q.repair_id;
return jsonb_build_object('repair_id', q.repair_id, 'repair_num', v_rep_num);
end if;
v_cust := q.customer_id;
if v_cust is null then insert into public.customers(name, phone, email, source)
values (coalesce(nullif(q.name, ''), 'Клиент с сайта'), nullif(q.phone, ''), q.email, 'Сайт') returning id into v_cust;
end if;
v_device := coalesce(nullif(btrim(coalesce(q.payload->>'device', q.payload->>'model', q.title)), ''), 'Устройство');
v_problem := coalesce( nullif(btrim(p_problem), ''), nullif(btrim(coalesce(q.payload->>'problem', q.payload->>'service_name', q.note)), ''), 'Заявка с сайта ' || q.num );
v_pt := coalesce(p_point_id, q.point_id, public.my_point(), (select id from public.points where is_active order by sort limit 1));
v_rep_id := public.repair_create(jsonb_build_object( 'customer_id', v_cust, 'point_id', v_pt, 'device', v_device,
'imei', nullif(btrim(coalesce(q.payload->>'imei', '')), ''), 'problem', v_problem, 'kit', nullif(btrim(coalesce(q.payload->>'kit', '')), ''),
'appearance', nullif(btrim(coalesce(q.payload->>'condition', '')), ''), 'estimate', coalesce(p_estimate, q.final_estimate, q.estimate, 0),
'source', 'Сайт (' || q.num || ')' ));
select num into v_rep_num from public.repairs where id = v_rep_id;
update public.site_inquiries set customer_id = v_cust, point_id = coalesce(point_id, v_pt), repair_id = v_rep_id, status = 'converted',
final_estimate = coalesce(p_estimate, final_estimate, estimate), updated_at = now() where id = q.id;
update public.tasks set status = 'done', done_at = now(), done_by = auth.uid() where auto_key = 'site_inq:' || q.id::text and status = 'open';
perform public.site_enqueue('inquiry_status', jsonb_build_object( 'inquiry_id', q.id, 'id', coalesce(q.ext_id, q.id::text), 'ext_id', q.ext_id, 'num', q.num,
'source', q.source, 'kind', q.kind, 'status', 'converted', 'repair_id', v_rep_id, 'repair_num', v_rep_num,
'final_estimate', coalesce(p_estimate, q.final_estimate, q.estimate) ));
return jsonb_build_object('repair_id', v_rep_id, 'repair_num', v_rep_num);
end $$;
revoke all on function public.site_inquiry_to_repair(uuid, uuid, text, numeric) from public, anon, authenticated, service_role;
grant execute on function public.site_inquiry_to_repair(uuid, uuid, text, numeric) to authenticated;
create or replace function public.site_inquiry_to_waitlist( p_id uuid, p_point_id uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$ declare q public.site_inquiries; v_wl uuid; v_qty int := 1; begin
if not public.has_role('owner','manager','seller','storekeeper') then raise exception 'Нет права';
end if;
select * into q from public.site_inquiries where id = p_id for update;
if q.id is null then raise exception 'Заявка не найдена'; end if;
if q.waitlist_id is not null then return q.waitlist_id; end if;
begin v_qty := greatest(1, coalesce((q.payload->>'qty')::int, 1));
exception when others then v_qty := 1;
end;
insert into public.waitlist(customer_id, product_id, request, qty, max_price, point_id, note) values ( q.customer_id, q.product_id, q.title, v_qty,
coalesce(q.final_estimate, q.estimate), coalesce(p_point_id, q.point_id, public.my_point()), concat_ws(' · ', 'Заявка ' || q.num, q.note) ) returning id into v_wl;
update public.site_inquiries set waitlist_id = v_wl, status = 'converted', updated_at = now() where id = q.id;
update public.tasks set status = 'done', done_at = now(), done_by = auth.uid() where auto_key = 'site_inq:' || q.id::text and status = 'open';
perform public.site_enqueue('inquiry_status', jsonb_build_object( 'inquiry_id', q.id, 'id', coalesce(q.ext_id, q.id::text), 'ext_id', q.ext_id, 'num', q.num,
'source', q.source, 'kind', q.kind, 'status', 'converted', 'waitlist_id', v_wl ));
return v_wl;
end $$;
revoke all on function public.site_inquiry_to_waitlist(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.site_inquiry_to_waitlist(uuid, uuid) to authenticated;
create or replace function public.site_order_upsert(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$ declare st public.settings;
o public.site_orders;
v_id uuid;
li jsonb;
items jsonb := '[]'::jsonb;
r record;
need int;
take int;
w record;
fr jsonb;
prob text;
v_phone text;
v_cust uuid;
v_wst text := p->>'status';
v_num text;
probs text[] := '{}';
u public.units;
v_source text := coalesce(nullif(btrim(p->>'source'), ''), case when (p ? '_custom_site') then 'site' else 'woocommerce' end);
v_ext_id text := nullif(btrim(coalesce(p->>'ext_id', p->>'id', p->>'number', '')), '');
v_woo_id bigint := null;
v_pid uuid;
v_uid uuid;
v_woo_prod bigint;
v_trade_in jsonb := case when jsonb_typeof(p->'trade_in') = 'object' then p->'trade_in' else null end;
v_bonus numeric(12,2) := greatest(0, coalesce(nullif(p->>'bonus_used', '')::numeric, 0));
v_promo text := nullif(btrim(coalesce(p->>'promo_code', '')), '');
v_num_base text;
begin if v_source not in ('site','woocommerce','store','cms') then v_source := 'site'; end if;
if v_source = 'woocommerce' and v_ext_id ~ '^\d+$' then v_woo_id := v_ext_id::bigint;
end if;
select * into st from public.settings where id = 1;
if v_woo_id is not null then select * into o from public.site_orders where woo_id = v_woo_id for update;
end if;
if o.id is null and v_ext_id is not null then select * into o from public.site_orders where source = v_source and ext_id = v_ext_id for update;
end if;
if o.id is not null then update public.site_orders set woo_status = coalesce(v_wst, woo_status),
paid = paid or coalesce(v_wst, '') in ('processing','completed') or coalesce((p->>'paid')::boolean, false),
payment = coalesce(nullif(p->>'payment_method_title', ''), payment), updated_at = now() where id = o.id;
if coalesce(v_wst, '') in ('cancelled','refunded','failed') and o.status in ('new','confirmed') then perform public.site_order_release(o.id, 'Отменён на сайте');
end if;
return o.id;
end if;
if coalesce(v_wst, '') in ('cancelled','refunded','failed','trash','checkout-draft') then return null;
end if;
v_num_base := coalesce(nullif(btrim(p->>'number'), ''), v_ext_id, extract(epoch from now())::bigint::text);
v_num := 'С-' || v_num_base;
if exists (select 1 from public.site_orders where num = v_num) then v_num := 'С-' || upper(left(v_source, 2)) || '-' || v_num_base;
if exists (select 1 from public.site_orders where num = v_num) then v_num := v_num || '-' || substr(md5(random()::text), 1, 4);
end if;
end if;
v_phone := right(regexp_replace(coalesce(p#>>'{billing,phone}', ''), '\D', '', 'g'), 10);
v_cust := public.site_customer_ensure( v_phone, trim(concat_ws(' ', p#>>'{billing,first_name}', p#>>'{billing,last_name}')), p#>>'{billing,email}', 'Сайт' );
for li in select * from jsonb_array_elements(coalesce(p->'line_items', '[]'::jsonb)) loop
v_pid := case when coalesce(li->>'crm_product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
then (li->>'crm_product_id')::uuid else null end;
v_uid := case when coalesce(li->>'crm_unit_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (li->>'crm_unit_id')::uuid else null end;
v_woo_prod := null;
if coalesce(li->>'variation_id', '') ~ '^\d+$' and (li->>'variation_id')::bigint > 0 then v_woo_prod := (li->>'variation_id')::bigint;
elsif coalesce(li->>'product_id', '') ~ '^\d+$' and (li->>'product_id')::bigint > 0 then v_woo_prod := (li->>'product_id')::bigint;
end if;
select * into r from public.site_resolve_item(v_woo_prod, li->>'sku', v_pid, v_uid);
prob := null;
fr := '[]'::jsonb;
need := greatest(1, coalesce((li->>'quantity')::int, 1));
if r.o_product is null then prob := 'нет в CRM';
elsif r.o_unit is not null then select * into u from public.units where id = r.o_unit for update;
if u.status = 'in_stock' and u.warehouse_id = any(st.site_warehouses) then insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values (u.product_id, u.warehouse_id, 'transfer_out', -1, v_num, 'Резерв заказа с сайта');
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values (u.product_id, st.site_reserve_wh, 'transfer_in', 1, v_num, 'Резерв заказа с сайта');
fr := jsonb_build_array(jsonb_build_object('wh', u.warehouse_id, 'qty', 1, 'unit', u.id));
update public.units set status = 'reserved', warehouse_id = st.site_reserve_wh, last_ref = v_num where id = u.id;
need := 1;
else prob := 'экземпляр уже продан или не на складе сайта';
end if;
else if (select track_serial from public.products where id = r.o_product) then for u in select * from public.units where product_id = r.o_product and status = 'in_stock'
and warehouse_id = any(st.site_warehouses) order by created_at limit need for update loop
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values (u.product_id, u.warehouse_id, 'transfer_out', -1, v_num, 'Резерв заказа с сайта');
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values (u.product_id, st.site_reserve_wh, 'transfer_in', 1, v_num, 'Резерв заказа с сайта');
update public.units set status = 'reserved', warehouse_id = st.site_reserve_wh, last_ref = v_num where id = u.id;
fr := fr || jsonb_build_object('wh', u.warehouse_id, 'qty', 1, 'unit', u.id);
end loop;
take := jsonb_array_length(fr);
if take < need then prob := 'не хватает ' || (need - take) || ' шт'; end if;
else take := need;
for w in select warehouse_id, qty from public.stock where product_id = r.o_product and warehouse_id = any(st.site_warehouses) and qty > 0 order by qty desc loop
exit when take <= 0;
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values (r.o_product, w.warehouse_id, 'transfer_out', -least(take, w.qty), v_num, 'Резерв заказа с сайта');
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values (r.o_product, st.site_reserve_wh, 'transfer_in', least(take, w.qty), v_num, 'Резерв заказа с сайта');
fr := fr || jsonb_build_object('wh', w.warehouse_id, 'qty', least(take, w.qty));
take := take - least(take, w.qty);
end loop;
if take > 0 then prob := 'не хватает ' || take || ' шт'; end if;
end if;
end if;
if prob is not null then probs := probs || (coalesce(li->>'name', '?') || ': ' || prob); end if;
items := items || jsonb_build_object( 'product_id', r.o_product, 'unit_id', r.o_unit, 'name', li->>'name', 'sku', li->>'sku', 'qty', need,
'price', round(coalesce((li->>'total')::numeric, 0) / greatest(need, 1), 2), 'woo_line', li->>'id', 'from', fr, 'problem', prob );
end loop;
insert into public.site_orders( source, ext_id, woo_id, num, woo_status, customer_id, name, phone, email, address, delivery, payment, paid, total, note, items, problems,
trade_in, bonus_used, promo_code, created_at ) values ( v_source, v_ext_id, v_woo_id, v_num, v_wst, v_cust,
nullif(trim(concat_ws(' ', p#>>'{billing,first_name}', p#>>'{billing,last_name}')), ''), nullif(v_phone, ''), nullif(p#>>'{billing,email}', ''),
nullif(trim(concat_ws(', ', nullif(p#>>'{shipping,city}', ''), nullif(p#>>'{shipping,address_1}', ''), nullif(p#>>'{shipping,address_2}', ''))), ''),
(select string_agg(x->>'method_title', ', ') from jsonb_array_elements(coalesce(p->'shipping_lines', '[]'::jsonb)) x), nullif(p->>'payment_method_title', ''),
coalesce(v_wst, '') in ('processing','completed') or coalesce((p->>'paid')::boolean, false), coalesce((p->>'total')::numeric, 0), nullif(p->>'customer_note', ''), items,
nullif(array_to_string(probs, '; '), ''), v_trade_in, v_bonus, v_promo, coalesce((p->>'date_created_gmt')::timestamptz, now()) ) returning id into v_id;
if v_trade_in is not null then perform public.site_inquiry_upsert(jsonb_build_object( 'source', v_source, 'ext_id', 'order-tradein:' || coalesce(v_ext_id, v_id::text),
'kind', 'trade_in', 'order_id', v_id, 'customer', jsonb_build_object( 'name', trim(concat_ws(' ', p#>>'{billing,first_name}', p#>>'{billing,last_name}')),
'phone', v_phone, 'email', p#>>'{billing,email}' ), 'title', coalesce(v_trade_in->>'device', v_trade_in->>'model', 'Trade-In к заказу ' || v_num),
'estimate', v_trade_in->'estimate', 'payload', v_trade_in || jsonb_build_object('order_num', v_num), 'comment', 'К заказу ' || v_num ));
end if;
insert into public.tasks(auto_key, title, note, due_date, customer_id, ref_type, ref_id) values ( 'site_ord:' || v_id::text,
'Заказ с сайта ' || v_num || ' (' || round(coalesce((p->>'total')::numeric, 0))::text || ' ₽)',
concat_ws(' · ', nullif(trim(concat_ws(' ', p#>>'{billing,first_name}', p#>>'{billing,last_name}')), ''), case when v_phone <> '' then '+7 ' || v_phone end,
case when v_trade_in is not null then 'с Trade-In' end), current_date, v_cust, 'site_order', v_id::text ) on conflict (auto_key) do nothing;
insert into public.audit_log(action, ref, details) values ('Заказ с сайта', v_num, coalesce(p->>'total', '0'));
return v_id;
end $$;
revoke all on function public.site_order_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.site_order_upsert(jsonb) to service_role;
create or replace function public.site_order_confirm(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare o public.site_orders;
begin if not public.has_role('owner','manager','seller') then raise exception 'Нет права'; end if;
update public.site_orders set status = 'confirmed', updated_at = now() where id = p_id and status = 'new' returning * into o;
if o.id is not null and (o.woo_id is not null or o.ext_id is not null) then perform public.site_enqueue('order_status', jsonb_build_object(
'id', coalesce(o.ext_id, o.woo_id::text), 'ext_id', o.ext_id, 'woo_id', o.woo_id, 'num', o.num, 'source', o.source, 'status', 'processing', 'crm_status', 'confirmed',
'paid', o.paid ));
end if;
end $$;
revoke all on function public.site_order_confirm(uuid) from public, anon, authenticated, service_role;
grant execute on function public.site_order_confirm(uuid) to authenticated;
create or replace function public.site_order_release(p_id uuid, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare o public.site_orders;
st public.settings;
it jsonb;
f jsonb;
begin select * into st from public.settings where id = 1;
select * into o from public.site_orders where id = p_id for update;
if o.id is null then raise exception 'Заказ не найден'; end if;
if o.status not in ('new','confirmed') then raise exception 'Заказ уже %', case o.status when 'done' then 'проведён' else 'отменён' end;
end if;
for it in select * from jsonb_array_elements(o.items) loop for f in select * from jsonb_array_elements(coalesce(it->'from', '[]'::jsonb)) loop
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values ((it->>'product_id')::uuid, st.site_reserve_wh, 'transfer_out', -(f->>'qty')::int, o.num, 'Снятие резерва');
insert into public.stock_movements(product_id, warehouse_id, type, qty, ref, note)
values ((it->>'product_id')::uuid, (f->>'wh')::uuid, 'transfer_in', (f->>'qty')::int, o.num, 'Снятие резерва');
if coalesce(f->>'unit', it->>'unit_id') is not null then update public.units set status = 'in_stock', warehouse_id = (f->>'wh')::uuid, last_ref = o.num
where id = coalesce(f->>'unit', it->>'unit_id')::uuid and status = 'reserved';
end if;
end loop;
end loop;
update public.site_orders set status = 'cancelled', note = concat_ws(' · ', note, p_reason), updated_at = now() where id = p_id returning * into o;
update public.tasks set status = 'cancelled', done_at = now(), done_by = auth.uid() where auto_key = 'site_ord:' || p_id::text and status = 'open';
if o.woo_id is not null or o.ext_id is not null then perform public.site_enqueue('order_status', jsonb_build_object( 'id', coalesce(o.ext_id, o.woo_id::text),
'ext_id', o.ext_id, 'woo_id', o.woo_id, 'num', o.num, 'source', o.source, 'status', 'cancelled', 'crm_status', 'cancelled', 'paid', o.paid ));
end if;
end $$;
revoke all on function public.site_order_release(uuid, text) from public, anon, authenticated;
grant execute on function public.site_order_release(uuid, text) to service_role;
create or replace function public.site_order_complete(p_id uuid, p_payments jsonb) returns uuid language plpgsql security definer set search_path = public as $$ declare
o public.site_orders;
st public.settings;
it jsonb;
f jsonb;
items jsonb := '[]'::jsonb;
v_sale uuid;
begin if not public.has_role('owner','manager','seller') then raise exception 'Нет права'; end if;
select * into st from public.settings where id = 1;
select * into o from public.site_orders where id = p_id for update;
if o.id is null then raise exception 'Заказ не найден'; end if;
if o.status not in ('new','confirmed') then raise exception 'Заказ уже %', case o.status when 'done' then 'проведён' else 'отменён' end;
end if;
for it in select * from jsonb_array_elements(o.items) loop if it->>'product_id' is null then
items := items || jsonb_build_object('product_id', null, 'name', it->>'name', 'kind', 'goods', 'qty', (it->>'qty')::int, 'price', (it->>'price')::numeric, 'discount', 0);
continue;
end if;
if coalesce((select sum((x->>'qty')::int) from jsonb_array_elements(coalesce(it->'from', '[]'::jsonb)) x), 0) < (it->>'qty')::int then
raise exception 'Не весь товар зарезервирован: %', it->>'name';
end if;
if jsonb_array_length(coalesce(it->'from', '[]'::jsonb)) > 0 and (it->'from'->0->>'unit' is not null or it->>'unit_id' is not null) then
for f in select * from jsonb_array_elements(it->'from') loop
update public.units set status = 'in_stock' where id = coalesce(f->>'unit', it->>'unit_id')::uuid and status = 'reserved';
items := items || jsonb_build_object('product_id', it->>'product_id', 'unit_id', coalesce(f->>'unit', it->>'unit_id'), 'qty', 1, 'price', (it->>'price')::numeric, 'discount', 0);
end loop;
else items := items || jsonb_build_object('product_id', it->>'product_id', 'qty', (it->>'qty')::int, 'price', (it->>'price')::numeric, 'discount', 0);
end if;
end loop;
v_sale := public.create_sale(st.site_reserve_wh, o.customer_id, items, p_payments, 0, null, 0, null, 'site');
update public.site_orders set status = 'done', sale_id = v_sale, paid = true, updated_at = now() where id = p_id returning * into o;
update public.tasks set status = 'done', done_at = now(), done_by = auth.uid() where auto_key = 'site_ord:' || p_id::text and status = 'open';
if o.woo_id is not null or o.ext_id is not null then perform public.site_enqueue('order_status', jsonb_build_object( 'id', coalesce(o.ext_id, o.woo_id::text),
'ext_id', o.ext_id, 'woo_id', o.woo_id, 'num', o.num, 'source', o.source, 'status', 'completed', 'crm_status', 'done', 'paid', true ));
end if;
return v_sale;
end $$;
revoke all on function public.site_order_complete(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.site_order_complete(uuid, jsonb) to authenticated;
create or replace function public.site_order_cancel_ext( p_source text, p_ext_id text, p_reason text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ declare o public.site_orders;
v_src text := coalesce(nullif(btrim(p_source), ''), 'site');
v_ext text := btrim(coalesce(p_ext_id, ''));
begin if v_ext = '' then raise exception 'Не указан идентификатор заказа'; end if;
select * into o from public.site_orders where (source = v_src and ext_id = v_ext) or (upper(num) = translate(upper(v_ext), 'C', 'С'))
order by created_at desc limit 1 for update;
if o.id is null then return null; end if;
if o.status in ('new','confirmed') then perform public.site_order_release(o.id, coalesce(nullif(btrim(p_reason), ''), 'Отменён покупателем на сайте'));
select * into o from public.site_orders where id = o.id;
end if;
return jsonb_build_object('id', o.id, 'num', o.num, 'status', o.status);
end $$;
revoke all on function public.site_order_cancel_ext(text, text, text) from public, anon, authenticated;
grant execute on function public.site_order_cancel_ext(text, text, text) to service_role;
create or replace function public.site_order_set_paid( p_source text, p_ext_id text, p_paid boolean default true, p_payment text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ declare o public.site_orders;
v_src text := coalesce(nullif(btrim(p_source), ''), 'site');
v_ext text := btrim(coalesce(p_ext_id, ''));
begin if v_ext = '' then raise exception 'Не указан идентификатор заказа'; end if;
update public.site_orders set paid = coalesce(p_paid, true), payment = coalesce(nullif(btrim(p_payment), ''), payment), updated_at = now()
where (source = v_src and ext_id = v_ext) or (upper(num) = translate(upper(v_ext), 'C', 'С')) returning * into o;
if o.id is null then return null; end if;
return jsonb_build_object('id', o.id, 'num', o.num, 'status', o.status, 'paid', o.paid);
end $$;
revoke all on function public.site_order_set_paid(text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.site_order_set_paid(text, text, boolean, text) to service_role;
create or replace function public.site_order_public(p_num text, p_phone4 text) returns jsonb language sql stable security definer set search_path = public as $$
select jsonb_build_object( 'id', o.id, 'ext_id', o.ext_id, 'source', o.source, 'num', o.num, 'status', o.status, 'paid', o.paid, 'total', o.total, 'delivery', o.delivery,
'payment', o.payment, 'trade_in', o.trade_in, 'created_at', o.created_at, 'items', (
select coalesce(jsonb_agg(jsonb_build_object('name', i->>'name', 'sku', i->>'sku', 'qty', (i->>'qty')::int, 'price', (i->>'price')::numeric)), '[]'::jsonb)
from jsonb_array_elements(o.items) i ) ) from public.site_orders o where translate(upper(btrim(o.num)), 'C', 'С') = translate(upper(btrim(coalesce(p_num, ''))), 'C', 'С')
and right(coalesce(o.phone, ''), 4) = right(regexp_replace(coalesce(p_phone4, ''), '\D', '', 'g'), 4)
and length(regexp_replace(coalesce(p_phone4, ''), '\D', '', 'g')) >= 4 limit 1;
$$;
revoke all on function public.site_order_public(text, text) from public, anon, authenticated;
grant execute on function public.site_order_public(text, text) to service_role;
create or replace function public.site_tradein_catalog() returns jsonb language sql stable security definer set search_path = public as $$ select jsonb_build_object(
'models', ( select coalesce(jsonb_agg(jsonb_build_object( 'id', m.id, 'family', m.family, 'name', m.name, 'year', m.year, 'memories', m.memories, 'colors', m.colors,
'options', m.options, 'retail_min_price', ( select min(p.price) from public.products p where p.catalog_id = m.id and not p.is_archived and p.price > 0 )
) order by m.sort, m.name), '[]'::jsonb) from public.apple_models m where m.is_active ) );
$$;
revoke all on function public.site_tradein_catalog() from public, anon, authenticated;
grant execute on function public.site_tradein_catalog() to service_role;
create or replace function public.site_customer_lookup(p_phone text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
c public.customers;
begin if length(v_phone) <> 10 then return jsonb_build_object('found', false);
end if;
select * into c from public.customers where phone = v_phone and merged_into is null limit 1;
if c.id is null then return jsonb_build_object('found', false, 'loyalty', public.loyalty_cfg());
end if;
return jsonb_build_object( 'found', true, 'customer', jsonb_build_object( 'id', c.id, 'name', c.name, 'phone', c.phone, 'email', c.email, 'discount', c.discount,
'bonus_balance', public.bonus_balance(c.id) ), 'loyalty', public.loyalty_cfg(), 'orders', (
select coalesce(jsonb_agg(jsonb_build_object('num', o.num, 'status', o.status, 'paid', o.paid, 'total', o.total, 'created_at', o.created_at) order by o.created_at desc), '[]'::jsonb)
from (select * from public.site_orders where customer_id = c.id order by created_at desc limit 20) o ), 'repairs', (
select coalesce(jsonb_agg(jsonb_build_object('num', r.num, 'device', r.device, 'status', r.status, 'estimate', r.estimate, 'final_price', r.final_price, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb)
from (select * from public.repairs where customer_id = c.id order by created_at desc limit 20) r ), 'inquiries', (
select coalesce(jsonb_agg(jsonb_build_object('num', q.num, 'kind', q.kind, 'status', q.status, 'title', q.title, 'estimate', q.estimate, 'final_estimate', q.final_estimate, 'created_at', q.created_at) order by q.created_at desc), '[]'::jsonb)
from (select * from public.site_inquiries where customer_id = c.id order by created_at desc limit 20) q ) );
end $$;
revoke all on function public.site_customer_lookup(text) from public, anon, authenticated;
grant execute on function public.site_customer_lookup(text) to service_role;
create or replace function public.site_provider_stock(p_ids uuid[]) returns jsonb language sql stable security definer set search_path = public as $$ with reserved as (
select (it->>'product_id')::uuid as product_id, (f->>'wh')::uuid as warehouse_id, sum(coalesce((f->>'qty')::int, 0))::int as reserve_qty from public.site_orders o
cross join lateral jsonb_array_elements(o.items) it cross join lateral jsonb_array_elements(coalesce(it->'from', '[]'::jsonb)) f where o.status in ('new','confirmed')
and coalesce(it->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
and coalesce(f->>'wh', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' group by 1, 2 ) select coalesce(jsonb_agg(jsonb_build_object(
'assortmentId', p.id, 'storeId', w.id, 'stock', coalesce(st.qty, 0) + coalesce(rv.reserve_qty, 0), 'reserve', coalesce(rv.reserve_qty, 0), 'inTransit', 0 )), '[]'::jsonb)
from public.products p cross join public.warehouses w left join public.stock st on st.product_id = p.id and st.warehouse_id = w.id
left join reserved rv on rv.product_id = p.id and rv.warehouse_id = w.id where p.id = any(p_ids) and w.is_active and coalesce(w.kind, '') <> 'Резерв';
$$;
revoke execute on function public.site_provider_stock(uuid[]) from public, anon, authenticated;
grant execute on function public.site_provider_stock(uuid[]) to service_role;
create or replace function public.site_status() returns jsonb language plpgsql stable security definer set search_path = public, vault as $$ begin
if not public.has_role('owner','manager') then raise exception 'Нет права'; end if;
return jsonb_build_object(
'has_keys', exists(select 1 from vault.secrets where name = 'icase_woo_key') and exists(select 1 from vault.secrets where name = 'icase_woo_secret'),
'pending', (select count(*) from public.integration_jobs where target = 'woocommerce' and status = 'pending'),
'errors', (select count(*) from public.integration_jobs where target = 'woocommerce' and status = 'error'), 'last_errors', ( select coalesce(jsonb_agg(x), '[]'::jsonb)
from ( select action, payload, last_error, created_at from public.integration_jobs where target = 'woocommerce' and last_error is not null order by id desc limit 5 ) x ),
'on_site', (select count(*) from public.products where on_site and not is_archived),
'linked', (select count(*) from public.products where woo_id is not null) + (select count(*) from public.units where woo_id is not null),
'orders_new', (select count(*) from public.site_orders where status = 'new'), 'inquiries_new', (select count(*) from public.site_inquiries where status = 'new'),
'inquiries_open', (select count(*) from public.site_inquiries where status in ('new','in_progress')) );
end $$;
revoke all on function public.site_status() from public, anon, authenticated, service_role;
grant execute on function public.site_status() to authenticated;
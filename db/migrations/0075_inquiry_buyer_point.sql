-- A service-role web import has no my_point(). Set the inquiry point only on
-- a newly inserted buyer. Never move existing customers between stores.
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
if v_ext_id is not null then select * into v_row from public.site_inquiries where source = v_source and ext_id = v_ext_id for update;
end if;
if v_kind in ('preorder','waitlist','callback') and v_point is not null
   and v_row.id is null and length(v_phone)=10 then
  -- Serialize concurrent new inquiries for this phone, including different external IDs.
  perform pg_advisory_xact_lock(hashtextextended('site-inquiry:'||v_phone,0));
  if not exists(select from public.customers where phone=v_phone and merged_into is null) then
    insert into public.customers(name,phone,email,source,point_id)
    values(coalesce(v_name,'Без имени'),v_phone,v_email,'Сайт',v_point)
    returning id into v_cust;
  end if;
end if;
if v_cust is null then
  v_cust := public.site_customer_ensure(v_phone, v_name, v_email, 'Сайт');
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

-- One namespace for the three labels. Index even legacy conflicts without
-- rewriting passports or deciding which of two old devices owns a label.
create function public.unit_labels(text,text,text) returns text[]
language sql immutable parallel safe set search_path = public, pg_temp as $$
  select array_remove(array[nullif(upper(trim($1)),''),nullif(upper(trim($2)),''),nullif(upper(trim($3)),'')],null)
$$;
revoke all on function public.unit_labels(text,text,text) from public,anon,authenticated,service_role;
-- Expression indexes run as the writer, including direct passport edits.
grant execute on function public.unit_labels(text,text,text) to authenticated,service_role;
create index units_labels_idx on public.units using gin (public.unit_labels(imei,imei2,serial_no));

-- Includes direct passport edits. Under READ COMMITTED the separate lookup
-- after waiting sees the winning transaction, even for a different product.
create function public.guard_unit_labels() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare labels text[]; k integer;
begin
  if tg_op='UPDATE' and (new.imei,new.imei2,new.serial_no) is not distinct from (old.imei,old.imei2,old.serial_no) then return new; end if;
  new.imei:=nullif(trim(new.imei),''); new.imei2:=nullif(trim(new.imei2),''); new.serial_no:=nullif(trim(new.serial_no),'');
  if (new.imei is not null and not imei_luhn_ok(new.imei)) or (new.imei2 is not null and not imei_luhn_ok(new.imei2)) then
    raise exception 'Проверьте IMEI и IMEI 2' using errcode='23514';
  end if;
  if new.serial_no is not null and upper(new.serial_no) !~ '^[A-Z0-9][A-Z0-9._/-]*$' then
    raise exception 'Проверьте серийный номер' using errcode='23514';
  end if;
  labels:=unit_labels(new.imei,new.imei2,new.serial_no);
  if cardinality(labels)<>(select count(distinct c) from unnest(labels) c) then
    raise exception 'Повтор кода в паспорте. IMEI, IMEI 2 и S/N должны различаться' using errcode='23514';
  end if;
  if current_setting('transaction_isolation') not in ('read committed','read uncommitted') then
    raise exception 'Для записи номеров нужен режим READ COMMITTED' using errcode='25000';
  end if;
  for k in select distinct hashtext(c) from unnest(labels) c order by 1 loop
    perform pg_advisory_xact_lock(65001,k);
  end loop;
  if exists(select from units d where unit_labels(d.imei,d.imei2,d.serial_no) && labels and d.id<>new.id) then
    raise exception 'Повтор IMEI / S/N. Код уже указан у другого экземпляра' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_unit_labels() from public,anon,authenticated,service_role;
create trigger guard_unit_labels before insert or update of imei,imei2,serial_no on public.units
  for each row execute function public.guard_unit_labels();

create or replace function public.unit_receive(p_product uuid, p_wh uuid, p jsonb, p_cost numeric, p_ref text, out o_id uuid, out o_created boolean, out o_before jsonb)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_imei text := nullif(trim(p->>'imei'),''); v_sn text := nullif(trim(p->>'serial_no'),''); v_imei2 text := nullif(trim(p->>'imei2'),'');
        u units; pr products; v_attrs jsonb := coalesce(p->'attrs','{}'::jsonb);
        labels text[]:=unit_labels(v_imei,v_imei2,v_sn);
begin
  if v_imei is null and v_sn is null then raise exception 'Укажите IMEI или серийный номер' using errcode='23514'; end if;
  select * into pr from products where id = p_product;
  begin
    select * into strict u from units where unit_labels(imei,imei2,serial_no) && labels order by id for update;
  exception when no_data_found then null;
    when too_many_rows then raise exception 'Коды относятся к разным устройствам. Сверьте IMEI и S/N' using errcode='23514';
  end;
  if u.status='in_transit' then
    raise exception 'Устройство в пути. Примите его через «Между магазинами»' using errcode='23514';
  end if;
  if u.status in ('in_stock','reserved','in_repair') then
    raise exception 'Повтор IMEI / S/N: % уже на складе, в резерве или в ремонте',coalesce(v_imei,v_sn) using errcode='23514';
  end if;
  -- A document must confirm the specific sale. Trade-ins and buybacks use
  -- unit_receive directly and have their own explicit purchase flow.
  if u.status='sold' and p->>'receipt_context'='document' and not (p ?& array['expected_unit','expected_status','expected_sale']) then
    raise exception 'Устройство продано. Откройте приёмку и отсканируйте заново для подтверждения' using errcode='23514';
  end if;
  -- Explicit null means a previously unseen code.
  if (p ? 'expected_unit' and p->>'expected_unit' is distinct from u.id::text) or
     (p ? 'expected_status' and p->>'expected_status' is distinct from u.status::text) or
     (p ? 'expected_sale' and p->>'expected_sale' is distinct from u.sale_item_id::text) then
    raise exception 'Данные устройства изменились. Удалите экземпляр и отсканируйте заново' using errcode='23514';
  end if;
  if u.id is not null then
    -- A single scan may be IMEI 2 or a numeric S/N (including trade-in).
    -- Never reassign or extend existing labels from a receipt.
    if cardinality(labels)>1 and ((v_imei is not null and v_imei is distinct from u.imei) or
        (v_imei2 is not null and v_imei2 is distinct from u.imei2) or
        (v_sn is not null and upper(v_sn) is distinct from upper(u.serial_no))) then
      raise exception 'Номера отличаются от паспорта. Сверьте IMEI и S/N' using errcode='23514';
    end if;
    o_before := jsonb_build_object('product_id',u.product_id,'wh',u.warehouse_id,'status',u.status,'cost',u.cost,'price',u.price,'condition',u.condition,'battery_health',u.battery_health,'sale_item_id',u.sale_item_id);
    update units set product_id = p_product, warehouse_id = p_wh, status = 'in_stock', sale_item_id = null, last_ref = p_ref,
      cost = coalesce(nullif(p->>'cost','')::numeric, p_cost, 0), price = nullif(p->>'price','')::numeric,
      condition = coalesce(nullif(p->>'condition',''), pr.condition), battery_health = nullif(p->>'battery_health','')::int,
      kit = coalesce(nullif(p->>'kit',''), pr.kit), diagnostics = nullif(p->>'diagnostics',''), attrs = v_attrs,
      part_no = coalesce(nullif(regexp_replace(upper(trim(p->>'part_no')),'^1P',''),''), part_no)
    where id = u.id;
    o_id := u.id; o_created := false;
  else
    insert into units(product_id, imei, imei2, serial_no, warehouse_id, status, condition, battery_health, kit, diagnostics, cost, price, last_ref, attrs, part_no)
    values (p_product, v_imei, v_imei2, v_sn, p_wh, 'in_stock', coalesce(nullif(p->>'condition',''), pr.condition), nullif(p->>'battery_health','')::int,
      coalesce(nullif(p->>'kit',''), pr.kit), nullif(p->>'diagnostics',''), coalesce(nullif(p->>'cost','')::numeric, p_cost, 0), nullif(p->>'price','')::numeric, p_ref, v_attrs, nullif(regexp_replace(upper(trim(p->>'part_no')),'^1P',''),''))
    returning id into o_id;
    o_created := true; o_before := null;
  end if;
end $$;

create or replace function public.unit_receive_all(p_product uuid, p_wh uuid, p_units jsonb, p_cost numeric, p_ref text)
returns table(o_id uuid, o_created boolean, o_before jsonb) language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb;
begin
  for x in select * from jsonb_array_elements(p_units) loop
    return query select * from unit_receive(p_product,p_wh,x||'{"receipt_context":"document"}'::jsonb,p_cost,p_ref);
  end loop;
end $$;

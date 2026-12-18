-- One warehouse ledger, multiple physical counting areas. unit_ids freezes the
-- expected serial set; found_codes contains only devices actually seen.
alter table public.stock_docs add column if not exists count_revision integer not null default 0;
alter table public.stock_docs add column if not exists count_zones text[];
alter table public.stock_docs add column if not exists count_size integer;
alter table public.stock_doc_lines add column if not exists count_parts jsonb;
grant select(count_parts) on public.stock_doc_lines to authenticated;

create or replace function public.apply_inventory_count(p_doc uuid) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare d stock_docs; l stock_doc_lines; p products; u units; cur integer; seen uuid[]; actual uuid[];
  code text; lg jsonb; matches uuid[]; part jsonb; total bigint; codes text[];
begin
  select * into strict d from stock_docs where id=p_doc and type='inventory' and status='draft' for update;
  perform 1 from warehouses where id=d.wh_to and is_active and coalesce(kind,'')<>'Резерв'
    and not exists(select from settings where site_reserve_wh=d.wh_to) for share;
  if not found then raise exception 'Выберите действующий склад вне резерва' using errcode='23514'; end if;
  perform 1 from stock_doc_lines where doc_id=p_doc order by id for update;
  get diagnostics total = row_count;
  if total=0 or total<>d.count_size or exists(select from stock_doc_lines where doc_id=p_doc group by product_id having count(*)>1) then
    raise exception 'Проверьте список товаров: пустой документ или повтор позиции' using errcode='23514';
  end if;
  -- Wait for concurrent sales/receipts before taking a fresh balance snapshot.
  perform 1 from products where id in (select product_id from stock_doc_lines where doc_id=p_doc) order by id for no key update;
  for l in select * from stock_doc_lines where doc_id=p_doc order by product_id loop
    select * into strict p from products where id=l.product_id;
    select qty into cur from stock where product_id=p.id and warehouse_id=d.wh_to for update;
    cur:=coalesce(cur,0);
    if cur is distinct from l.expected then
      raise exception 'Остаток «%» изменился: сейчас %. Обновите данные и пересчитайте товар',p.name,cur using errcode='23514';
    end if;
    if l.counted is null or l.counted<0 then raise exception 'Не пересчитан товар «%»',p.name using errcode='23514'; end if;
    if l.counted<>cur and not has_role('owner','manager') then
      raise exception 'Расхождения подтверждает управляющий или владелец' using errcode='42501';
    end if;
    if d.count_zones is not null then
      if l.counted<>cur and p.cost<>l.cost then
        raise exception 'Себестоимость «%» изменилась. Обновите данные и проверьте сумму',p.name using errcode='23514';
      end if;
      if jsonb_typeof(l.count_parts) is distinct from 'array' or jsonb_array_length(l.count_parts)<>cardinality(d.count_zones) then
        raise exception 'Проверьте витрины «%»',p.name using errcode='23514';
      end if;
      codes:='{}'; total:=0;
      for part in select value from jsonb_array_elements(l.count_parts) loop
        if p.track_serial then
          if jsonb_typeof(part) is distinct from 'array' then raise exception 'Проверьте список IMEI/SN'; end if;
          codes:=codes||array(select jsonb_array_elements_text(part));
          total:=total+jsonb_array_length(part);
        elsif part<>'null'::jsonb then
          if (part#>>'{}') !~ '^[0-9]+$' then raise exception 'Проверьте количество на витрине'; end if;
          total:=total+(part#>>'{}')::integer;
        end if;
      end loop;
      if total<>l.counted or codes is distinct from l.found_codes then
        raise exception 'Факт по витринам не совпадает с итогом «%»',p.name using errcode='23514';
      end if;
    end if;
    lg:='[]';
    if p.track_serial then
      actual:='{}'; seen:='{}';
      for u in select * from units where product_id=p.id and warehouse_id=d.wh_to and status in ('in_stock','reserved') order by id for update loop
        actual:=array_append(actual,u.id);
      end loop;
      if cardinality(actual)<>cur or actual is distinct from array(select id from unnest(l.unit_ids) id order by id) then
        raise exception 'Состав IMEI/SN «%» изменился. Пересчитайте товар',p.name using errcode='23514';
      end if;
      foreach code in array l.found_codes loop
        select array_agg(id) into matches from units where imei=trim(code) or imei2=trim(code) or upper(serial_no)=upper(trim(code));
        if cardinality(matches) is distinct from 1 or not (matches[1]=any(actual)) or matches[1]=any(seen) then
          raise exception 'IMEI/SN % повторяется или не числится на этом складе',code using errcode='23514';
        end if;
        seen:=array_append(seen,matches[1]);
      end loop;
      if cardinality(seen)<>l.counted then raise exception 'Проверьте количество IMEI/SN' using errcode='23514'; end if;
      for u in select * from units where id=any(actual) and not(id=any(seen)) loop
        if u.status='reserved' then raise exception 'IMEI/SN % в резерве. Сначала проверьте предзаказ',coalesce(u.imei,u.serial_no) using errcode='23514'; end if;
        lg:=lg||jsonb_build_object('id',u.id,'created',false,'before',jsonb_build_object('wh',d.wh_to,'status',u.status),
          'after',jsonb_build_object('wh',null,'status','written_off'),'code',coalesce(u.imei,u.serial_no));
        update units set status='written_off',warehouse_id=null,last_ref=d.num where id=u.id;
      end loop;
    elsif cardinality(l.unit_ids)+cardinality(l.found_codes)>0 then
      raise exception 'Изменён тип учёта «%». Пересчитайте товар',p.name using errcode='23514';
    end if;
    if l.counted<>cur then
      insert into stock_movements(product_id,warehouse_id,type,qty,ref) values(p.id,d.wh_to,'inventory',l.counted-cur,d.num);
    end if;
    update stock_doc_lines set cost=p.cost,unit_log=lg where id=l.id;
  end loop;
end $$;
revoke all on function public.apply_inventory_count(uuid) from public,anon,authenticated,service_role;

-- Keep the shared posting checks, status transition, audit and receipt logic of
-- 0051. Replace only the stock mutation loop for an inventory document.
do $$
declare src text; first_pos integer; last_pos integer;
begin
  src:=pg_get_functiondef('public.post_doc(uuid)'::regprocedure);
  if position('apply_inventory_count' in src)=0 then
    first_pos:=strpos(src,'  for l in select * from stock_doc_lines where doc_id = p_doc order by id loop');
    last_pos:=strpos(src,'  if d.type=''in'' then'||chr(10)||'    update service_receipt_costs');
    if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected post_doc definition'; end if;
    src:=left(src,first_pos-1)||'  if d.type=''inventory'' then perform public.apply_inventory_count(p_doc); else '||
      substr(src,first_pos,last_pos-first_pos)||' end if; '||substr(src,last_pos);
    execute src;
  end if;
  src:=pg_get_functiondef('public.save_stock_document(uuid,jsonb,jsonb,boolean)'::regprocedure);
  if position('count_revision' in src)=0 then
    src:=replace(src,'    update stock_docs set wh_from=h.wh_from,', $revision$
    if h.type='inventory' and d.count_revision<>coalesce(h.count_revision,0) then
      raise exception 'Черновик изменён другим сотрудником. Откройте его заново' using errcode='23514';
    end if;
    update stock_docs set wh_from=h.wh_from,$revision$);
    src:=replace(src,'  insert into stock_doc_lines(doc_id,product_id,qty,expected,counted,cost,sale_price,new_units,unit_ids,found_codes)', $zones$
  if h.type='inventory' then
    if h.count_zones is not null and (cardinality(h.count_zones) not between 1 and 50 or
        exists(select from unnest(h.count_zones) z where z is null or length(trim(z)) not between 1 and 60)) then
      raise exception 'Проверьте названия витрин' using errcode='23514';
    end if;
    update stock_docs set count_zones=h.count_zones,count_size=jsonb_array_length(p_lines),count_revision=count_revision+1 where id=d.id;
    if not p_post then insert into audit_log(action,ref) values('Сохранён пересчёт',d.num); end if;
  end if;
  insert into stock_doc_lines(doc_id,product_id,qty,expected,counted,cost,sale_price,new_units,unit_ids,found_codes,count_parts)$zones$);
    src:=replace(src,'coalesce(l.found_codes,''{}'')','coalesce(l.found_codes,''{}''),l.count_parts');
    src:=replace(src,'unit_ids uuid[],found_codes text[])','unit_ids uuid[],found_codes text[],count_parts jsonb)');
    if strpos(src,'d.count_revision<>')=0 or strpos(src,'l.count_parts')=0 or strpos(src,'count_parts jsonb')=0 or strpos(src,'count_revision+1')=0 then
      raise exception 'Unexpected save_stock_document definition';
    end if;
    execute src;
  end if;
end $$;

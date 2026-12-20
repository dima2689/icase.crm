-- Preserve existing point and reserve checks. Inspect paid under the same row
-- lock as checkout, including calls from older clients and stale forms.
do $$
declare
  body text;
  anchor text;
begin
  body:=pg_get_functiondef('public.site_order_complete(uuid,jsonb)'::regprocedure);
  anchor:='select coalesce(bool_or((x->>''method'')';
  if position('Не принимайте оплату повторно' in body)=0 then
    if position(anchor in body)=0 or position('where id = p_id for update;' in body)=0 then
      raise exception 'Unexpected site_order_complete definition';
    end if;
    execute replace(body,anchor,$guard$if o.source <> 'store' and o.paid then
    raise exception 'Сайт отметил заказ оплаченным. Не принимайте оплату повторно. Нужна сверка аванса.' using errcode='23514';
  end if;

  $guard$||anchor);
  end if;

  body:=pg_get_functiondef('public.crm_order_save(jsonb)'::regprocedure);
  anchor:='v_num := o.num;';
  if position('снять отметку об оплате' in body)=0 then
    if position(anchor in body)=0 or position('where id = v_id for update;' in body)=0 then
      raise exception 'Unexpected crm_order_save definition';
    end if;
    execute replace(body,anchor,$guard$if o.source <> 'store' and o.paid and not v_paid then
      raise exception 'Нельзя снять отметку об оплате сайта в редакторе заказа. Обновите заказ.' using errcode='23514';
    end if;
    $guard$||anchor);
  end if;
end $$;

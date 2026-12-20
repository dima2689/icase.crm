-- Fulfillment and payment are independent. Preserve earlier signals on retries.
alter table public.site_orders add column if not exists payment_review boolean not null default false;

do $$
declare
  body text;
  legacy text := $old$coalesce(v_wst, '') in ('processing','completed') or coalesce((p->>'paid')::boolean, false)$old$;
begin
  body := pg_get_functiondef('public.site_order_upsert(jsonb)'::regprocedure);
  if position('v_mark boolean' in body)=0 then
    if array_length(string_to_array(body,legacy),1)<>3 then
      raise exception 'Unexpected site_order_upsert payment rules';
    end if;
    body := replace(body,legacy,'v_mark');
    body := replace(body,$old$v_wst text := p->>'status';$old$,$new$v_wst text := p->>'status';
v_mark boolean := coalesce(p->'paid' = 'true'::jsonb,false);
v_review boolean := (v_mark and coalesce(btrim(p->>'source'),'') = 'store') or (not v_mark and (
  (p ? 'paid' and jsonb_typeof(p->'paid') <> 'boolean')
  or (not (p ? 'paid') and coalesce(v_wst,'') in ('processing','completed'))
  or coalesce(p->'payment_hint' = 'true'::jsonb,false)
  or nullif(btrim(p->>'transaction_id'),'') is not null
  or nullif(btrim(p->>'date_paid_gmt'),'') is not null
  or nullif(btrim(p->>'date_paid'),'') is not null
));$new$);
    body := replace(body,'paid = paid or v_mark,','paid = paid or v_mark, payment_review = payment_review or v_review,');
    body := replace(body,$old$payment = coalesce(nullif(p->>'payment_method_title', ''), payment)$old$,
      $new$payment = case when paid and not v_mark then payment else coalesce(nullif(p->>'payment_method_title', ''), payment) end$new$);
    body := replace(body,'delivery, payment, paid, total','delivery, payment, paid, payment_review, total');
    body := replace(body,$old$v_mark, coalesce((p->>'total')$old$,$new$v_mark, v_review, coalesce((p->>'total')$new$);
    if position('v_review boolean' in body)=0 or position('payment_review or v_review' in body)=0
       or position('paid, payment_review, total' in body)=0 or position('v_mark, v_review,' in body)=0
       or position('when paid and not v_mark' in body)=0 then
      raise exception 'Unexpected site_order_upsert definition';
    end if;
    execute body;
  end if;

  body := pg_get_functiondef('public.site_order_complete(uuid,jsonb)'::regprocedure);
  if position('o.payment_review' in body)=0 then
    if position($old$if o.source <> 'store' and o.paid then$old$ in body)=0 then
      raise exception 'Apply 0078 before 0079';
    end if;
    body := replace(body,$old$if o.source <> 'store' and o.paid then$old$,
      $new$if (o.source <> 'store' and o.paid) or o.payment_review then$new$);
    execute replace(body,'Сайт отметил заказ оплаченным.','Сведения об оплате требуют сверки.');
  end if;
end $$;

create or replace function public.site_order_set_paid(p_source text, p_ext_id text, p_paid boolean default null, p_payment text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.site_orders;
  v_src text := coalesce(nullif(btrim(p_source), ''), 'site');
  v_ext text := btrim(coalesce(p_ext_id, ''));
begin
  if v_ext = '' then raise exception 'Не указан идентификатор заказа'; end if;
  if p_paid is null then raise exception 'Укажите признак оплаты'; end if;
  update public.site_orders set paid = paid or p_paid,
    payment_review = payment_review or (source = 'store' and p_paid),
    payment = case when paid and not p_paid then payment else coalesce(nullif(btrim(p_payment), ''), payment) end,
    updated_at = now()
  where source = v_src and (ext_id = v_ext or upper(num) = translate(upper(v_ext), 'C', 'С')) returning * into o;
  if o.id is null then return null; end if;
  return jsonb_build_object('id', o.id, 'num', o.num, 'status', o.status, 'paid', o.paid);
end $$;

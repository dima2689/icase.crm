-- Restore the historical sale cost before adding non-serialized stock.
-- Preserve the existing refund, role, trade-in and shift checks.
do $migration$
declare
  src text:=pg_get_functiondef('public.create_return(uuid,jsonb,numeric,public.pay_method,text,uuid,boolean,text)'::regprocedure);
  anchor text:='    if si.product_id is not null then';
begin
  if strpos(src,'weighted_return_qty')>0 then return; end if;
  if array_length(string_to_array(src,anchor),1)<>2 or
     strpos(src,anchor||E'\n    insert into stock_movements')=0 then
    raise exception 'Unexpected create_return body';
  end if;
  execute replace(src,anchor,anchor||$body$
      if not p_defect and si.unit_id is null and si.cost is not null then
        declare weighted_return_qty numeric; incoming numeric := (it->>'qty')::int;
        begin
          perform 1 from products where id=si.product_id for update;
          select coalesce(sum(qty),0) into weighted_return_qty from stock where product_id=si.product_id;
          update products set cost=case when weighted_return_qty>0 then
            round((weighted_return_qty*cost+incoming*si.cost)/(weighted_return_qty+incoming),2)
            else si.cost end
          where id=si.product_id and not track_serial and cost is distinct from si.cost;
        end;
      end if;
$body$);
end $migration$;

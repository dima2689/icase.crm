begin isolation level repeatable read read only;
set local statement_timeout='30s';
with
ri as (select r.id rid,r.sale_id sid,r.num,r.warehouse_id wh,r.is_defect defect,i.sale_item_id line,i.qty,
 s.sale_id original,s.product_id pid,s.cost from returns r join return_items i on i.return_id=r.id join sale_items s on s.id=i.sale_item_id),
lines as (select i.*,coalesce(x.n,0) back from sale_items i left join
 (select line,sum(qty) n from ri group by line) x on x.line=i.id),
checks as (select s.*,x.gross,x.n,x.back,x.basis,x.recovered,
 coalesce((select sum(amount) from sale_payments where sale_id=s.id),0) paid,
 coalesce((select sum(amount) from returns where sale_id=s.id),0) refunded
 from sales s left join lateral (select sum(qty*price-line_discount) gross,sum(qty) n,sum(back) back,
 sum(cost*qty) basis,sum(cost*back) recovered from lines where sale_id=s.id)x on true),
expected as (
 select s.num ref,s.warehouse_id wh,i.product_id pid,'sale' kind,-i.qty qty from sales s join sale_items i on i.sale_id=s.id where i.product_id is not null
 union all select num,wh,pid,'return',qty from ri where pid is not null
 union all select num,wh,pid,'writeoff',-qty from ri where defect and pid is not null),
delta as (select ref,wh,pid,kind,sum(qty) from (
 select * from expected union all select ref,warehouse_id,product_id,type::text,-qty from stock_movements
 where type in ('sale','return') or (type='writeoff' and ref in (select num from returns))) t group by 1,2,3,4 having sum(qty)<>0),
balance as (select product_id,warehouse_id,sum(qty) n from stock_movements group by 1,2),
serials as (select product_id,warehouse_id,count(*) n from units where status in ('in_stock','reserved') group by 1,2),
costs as (select m.product_id,m.ref,m.id,m.qty,p.cost current_cost,i.cost sold,
 (select sum(b.qty) from stock_movements b where b.product_id=m.product_id and b.id<m.id) prior,
 (select count(*) from stock_movements b where b.product_id=m.product_id and b.id>m.id and b.qty>0) later
 from stock_movements m join products p on p.id=m.product_id join ri i on i.num=m.ref and i.pid=m.product_id
 where m.type='return' and not i.defect and not p.track_serial)
select 'snapshot_ok',exists(select from sales)
union all select 'balance',not exists(select from balance full join stock using(product_id,warehouse_id) where coalesce(n,0)<>coalesce(qty,0))
union all select 'serials',not exists(select from serials full join stock using(product_id,warehouse_id) join products p on p.id=product_id where track_serial and coalesce(n,0)<>coalesce(qty,0))
union all select 'movements',not exists(select from delta)
union all select 'links',not exists(select from ri where original<>sid) and not exists(select from returns r where not exists(select from ri where rid=r.id))
union all select 'quantity',not exists(select from lines where back>qty)
union all select 'statuses',not exists(select from checks where status<>case when back=0 then 'done' when back=n then 'returned' else 'partial' end)
union all select 'subtotal',not exists(select from checks where gross is distinct from subtotal)
union all select 'total',not exists(select from checks where total<>greatest(0,subtotal-discount-tradein_amount))
union all select 'payments',not exists(select from checks where paid<>total)
union all select 'refunds',not exists(select from checks where refunded>total)
union all select 'cash_sale',not exists(select from checks s where paid<>coalesce((select sum(amount) from cash_ops where ref=s.num and type='sale'),0))
union all select 'cash_refund',not exists(select from returns r where amount<>-coalesce((select sum(amount) from cash_ops where ref=r.num and type='refund'),0))
union all select 'profit',not exists(select from checks c where total+tradein_amount-refunded-basis+recovered is distinct from gross-discount-refunded-(select sum(cost*(qty-back)) from lines where sale_id=c.id))
union all select 'unit_cost',not exists(select from sale_items i join units u on u.id=i.unit_id where i.cost<>u.cost)
union all select 'positive_goods_cost',not exists(select from sale_items where product_id is not null and cost<=0)
union all select 'restock_zero',not exists(select from costs where coalesce(prior,0)=0 and later=0 and current_cost<>sold)
union all select 'restock_review',not exists(select from costs where current_cost<>sold)
union all select 'defect',not exists(select from returns where is_defect);
rollback;

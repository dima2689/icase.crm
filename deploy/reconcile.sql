-- snapshot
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

-- Only a positive-cost purchase at zero stock gives a known opening value.
with recursive events as (
 select m.product_id,m.type,m.id,m.qty,m.ref,
 row_number() over w seq, sum(m.qty) over w remaining,
 case when m.type='in' then (select case when min(l.cost)=max(l.cost) then min(l.cost) end from stock_doc_lines l join stock_docs d on d.id=l.doc_id where d.num=m.ref and l.product_id=m.product_id and d.status='posted')
 when m.type='return' then (select case when min(i.cost)=max(i.cost) then min(i.cost) end from returns r join return_items t on t.return_id=r.id join sale_items i on i.id=t.sale_item_id where r.num=m.ref and i.product_id=m.product_id and not r.is_defect) end incoming
 from stock_movements m join products p on p.id=m.product_id where not p.track_serial
 window w as(partition by m.product_id order by m.id)
), replay as (
 select e.*,case when type='in' and incoming>0 then incoming::numeric end basis from events e where seq=1
 union all
 select e.*,case
 when e.type='in' and e.incoming>0 and e.remaining=e.qty then e.incoming
 when e.type in ('in','return') and e.incoming>0 and e.remaining>0 then round(((e.remaining-e.qty)*r.basis+e.qty*e.incoming)/e.remaining,2)
 when e.type in ('cancel','import') then null else r.basis end
 from replay r join events e on e.product_id=r.product_id and e.seq=r.seq+1
), sold as (
 select i.cost,r.basis from sale_items i join sales s on s.id=i.sale_id join replay r on r.ref=s.num and r.product_id=i.product_id and r.type='sale'
), latest as (select distinct on(product_id) * from replay order by product_id,id desc)
select 'receipt_basis_matches', not exists(select from sold where cost<>basis)
union all select 'receipt_basis_complete',not exists(select from sold where basis is null)
union all select 'remaining_cost',not exists(select from latest l join products p on p.id=l.product_id where l.remaining>0 and p.cost<>l.basis)
union all select 'zero_goods_covered',not exists(select from sold where cost=0 and basis>0)
union all select 'negative_history',not exists(select from replay where remaining<0);
with z as (
 select s.num,s.status,s.total,s.id,i.qty,i.cost,i.unit_id,i.product_id,
 coalesce((select sum(amount) from returns where sale_id=s.id),0) refunded,
 exists(select from stock_doc_lines l join stock_docs d on d.id=l.doc_id where l.product_id=i.product_id and d.type='in' and d.status='posted' and d.posted_at<=s.created_at and l.cost>0) invoice,
 exists(select from stock_movements m where m.product_id=i.product_id and m.created_at<=s.created_at and m.qty>0) history,
 coalesce((select sum(qty) from return_items where sale_item_id=i.id),0) back
 from sale_items i join sales s on s.id=i.sale_id where i.cost<=0 and (i.product_id is not null or i.kind='goods')
), pay as (
 select s.num,p.method,sum(p.amount) v from sale_payments p join sales s on s.id=p.sale_id group by 1,2
), cash as (
 select ref num,method,sum(amount) v from cash_ops where type='sale' group by 1,2
)
select 'qa_only',not exists(select from z where num<>'П-5017')
union all select 'zero_fully_reversed',not exists(select from z where status<>'returned' or total<>refunded)
union all select 'zero_no_outstanding',not exists(select from z where qty<>back)
union all select 'zero_no_serial',not exists(select from z where unit_id is not null)
union all select 'zero_no_positive_receipt',not exists(select from z where invoice)
union all select 'zero_no_manual_goods',not exists(select from z where product_id is null)
union all select 'zero_no_nonqa_catalog',not exists(select from z where product_id is not null and num<>'П-5017')
union all select 'zero_no_nonqa_open',not exists(select from z where num<>'П-5017' and qty>back and product_id is not null)
union all select 'zero_no_stock_path',not exists(select from z where history and num<>'П-5017')
union all select 'payment_methods',not exists(select from pay full join cash using(num,method) where coalesce(pay.v,0)<>coalesce(cash.v,0))
union all select 'refund_methods',not exists(select from returns r where amount<>-coalesce((select sum(amount) from cash_ops c where ref=r.num and type='refund' and c.method=r.method),0))
union all select 'missing_units',not exists(select from sale_items i where unit_id is not null and not exists(select from units where id=i.unit_id))
union all select 'zero_no_purchase_ever',not exists(select from z join stock_doc_lines l on l.product_id=z.product_id join stock_docs d on d.id=l.doc_id where d.type='in' and l.cost>0 and z.num<>'П-5017')
union all select 'zero_no_other_cost_evidence',not exists(select from z join products p on p.id=z.product_id where z.num<>'П-5017' and (p.cost>0 or p.last_cost>0 or exists(select from sale_items x where x.product_id=p.id and x.cost>0)))
union all select 'zero_net_profit_neutral',not exists(select from z where qty<>back or total<>refunded or exists(select from sales s where s.id=z.id and s.tradein_amount>0))union all select 'negative_cost_free',not exists(select from sale_items where cost<0)
union all select 'sale_items_linked',not exists(select from sale_items i join sales s on s.id=i.sale_id where product_id is not null and not exists(select from stock_movements where ref=s.num and type='sale' and product_id=i.product_id));
rollback;

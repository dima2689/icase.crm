-- Only the disposable, network-isolated PostgreSQL clone in tests/pilot/check.sh.
\set ON_ERROR_STOP on
do $$begin
  if current_database()<>'inquiryqa' then raise exception 'Disposable inquiryqa fixture required'; end if;
end$$;
\set seller 'bada7000-0000-4000-8000-000000000001'
begin;
insert into auth.users(id) values (:'seller');
insert into points(name) values ('Inquiry QA') returning id as pt \gset
insert into warehouses(name,point_id) values ('Inquiry QA',:'pt') returning id as wh \gset
update points set cash_wh=:'wh' where id=:'pt';
insert into staff(id,full_name,role,point_id) values (:'seller','QA Seller','seller',:'pt');
insert into shifts(point_id,num,open_cash) values (:'pt','QA inquiry',0);
insert into products(name,price,track_serial) values ('QA phone',30000,true) returning id as pid \gset
insert into stock_movements(product_id,warehouse_id,type,qty,ref) values (:'pid',:'wh','in',1,'QA inquiry');
insert into units(product_id,warehouse_id,serial_no,status) values (:'pid',:'wh','QA-INQUIRY-01','in_stock');
insert into points(name) values ('Elsewhere QA') returning id as other_pt \gset
insert into customers(name,phone,point_id) values ('Elsewhere QA','9900000071',:'other_pt') returning id as other_customer \gset
set local role service_role;
select site_inquiry_upsert(jsonb_build_object('source','site','ext_id','qa-foreign','kind','preorder',
  'point_id',:'pt','product_id',:'pid','phone','9900000071')) \g /dev/null
select site_inquiry_upsert(jsonb_build_object('source','site','ext_id','qa-retry','kind','preorder',
  'point_id',:'pt','product_id',:'pid','name','QA Buyer','phone','9900000070','estimate',30000))->>'id' as qid \gset
commit;

-- Capture the request once. Discard the first response and end the connection after commit.
select jsonb_build_object('product_id',:'pid','point_id',:'pt','customer_id',customer_id,
  'price',30000,'deposit',5000,'method','cash') as payload from site_inquiries where id=:'qid' \gset
begin;
set local role authenticated;
set local request.jwt.claim.sub=:'seller';
select inquiry_preorder_create(:'qid',:'payload') \g /dev/null
commit;
\connect inquiryqa

-- Independent database observation, never supplied to the retry.
select q.preorder_id as original, c.id as advance, u.id as held
from site_inquiries q join preorders p on p.id=q.preorder_id
join cash_ops c on c.ref=p.num and c.type='prepay' and c.amount=5000
join units u on u.id=p.unit_id and u.status='reserved' and u.last_ref=p.num
where q.id=:'qid' and q.status='converted' \gset

begin;
set local role authenticated;
set local request.jwt.claim.sub=:'seller';
select inquiry_preorder_create(:'qid',:'payload') as retried \gset
commit;
\connect inquiryqa

-- Read authoritative rows without seller visibility filters. Count even unlinked duplicates.
select (:'original'=:'retried'
  and (select count(*)=1 and bool_and(id=:'other_customer' and point_id=:'other_pt') from customers where phone='9900000071')
  and (select count(*)=1 and bool_and(point_id=:'pt') from customers where phone='9900000070')
  and (select count(*)=1 from site_inquiries where source='site' and ext_id='qa-retry')
  and (select count(*)=1 from preorders where product_id=:'pid' or point_id=:'pt')
  and exists(select from site_inquiries q join preorders p on p.id=q.preorder_id
    where q.id=:'qid' and q.status='converted' and q.product_id=:'pid' and q.customer_id=p.customer_id
      and p.id=:'original' and p.point_id=:'pt' and p.product_id=:'pid' and p.unit_id=:'held'
      and p.status='arrived' and p.price=30000 and preorder_paid(p.num)=5000)
  and (select count(*)=1 and sum(amount)=5000 and bool_and(id=:'advance' and type='prepay' and method='cash')
       from cash_ops where point_id=:'pt')
  and (select count(*)=1 and bool_and(id=:'held' and status='reserved' and warehouse_id=:'wh'
       and last_ref=(select num from preorders where id=:'original')) from units where product_id=:'pid')
  and (select sum(qty)=1 from stock where product_id=:'pid')
  and shop_available(:'pid',true,array[:'wh'::uuid])=0) is true as verified \gset
\if :verified
  \echo PASS inquiry retry: one linked preorder 30000, one cash deposit 5000, one reserved serial, zero available
\else
  do $$begin raise exception 'Inquiry retry changed the preorder, advance or reserved stock'; end$$;
\endif

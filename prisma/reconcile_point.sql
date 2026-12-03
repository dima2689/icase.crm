-- Compare a snapshot on one connection; no customer names, phones or serial values in the report.
-- psql "$DATABASE_URL" -XAt -v point=<store-uuid> -f prisma/reconcile_point.sql
\set ON_ERROR_STOP on
\if :{?pilot_acceptance}
\else
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='60s';
\endif
WITH point AS (
 SELECT id,cash_wh,service_wh FROM public.points WHERE id=:'point'::uuid
), areas AS (
 SELECT id store,cash_wh legacy,'SHOWROOM' kind FROM point UNION ALL SELECT id,service_wh,'SERVICE_PARTS' FROM point
), old_stock AS (
 SELECT a.kind area,b.product_id product,sum(b.qty) qty FROM areas a JOIN public.stock b ON b.warehouse_id=a.legacy
 GROUP BY a.kind,b.product_id HAVING sum(b.qty)<>0
), new_stock AS (
 SELECT wh.kind::text area,i.product,sum(i.qty) qty FROM (
   SELECT "warehouseId" warehouse,"variantId" product,remaining qty FROM icase_next."BatchStock" WHERE remaining>0
   UNION ALL SELECT "warehouseId","variantId",1 FROM icase_next."ProductSerialItem" WHERE "warehouseId" IS NOT NULL
 ) i JOIN icase_next."SubWarehouse" wh ON wh.id=i.warehouse AND wh."storeId"=:'point'::uuid GROUP BY wh.kind,i.product
), balances AS (
 SELECT coalesce(o.area,n.area) area,coalesce(o.product,n.product) product,coalesce(o.qty,0) old,coalesce(n.qty,0) new
 FROM old_stock o FULL JOIN new_stock n USING(area,product)
), old_units AS (
 SELECT u.id,a.kind area,u.product_id product,u.status::text state,u.cost,u.price,u.battery_health battery,
   jsonb_strip_nulls(jsonb_build_object('IMEI',nullif(trim(u.imei),''),'IMEI2',nullif(trim(u.imei2),''),
     'SERIAL',nullif(upper(trim(u.serial_no)),''))) codes
 FROM public.units u JOIN areas a ON a.legacy=u.warehouse_id WHERE u.status IN ('in_stock','in_repair','reserved')
), new_units AS (
 SELECT u.id,w.kind::text area,u."variantId" product,CASE WHEN u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX') THEN 'in_stock'
   WHEN u.state='IN_REPAIR' THEN 'in_repair' WHEN u.state='RESERVED' THEN 'reserved' ELSE u.state::text END state,
   u."purchasePriceRub" cost,u."retailPriceRub" price,u."batteryHealth" battery,
   coalesce((SELECT jsonb_object_agg(i.kind,i.value) FROM icase_next."SerialIdentifier" i WHERE i."serialId"=u.id),'{}'::jsonb) codes
 FROM icase_next."ProductSerialItem" u JOIN icase_next."SubWarehouse" w ON w.id=u."warehouseId" WHERE w."storeId"=:'point'::uuid
), unit_differences AS (
 SELECT coalesce(o.id,n.id) id,array_remove(ARRAY[
  CASE WHEN o.id IS NULL THEN 'missingSource' WHEN n.id IS NULL THEN 'missingTarget' END,
  CASE WHEN o.id IS NOT NULL AND n.id IS NOT NULL AND (o.area,o.product,o.state) IS DISTINCT FROM (n.area,n.product,n.state) THEN 'locationProductOrState' END,
  CASE WHEN o.id IS NOT NULL AND n.id IS NOT NULL AND o.codes IS DISTINCT FROM n.codes THEN 'identifiers' END,
  CASE WHEN o.id IS NOT NULL AND n.id IS NOT NULL AND o.cost IS DISTINCT FROM n.cost THEN 'purchasePrice' END,
  CASE WHEN o.id IS NOT NULL AND n.id IS NOT NULL AND o.price IS DISTINCT FROM n.price THEN 'unitPrice' END,
  CASE WHEN o.id IS NOT NULL AND n.id IS NOT NULL AND o.battery IS DISTINCT FROM n.battery THEN 'batteryHealth' END
 ],NULL) fields FROM old_units o FULL JOIN new_units n USING(id)
 WHERE (o.id,o.area,o.product,o.state,o.codes,o.cost,o.price,o.battery) IS DISTINCT FROM (n.id,n.area,n.product,n.state,n.codes,n.cost,n.price,n.battery)
), old_advance AS (
 SELECT 'PREORDER' kind,o.id,coalesce(sum(c.amount),0) amount FROM public.preorders o
 LEFT JOIN public.cash_ops c ON c.ref=o.num AND c.type IN ('prepay','refund')
 WHERE o.point_id=:'point'::uuid AND o.status IN ('waiting','arrived') GROUP BY o.id
 UNION ALL SELECT 'REPAIR',r.id,coalesce(sum(c.amount),0) FROM public.repairs r LEFT JOIN public.cash_ops c ON c.ref=r.num AND c.type IN ('prepay','repair','refund')
 WHERE r.point_id=:'point'::uuid AND r.status NOT IN ('done','cancel') GROUP BY r.id
), new_advance AS (
 SELECT CASE WHEN a."orderId" IS NULL THEN 'REPAIR' ELSE 'PREORDER' END kind,coalesce(a."orderId",a."repairId") id,sum(a."amountRub") amount
 FROM icase_next."Advance" a LEFT JOIN icase_next."CustomerOrder" o ON o.id=a."orderId" LEFT JOIN icase_next."RepairOrder" r ON r.id=a."repairId"
 WHERE coalesce(o."storeId",r."storeId")=:'point'::uuid AND a."usedBy" IS NULL GROUP BY 1,2
), advances AS (
 SELECT coalesce(o.kind,n.kind) kind,coalesce(o.id,n.id) id,coalesce(o.amount,0) old,coalesce(n.amount,0) new FROM old_advance o FULL JOIN new_advance n USING(kind,id)
), old_wallet AS (
 SELECT a.id, CASE WHEN a.kind='drawer' THEN coalesce((
  SELECT CASE WHEN s.status='open' THEN s.open_cash+coalesce((SELECT sum(c.amount) FROM public.cash_ops c WHERE c.shift_id=s.id AND c.method='cash'),0) ELSE s.counted_cash END
  FROM public.shifts s WHERE s.point_id=a.point_id ORDER BY (s.status='open') DESC,s.opened_at DESC LIMIT 1),0)
 ELSE a.opening+coalesce((SELECT sum(CASE WHEN f.account_id=a.id AND f.kind='in' THEN f.amount WHEN f.account_id=a.id THEN -f.amount ELSE 0 END
   +CASE WHEN f.to_account_id=a.id AND f.kind='transfer' THEN f.amount ELSE 0 END)
   FROM public.fin_ops f WHERE f.cancelled_at IS NULL AND (f.account_id=a.id OR f.to_account_id=a.id)),0)
  +CASE WHEN a.noncash THEN coalesce((SELECT sum(c.amount) FROM public.cash_ops c WHERE c.method IN ('card','sbp','transfer') AND c.created_at>=a.created_at),0) ELSE 0 END END amount
 FROM public.fin_accounts a WHERE a.point_id=:'point'::uuid AND a.is_active
), new_wallet AS (
 SELECT w.id,w.currency,w."openingBalance"+coalesce(sum(e.amount),0) amount FROM icase_next."Wallet" w
 LEFT JOIN icase_next."LedgerEntry" e ON e."walletId"=w.id WHERE w."storeId"=:'point'::uuid AND w.active GROUP BY w.id
), wallets AS (
 SELECT coalesce(o.id,n.id) id,o.amount old,n.amount new,n.currency FROM old_wallet o FULL JOIN new_wallet n USING(id)
), mismatches AS (
 SELECT 'stock' kind,area||'/'||product key,old,new FROM balances WHERE old<>new
 UNION ALL SELECT 'advance',kind||'/'||id,old,new FROM advances WHERE old<>new
 UNION ALL SELECT 'wallet',id::text,old,new FROM wallets WHERE old IS DISTINCT FROM new OR currency<>'RUB'
), unmapped AS (
 SELECT w.id,w.name,sum(s.qty) qty FROM public.warehouses w JOIN public.stock s ON s.warehouse_id=w.id AND s.qty<>0
 WHERE w.point_id=:'point'::uuid AND NOT EXISTS(SELECT FROM areas a WHERE a.legacy=w.id) GROUP BY w.id,w.name
), shared_warehouses AS (
 SELECT w.name,coalesce(sum(b.qty),0) qty FROM public.warehouses w LEFT JOIN public.stock b ON b.warehouse_id=w.id
 WHERE w.point_id IS NULL AND NOT EXISTS(SELECT FROM areas a WHERE a.legacy=w.id) GROUP BY w.id,w.name
)
SELECT jsonb_build_object(
 'point',:'point'::uuid,'asOf',transaction_timestamp(),
 'sourcePresent',EXISTS(SELECT FROM point),'targetPresent',EXISTS(SELECT FROM icase_next."Store" WHERE id=:'point'::uuid),
 'stock',coalesce((SELECT jsonb_agg(x ORDER BY area) FROM (SELECT area,sum(old) source,sum(new) target FROM balances GROUP BY area)x),'[]'),
 'advances',(SELECT jsonb_build_object('source',coalesce(sum(old),0),'target',coalesce(sum(new),0)) FROM advances),
 'wallets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'source',old,'target',new,'currency',currency) ORDER BY id) FROM wallets),'[]'),
 'discrepancies',coalesce((SELECT jsonb_agg(mismatches ORDER BY kind,key) FROM mismatches),'[]'),
 'serialDiscrepancies',coalesce((SELECT jsonb_agg(unit_differences ORDER BY id) FROM unit_differences),'[]'),
 'unmappedPointWarehouses',coalesce((SELECT jsonb_agg(unmapped ORDER BY id) FROM unmapped),'[]'),
 'sharedWarehousesOutsidePoint',coalesce((SELECT jsonb_agg(shared_warehouses ORDER BY name) FROM shared_warehouses),'[]'),
 'pointBalancesMatch',EXISTS(SELECT FROM point WHERE cash_wh IS NOT NULL) AND EXISTS(SELECT FROM icase_next."Store" WHERE id=:'point'::uuid AND active)
  AND EXISTS(SELECT FROM old_wallet) AND NOT EXISTS(SELECT FROM mismatches) AND NOT EXISTS(SELECT FROM unit_differences) AND NOT EXISTS(SELECT FROM unmapped)) AS report
\if :{?pilot_acceptance}
\gset pilot_match_
\else
\g
ROLLBACK;
\endif

-- Read-only check before building the opening balances. Works on the legacy database.
-- psql "$DATABASE_URL" -XAt -v point=<store-uuid> -f prisma/check_pilot_source.sql
\set ON_ERROR_STOP on
\if :{?pilot_acceptance}
\else
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
\endif

WITH point AS (
  SELECT id, cash_wh, service_wh, is_active FROM public.points WHERE id = :'point'::uuid
), mapping AS (
  SELECT 'SHOWROOM' AS area, cash_wh AS warehouse FROM point
  UNION ALL
  SELECT 'SERVICE_PARTS', service_wh FROM point WHERE service_wh IS NOT NULL
), location AS (
  SELECT m.area, w.id, coalesce(w.is_active AND (w.point_id IS NULL OR w.point_id = :'point'::uuid), false) valid
  FROM mapping m LEFT JOIN public.warehouses w ON w.id = m.warehouse
), on_hand AS (
  SELECT l.area, b.product_id, b.qty
  FROM location l JOIN public.stock b ON b.warehouse_id = l.id
  WHERE l.valid AND b.qty > 0
), units AS (
  SELECT l.area, u.id, u.product_id, u.status::text AS state, u.imei, u.imei2, u.serial_no
  FROM location l JOIN public.units u ON u.warehouse_id = l.id
  WHERE l.valid AND u.status IN ('in_stock', 'reserved', 'in_repair')
), unit_counts AS (
  SELECT area, product_id, count(*) FILTER (WHERE state IN ('in_stock', 'reserved')) qty
  FROM units GROUP BY area, product_id
), codes AS (
  SELECT u.id, c.kind, nullif(upper(btrim(c.value)), '') value
  FROM units u CROSS JOIN LATERAL (VALUES ('IMEI', u.imei), ('IMEI2', u.imei2), ('SERIAL', u.serial_no)) c(kind, value)
), blockers AS (
  SELECT 'pointMissingOrInactive' reason, :'point'::uuid::text key WHERE NOT EXISTS (SELECT FROM point WHERE is_active)
  UNION ALL SELECT 'invalidWarehouse', area FROM location WHERE NOT valid
  UNION ALL SELECT 'warehouseMappedTwice', id::text FROM location WHERE valid GROUP BY id HAVING count(*) > 1
  UNION ALL SELECT 'unmappedWarehouse', w.id::text FROM public.warehouses w
  WHERE w.point_id = :'point'::uuid AND NOT EXISTS (SELECT FROM location l WHERE l.id = w.id)
    AND (EXISTS (SELECT FROM public.stock s WHERE s.warehouse_id = w.id AND s.qty > 0)
      OR EXISTS (SELECT FROM public.units u WHERE u.warehouse_id = w.id AND u.status IN ('in_stock','in_repair','reserved')))
  UNION ALL SELECT 'serialCountMismatch', concat_ws('/', a.area, a.product_id)
    FROM (SELECT coalesce(s.area,u.area) area, coalesce(s.product_id,u.product_id) product_id, coalesce(s.qty,0) stock, coalesce(u.qty,0) serial
      FROM on_hand s FULL JOIN unit_counts u USING(area,product_id)) a
    JOIN public.products p ON p.id = a.product_id AND p.track_serial WHERE a.stock <> a.serial
  UNION ALL SELECT 'unitOnNonSerializedProduct', u.id::text FROM units u JOIN public.products p ON p.id = u.product_id WHERE NOT p.track_serial
  UNION ALL SELECT 'commissionStockRequiresMapping', p.id::text FROM public.products p
    WHERE p.ownership = 'commission' AND (EXISTS (SELECT FROM on_hand s WHERE s.product_id = p.id)
      OR EXISTS (SELECT FROM units u WHERE u.product_id = p.id))
  UNION ALL SELECT 'unitWithoutIdentifier', id::text FROM codes GROUP BY id HAVING count(value) = 0
  UNION ALL SELECT 'invalidImei', id::text || '/' || kind FROM codes WHERE kind <> 'SERIAL' AND value !~ '^[0-9]{15}$'
  UNION ALL SELECT 'duplicateIdentifier', c.id::text || '/' || c.kind FROM codes c JOIN (
    SELECT value FROM codes WHERE value IS NOT NULL GROUP BY value HAVING count(*) > 1
  ) duplicated USING(value)
)
SELECT jsonb_build_object(
  'point', :'point'::uuid,
  'snapshotAt', transaction_timestamp(),
  'warehouses', coalesce((SELECT jsonb_agg(l ORDER BY l.area) FROM location l), '[]'),
  'stock', coalesce((SELECT jsonb_agg(x ORDER BY x.area) FROM (
    SELECT area, count(*) products, sum(qty) quantity FROM on_hand GROUP BY area
  ) x), '[]'),
  'serialStates', coalesce((SELECT jsonb_agg(x ORDER BY x.area, x.state) FROM (
    SELECT area, state, count(*) quantity FROM units GROUP BY area, state
  ) x), '[]'),
  'sharedStockOutsidePoint', coalesce((SELECT jsonb_agg(x ORDER BY x.name) FROM (
    SELECT w.id, w.name, sum(b.qty) quantity FROM public.warehouses w
    JOIN public.stock b ON b.warehouse_id = w.id AND b.qty > 0
    WHERE w.point_id IS NULL AND NOT EXISTS (SELECT FROM mapping m WHERE m.warehouse = w.id)
    GROUP BY w.id,w.name
  ) x), '[]'),
  'inventoryChecksPassed', NOT EXISTS (SELECT FROM blockers),
  'inventoryIssues', coalesce((SELECT jsonb_agg(b ORDER BY b.reason, b.key) FROM blockers b), '[]')
) AS report
\if :{?pilot_acceptance}
\gset pilot_inventory_
\else
\g
ROLLBACK;
\endif

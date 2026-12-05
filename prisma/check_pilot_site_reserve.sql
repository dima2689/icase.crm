-- An aggregate report from a private restored copy, not a migration.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';

WITH selected AS (
  SELECT :'point'::uuid AS id
), config AS (
  SELECT EXISTS (SELECT FROM public.points p JOIN selected s USING (id)) AS point_exists,
         (SELECT w.id FROM public.settings cfg JOIN public.warehouses w ON w.id=cfg.site_reserve_wh
          WHERE cfg.id=1 AND w.is_active) AS reserve_id
), memberships AS (
  SELECT w.id AS wh, p.id AS point FROM public.warehouses w JOIN public.points p
    ON p.id=w.point_id OR w.id IN (p.cash_wh,p.service_wh)
), origin AS (
  SELECT m.wh, CASE WHEN count(*) <> 1 THEN 'unknown'
                    WHEN bool_or(m.point=s.id) THEN 'local' ELSE 'outside' END AS scope
  FROM memberships m CROSS JOIN selected s GROUP BY m.wh
), open_orders AS (
  SELECT id, num, items, paid FROM public.site_orders WHERE status IN ('new','confirmed')
), lines AS (
  SELECT o.id, o.num, item AS line
  FROM open_orders o CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(o.items)='array' THEN o.items ELSE '[]'::jsonb END
  ) t(item)
), allocations AS (
  SELECT l.id, l.num,
         r.meta->>'unit' AS allocation_unit, l.line->>'unit_id' AS line_unit,
         CASE WHEN r.meta->>'wh' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (r.meta->>'wh')::uuid END AS wh,
         CASE WHEN l.line->>'product_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (l.line->>'product_id')::uuid END AS product,
         CASE WHEN r.meta->>'qty' ~ '^[1-9][0-9]{0,8}$' THEN (r.meta->>'qty')::bigint END AS qty
  FROM lines l CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(l.line->'from')='array' THEN l.line->'from' ELSE '[]'::jsonb END
  ) r(meta)
), unit_links AS (
  SELECT a.*, CASE WHEN coalesce(a.allocation_unit,a.line_unit) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
              THEN coalesce(a.allocation_unit,a.line_unit)::uuid END AS unit_id
  FROM allocations a LEFT JOIN public.products p ON p.id=a.product
  WHERE p.track_serial OR a.allocation_unit IS NOT NULL OR a.line_unit IS NOT NULL
), unit_claims AS (
  SELECT unit_id, count(*) AS claims, min(product::text)::uuid AS product, min(num) AS num
  FROM unit_links WHERE unit_id IS NOT NULL GROUP BY unit_id
), unit_checks AS (
  SELECT
    (SELECT count(*) FROM unit_links l WHERE l.unit_id IS NULL OR l.qty IS DISTINCT FROM 1
      OR (l.allocation_unit IS NOT NULL AND l.line_unit IS NOT NULL AND lower(l.allocation_unit)<>lower(l.line_unit))) AS invalid_links,
    count(*) FILTER (WHERE u.id IS NULL) AS missing,
    count(*) FILTER (WHERE l.claims>1) AS duplicate,
    count(*) FILTER (WHERE u.id IS NOT NULL AND u.warehouse_id IS DISTINCT FROM c.reserve_id) AS wrong_warehouse,
    count(*) FILTER (WHERE u.id IS NOT NULL AND u.status IS DISTINCT FROM 'reserved') AS wrong_state,
    count(*) FILTER (WHERE u.id IS NOT NULL AND (u.product_id IS DISTINCT FROM l.product OR u.last_ref IS DISTINCT FROM l.num)) AS wrong_link,
    (SELECT count(*) FROM public.units x WHERE x.warehouse_id=(SELECT reserve_id FROM config)
      AND NOT EXISTS (SELECT FROM unit_claims uc WHERE uc.unit_id=x.id)) AS unlinked
  FROM unit_claims l LEFT JOIN public.units u ON u.id=l.unit_id CROSS JOIN config c
), by_order AS (
  SELECT a.id, bool_or(a.qty IS NULL OR a.product IS NULL OR a.wh=c.reserve_id OR i.scope IS NULL OR i.scope='unknown') AS unknown,
         bool_or(i.scope='local') AS local, bool_or(i.scope='outside') AS outside
  FROM allocations a LEFT JOIN origin i ON i.wh=a.wh CROSS JOIN config c GROUP BY a.id
), classified AS (
  SELECT o.paid, CASE
    WHEN jsonb_typeof(o.items) IS DISTINCT FROM 'array' OR coalesce(b.unknown,false) OR EXISTS (
      SELECT FROM lines l WHERE l.id=o.id AND (jsonb_typeof(l.line) IS DISTINCT FROM 'object'
        OR jsonb_typeof(l.line->'from') IS DISTINCT FROM 'array')
    ) THEN 'unresolved'
    WHEN b.local AND b.outside THEN 'mixed'
    WHEN b.local THEN 'local'
    WHEN b.outside THEN 'outside'
    ELSE 'none' END AS scope
  FROM open_orders o LEFT JOIN by_order b ON b.id=o.id
), totals AS (
  SELECT count(*) AS orders,
    count(*) FILTER (WHERE scope='local') AS local,
    count(*) FILTER (WHERE scope='outside') AS outside,
    count(*) FILTER (WHERE scope='mixed') AS mixed,
    count(*) FILTER (WHERE scope='unresolved') AS unresolved,
    count(*) FILTER (WHERE scope='none') AS no_reserve,
    count(*) FILTER (WHERE paid AND scope<>'outside') AS payment_flags
  FROM classified
), expected AS (
  SELECT product, sum(qty) AS qty FROM allocations WHERE product IS NOT NULL AND qty IS NOT NULL GROUP BY product
), actual AS (
  SELECT s.product_id AS product, sum(s.qty) AS qty
  FROM public.stock s JOIN config c ON c.reserve_id=s.warehouse_id GROUP BY s.product_id
), mismatch AS (
  SELECT count(*) AS products FROM expected e FULL JOIN actual a USING (product)
  WHERE coalesce(e.qty,0)<>coalesce(a.qty,0)
)
SELECT jsonb_build_object(
  'siteReserve',jsonb_build_object(
    'pointFound',c.point_exists,
    'reserveConfigured',c.reserve_id IS NOT NULL,
    'openOrders',t.orders,
    'fromPoint',CASE WHEN c.point_exists THEN t.local END,
    'outsidePoint',CASE WHEN c.point_exists THEN t.outside END,
    'mixed',CASE WHEN c.point_exists THEN t.mixed END,
    'unresolved',CASE WHEN c.point_exists THEN t.unresolved END,
    'withoutReserve',t.no_reserve,
    'legacyPaymentFlagsToVerify',CASE WHEN c.point_exists THEN t.payment_flags END,
    'reserveStockMismatchedProducts',CASE WHEN c.reserve_id IS NOT NULL THEN m.products END,
    'serializedReserve',CASE WHEN c.reserve_id IS NOT NULL THEN jsonb_build_object(
      'invalidLinks',u.invalid_links,'missingUnits',u.missing,'duplicateClaims',u.duplicate,
      'wrongWarehouse',u.wrong_warehouse,'wrongState',u.wrong_state,'wrongOrderOrProduct',u.wrong_link,
      'unlinkedUnits',u.unlinked) END,
    'reviewRequired',NOT c.point_exists OR c.reserve_id IS NULL OR t.local+t.mixed+t.unresolved+t.no_reserve+t.payment_flags>0 OR m.products>0
      OR u.invalid_links+u.missing+u.duplicate+u.wrong_warehouse+u.wrong_state+u.wrong_link+u.unlinked>0
  )
)
FROM config c CROSS JOIN totals t CROSS JOIN mismatch m CROSS JOIN unit_checks u;

ROLLBACK;

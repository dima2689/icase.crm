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
  SELECT id, items, paid FROM public.site_orders WHERE status IN ('new','confirmed')
), lines AS (
  SELECT o.id, item AS line
  FROM open_orders o CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(o.items)='array' THEN o.items ELSE '[]'::jsonb END
  ) t(item)
), allocations AS (
  SELECT l.id,
         CASE WHEN r.meta->>'wh' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (r.meta->>'wh')::uuid END AS wh,
         CASE WHEN l.line->>'product_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (l.line->>'product_id')::uuid END AS product,
         CASE WHEN r.meta->>'qty' ~ '^[1-9][0-9]{0,8}$' THEN (r.meta->>'qty')::bigint END AS qty
  FROM lines l CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(l.line->'from')='array' THEN l.line->'from' ELSE '[]'::jsonb END
  ) r(meta)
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
    'reviewRequired',NOT c.point_exists OR c.reserve_id IS NULL OR t.local+t.mixed+t.unresolved+t.no_reserve+t.payment_flags>0 OR m.products>0
  )
)
FROM config c CROSS JOIN totals t CROSS JOIN mismatch m;

ROLLBACK;

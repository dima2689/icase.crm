-- After PAUSE compare the current scope with the immutable activation checkpoint.
-- Required psql variable: point (UUID). Optional: details (boolean), detail_offset (nonnegative).
\set ON_ERROR_STOP on
\if :{?details}
\else
\set details false
\endif
\if :{?detail_offset}
\else
\set detail_offset 0
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path TO pg_catalog, pg_temp;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
SELECT set_config('TimeZone','UTC',true) AS zone \gset

SELECT to_regclass('icase_next."Store"') IS NOT NULL
 AND to_regclass('icase_next."PilotHandoverBaseline"') IS NOT NULL
 AND to_regclass('icase_next."PilotHandoverRow"') IS NOT NULL
 AND to_regclass('icase_next."AuditLog"') IS NOT NULL
 AND to_regprocedure('icase_next.wf_pilot_handover_rows_v1(uuid)') IS NOT NULL
 AND to_regclass('public.icase_legacy_cutover') IS NOT NULL AS handover_schema \gset
\if :handover_schema
WITH settings AS (
 SELECT :'point'::uuid point,:'details'::boolean details,greatest(:'detail_offset'::int,0) detail_offset
), point AS (
 SELECT s.id,s.active,s."workflowUiEnabled" enabled,s."isTest" test,l.locked_at
 FROM icase_next."Store" s JOIN settings x ON x.point=s.id
 LEFT JOIN public.icase_legacy_cutover l ON l.point_id=s.id
), checkpoint AS (
 SELECT b.id,b.version,b."capturedAt",(a."afterData"->>'baselineRows')::bigint expected_rows
 FROM icase_next."PilotHandoverBaseline" b
 JOIN point p ON p.id=b."storeId" AND p.locked_at=b."capturedAt"
 JOIN icase_next."AuditLog" a ON a."storeId"=p.id AND a.entity='PilotCutover'
   AND a.action='ACTIVATE' AND a."requestId"=b.id
 ORDER BY b."capturedAt" DESC,b.id LIMIT 1
), last_transition AS (
 SELECT a.action FROM icase_next."AuditLog" a JOIN point p ON p.id=a."storeId"
 WHERE a.entity='PilotCutover' AND a.action IN ('ACTIVATE','PAUSE','RESUME')
 ORDER BY a.id DESC LIMIT 1
), fence AS (
 SELECT count(DISTINCT c.relname)=11 AS intact
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND t.tgname='trg_icase_legacy_ledger'
 AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal AND t.tgtype=31 AND t.tgqual IS NULL AND t.tgattr::text=''
 AND t.tgfoid=to_regprocedure('public.icase_fence_legacy_ledger()')
 AND c.relname IN ('shifts','sales','returns','repairs','preorders','stock','stock_movements',
                  'stock_docs','units','cash_ops','fin_ops')
), gates AS (
 SELECT p.id,p.enabled,b.id baseline,b."capturedAt",intact,
  CASE WHEN p.id IS NULL OR NOT p.active OR p.test THEN 'POINT_UNAVAILABLE'
       WHEN p.enabled OR p.locked_at IS NULL THEN 'NOT_PAUSED'
       WHEN NOT f.intact THEN 'FENCE_UNVERIFIED'
       WHEN b.id IS NULL THEN 'MISSING_BASELINE'
       WHEN (SELECT action FROM last_transition) IS DISTINCT FROM 'PAUSE' THEN 'PAUSE_UNVERIFIED'
       WHEN b.version<>1 THEN 'BASELINE_VERSION_UNSUPPORTED'
       WHEN b.expected_rows IS DISTINCT FROM (SELECT count(*) FROM icase_next."PilotHandoverRow" r WHERE r."baselineId"=b.id)
         THEN 'BASELINE_UNVERIFIED'
       ELSE 'COMPARE' END state
 FROM fence f LEFT JOIN point p ON true LEFT JOIN checkpoint b ON true
), old_rows AS MATERIALIZED (
 SELECT r.area,r."rowKey",r.fingerprint FROM gates g
 JOIN icase_next."PilotHandoverRow" r ON g.state='COMPARE' AND r."baselineId"=g.baseline
), current_rows AS MATERIALIZED (
 SELECT r.* FROM (SELECT id FROM gates WHERE state='COMPARE') p
 CROSS JOIN LATERAL icase_next.wf_pilot_handover_rows_v1(p.id) r
), differences AS MATERIALIZED (
 SELECT coalesce(o.area,n.area) area,coalesce(o."rowKey",n."rowKey") reference,
  CASE WHEN o."rowKey" IS NULL THEN 'ADDED'
       WHEN n."rowKey" IS NULL THEN 'NO_LONGER_IN_POINT' ELSE 'CHANGED' END change
 FROM old_rows o FULL JOIN current_rows n USING(area,"rowKey")
 WHERE o.fingerprint IS DISTINCT FROM n.fingerprint
), counts AS (
 SELECT area,count(*) FILTER(WHERE change='ADDED') added,
  count(*) FILTER(WHERE change='CHANGED') changed,
  count(*) FILTER(WHERE change='NO_LONGER_IN_POINT') no_longer_in_point
 FROM differences GROUP BY area
), page AS (
 SELECT d.* FROM differences d,settings s WHERE s.details
 ORDER BY d.area,d.reference LIMIT 200 OFFSET (SELECT detail_offset FROM settings)
)
SELECT jsonb_build_object(
 'state',CASE WHEN g.state<>'COMPARE' THEN g.state
   WHEN EXISTS(SELECT FROM differences) THEN 'REVIEW_REQUIRED' ELSE 'NO_TRACKED_CHANGES' END,
 'checkedAt',transaction_timestamp(),'baselineAt',g."capturedAt",
 'legacyFenceVerified',g.intact,
 'totalTrackedChanges',CASE WHEN g.state='COMPARE' THEN (SELECT count(*) FROM differences) END,
 'changesByArea',CASE WHEN g.state='COMPARE' THEN coalesce((SELECT jsonb_object_agg(area,
   jsonb_build_object('added',added,'changed',changed,'noLongerInPoint',no_longer_in_point)) FROM counts),'{}') END,
 'detailsIncluded',s.details,
 'detailOffset',CASE WHEN s.details THEN s.detail_offset END,
 'moreDetails',CASE WHEN s.details AND g.state='COMPARE' THEN (SELECT count(*) FROM differences)>s.detail_offset::bigint+200 END,
 'details',CASE WHEN s.details AND g.state='COMPARE' THEN coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.area,p.reference) FROM page p),'[]') END,
 'legacyReopenAuthorized',false
) AS report FROM gates g CROSS JOIN settings s;
\else
SELECT jsonb_build_object('state','SCHEMA_MISSING','checkedAt',transaction_timestamp(),'legacyReopenAuthorized',false) AS report;
\endif
ROLLBACK;

BEGIN;
SET LOCAL search_path = icase_next, pg_catalog;

-- Prepare a Z digest only after the local cutoff and when every shift touching
-- this business day has closed. A caller can poll on the same date after a late close.
CREATE FUNCTION wf_z_digest(p_day date, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
WITH dates AS (
  SELECT s.id,s.name,s."timeZone" zone,coalesce(p_day,(p_now AT TIME ZONE s."timeZone")::date) AS business_day
  FROM "Store" s
  WHERE s.active AND s."workflowUiEnabled" AND NOT s."isTest" AND s.name !~* '^QA-'
), windows AS (
  SELECT d.*,d.business_day::timestamp AT TIME ZONE d.zone starts_at,(d.business_day+1)::timestamp AT TIME ZONE d.zone ends_at
  FROM dates d
), eligible AS (
  SELECT w.* FROM windows w
  WHERE p_now >= (w.business_day + time '21:15') AT TIME ZONE w.zone
  AND EXISTS (SELECT FROM "CashShift" s WHERE s."storeId"=w.id
    AND s."openedAt"<w.ends_at AND s."closedAt">w.starts_at AND s."closedAt"<=p_now)
  AND NOT EXISTS (SELECT FROM "CashShift" s WHERE s."storeId"=w.id
    AND s."openedAt"<w.ends_at AND (s."closedAt" IS NULL OR s."closedAt">p_now))
), receipts AS (
  SELECT r.id,r."storeId",
    EXISTS (SELECT FROM "ReceiptItem" l LEFT JOIN "ModelVariant" v ON v.id=l."variantId"
      LEFT JOIN "ProductModel" m ON m.id=v."modelId" WHERE l."receiptId"=r.id
      AND (coalesce(m."isTest",false) OR coalesce(v.name,l.name) ~* '^QA-')) AS contains_test
  FROM "Receipt" r JOIN eligible e ON e.id=r."storeId"
  WHERE r.state='POSTED' AND r."createdAt">=e.starts_at AND r."createdAt"<e.ends_at AND r."createdAt"<=p_now
), settlements AS (
  SELECT r."storeId",coalesce(sum(p."amountRub") FILTER (WHERE p.method='CASH'),0) cash,
    coalesce(sum(p."amountRub") FILTER (WHERE p.method='ACQUIRING'),0) card,
    coalesce(sum(p."amountRub") FILTER (WHERE p.method='SBP'),0) sbp
  FROM receipts r JOIN "PaymentSplit" p ON p."receiptId"=r.id
  WHERE NOT r.contains_test GROUP BY r."storeId"
)
SELECT coalesce(jsonb_agg(jsonb_build_object(
  'storeId',e.id,'name',e.name,'day',e.business_day,
  'revenueRub',finance.report->'revenue','grossRub',finance.report->'gross','returnsRub',finance.report->'returns',
  'cashMovementRub',coalesce(s.cash,0),'cardMovementRub',coalesce(s.card,0),'sbpMovementRub',coalesce(s.sbp,0),
  'receiptsExcludedFromPayments',(SELECT count(*) FROM receipts r WHERE r."storeId"=e.id AND r.contains_test),
  'repairsIntake',(SELECT count(DISTINCT a."entityId") FROM "AuditLog" a WHERE a."storeId"=e.id AND a.action='REPAIR_INTAKE'
    AND a."recordedAt">=e.starts_at AND a."recordedAt"<e.ends_at AND a."recordedAt"<=p_now),
  'repairsDelivered',(SELECT count(*) FROM "RepairOrder" q WHERE q."storeId"=e.id AND q.status='DELIVERED' AND NOT q.internal
    AND q."closedAt">=e.starts_at AND q."closedAt"<e.ends_at AND q."closedAt"<=p_now),
  'tradeInUnits',(SELECT count(*) FROM receipts r JOIN "ReceiptItem" l ON l."receiptId"=r.id
    WHERE r."storeId"=e.id AND NOT r.contains_test AND l.kind='TRADE_IN_BUYOUT')
) ORDER BY e.name,e.id),'[]'::jsonb)
FROM eligible e LEFT JOIN settlements s ON s."storeId"=e.id
CROSS JOIN LATERAL (SELECT wf_ui_finance(e.id,jsonb_build_object('from',e.business_day,'to',e.business_day,'excludeQa',true)) AS report) finance;
$$;

CREATE FUNCTION public.bot_workflow_z_digest(p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
  SELECT wf_z_digest(p_day,statement_timestamp())
$$;
REVOKE ALL ON FUNCTION wf_z_digest(date,timestamptz), public.bot_workflow_z_digest(date) FROM PUBLIC;
DO $access$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.bot_workflow_z_digest(date) FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
    GRANT EXECUTE ON FUNCTION public.bot_workflow_z_digest(date) TO service_role;
  END IF;
END
$access$;
COMMIT;

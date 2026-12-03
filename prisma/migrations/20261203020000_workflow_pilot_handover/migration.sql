BEGIN;
SET LOCAL search_path=icase_next,pg_catalog,pg_temp;

CREATE TABLE "PilotHandoverBaseline" (
 id uuid PRIMARY KEY, "storeId" uuid NOT NULL REFERENCES "Store",
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 "capturedAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pilot_handover_store ON "PilotHandoverBaseline"("storeId","capturedAt");
CREATE TABLE "PilotHandoverRow" (
 "baselineId" uuid NOT NULL REFERENCES "PilotHandoverBaseline",
 area text NOT NULL, "rowKey" text NOT NULL,
 fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
 PRIMARY KEY("baselineId",area,"rowKey")
);

DO $baseline$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['PilotHandoverBaseline','PilotHandoverRow'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('CREATE TRIGGER forbid_update BEFORE UPDATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',tab);
  EXECUTE format('CREATE TRIGGER forbid_delete BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',tab);
  EXECUTE format('CREATE TRIGGER forbid_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',tab);
 END LOOP;
END
$baseline$;

-- Use row identities and signatures instead of wall-clock timestamps: a
-- transaction may begin before cutover and commit its first document afterwards.
-- This is an internal query, not an API. Keep the v1 projection stable.
CREATE FUNCTION wf_pilot_handover_rows_v1(p_store uuid)
RETURNS TABLE(area text,"rowKey" text,fingerprint bytea)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp SET TimeZone='UTC' AS $rows$
 WITH wh AS MATERIALIZED (SELECT id FROM "SubWarehouse" WHERE "storeId"=p_store),
 shift AS MATERIALIZED (SELECT x.* FROM "CashShift" x WHERE "storeId"=p_store),
 receipt AS MATERIALIZED (SELECT x.* FROM "Receipt" x WHERE "storeId"=p_store),
 pay AS MATERIALIZED (SELECT p.* FROM "PaymentSplit" p JOIN receipt r ON r.id=p."receiptId"),
 wallet AS MATERIALIZED (SELECT x.* FROM "Wallet" x WHERE "storeId"=p_store),
 docs AS MATERIALIZED (
  SELECT d.* FROM "StockDocument" d WHERE d."storeId"=p_store
   OR d."fromId" IN (SELECT id FROM wh) OR d."toId" IN (SELECT id FROM wh)
   OR EXISTS(SELECT FROM "StockMovement" m JOIN wh w ON w.id=m."warehouseId" WHERE m."documentId"=d.id)
 ),
 money_ids AS MATERIALIZED (
  SELECT f.id FROM "FinancialTransaction" f WHERE f."receiptId" IN (SELECT id FROM receipt)
   OR f."documentId" IN (SELECT id FROM docs) OR f."paymentId" IN (SELECT id FROM pay)
  UNION SELECT e."transactionId" FROM "LedgerEntry" e JOIN wallet w ON w.id=e."walletId"
 ),
 orders AS MATERIALIZED (SELECT x.* FROM "CustomerOrder" x WHERE "storeId"=p_store),
 order_lines AS MATERIALIZED (SELECT l.* FROM "OrderLine" l JOIN orders o ON o.id=l."orderId"),
 repair AS MATERIALIZED (SELECT x.* FROM "RepairOrder" x WHERE "storeId"=p_store),
 units AS MATERIALIZED (SELECT u.* FROM "ProductSerialItem" u JOIN wh w ON w.id=u."warehouseId"),
 planned AS MATERIALIZED (SELECT x.* FROM "PlannedPayment" x WHERE "storeId"=p_store),
 payload(area,id,value) AS (
  SELECT 'shifts',x.id::text,to_jsonb(x) FROM shift x
  UNION ALL SELECT 'shiftCounts',x."shiftId"::text,to_jsonb(x) FROM "CashShiftCount" x JOIN shift s ON s.id=x."shiftId"
  UNION ALL SELECT 'receipts',x.id::text,to_jsonb(x) FROM receipt x
  UNION ALL SELECT 'receiptLines',x.id::text,to_jsonb(x) FROM "ReceiptItem" x JOIN receipt r ON r.id=x."receiptId"
  UNION ALL SELECT 'payments',x.id::text,to_jsonb(x) FROM pay x
  UNION ALL SELECT 'wallets',x.id::text,to_jsonb(x) FROM wallet x
  UNION ALL SELECT 'transactions',x.id::text,to_jsonb(x) FROM "FinancialTransaction" x JOIN money_ids m USING(id)
  UNION ALL SELECT 'ledgerEntries',x.id::text,to_jsonb(x) FROM "LedgerEntry" x JOIN money_ids m ON m.id=x."transactionId"
  UNION ALL SELECT 'encashments',x.id::text,to_jsonb(x) FROM "Encashment" x
   WHERE x."sourceWalletId" IN (SELECT id FROM wallet) OR x."targetWalletId" IN (SELECT id FROM wallet)
  UNION ALL SELECT 'bonusEntries',x.id::text,to_jsonb(x) FROM "BonusEntry" x JOIN receipt r ON r.id=x."receiptId"
  UNION ALL SELECT 'debtEntries',x.id::text,to_jsonb(x) FROM "CustomerDebtEntry" x JOIN pay p ON p.id=x."paymentId"
  UNION ALL SELECT 'plannedPayments',x.id::text,to_jsonb(x) FROM planned x
  UNION ALL SELECT 'paymentMatches',x.id::text,to_jsonb(x) FROM "PlannedPaymentMatch" x WHERE x."planId" IN (SELECT id FROM planned)
  UNION ALL SELECT 'stockDocuments',x.id::text,to_jsonb(x) FROM docs x
  UNION ALL SELECT 'stockMovements',x.id::text,to_jsonb(x) FROM "StockMovement" x JOIN docs d ON d.id=x."documentId"
  UNION ALL SELECT 'batches',x.id::text,to_jsonb(x) FROM "BatchStock" x JOIN wh w ON w.id=x."warehouseId"
  UNION ALL SELECT 'serialItems',x.id::text,to_jsonb(x) FROM units x
  UNION ALL SELECT 'serialIdentifiers',u.id::text,coalesce((
   SELECT jsonb_agg(to_jsonb(i) ORDER BY i.value) FROM "SerialIdentifier" i WHERE i."serialId"=u.id
  ),'[]') FROM units u
  UNION ALL SELECT 'orders',x.id::text,to_jsonb(x) FROM orders x
  UNION ALL SELECT 'orderLines',x.id::text,to_jsonb(x) FROM order_lines x
  UNION ALL SELECT 'repairs',x.id::text,to_jsonb(x) FROM repair x
  UNION ALL SELECT 'repairLines',x.id::text,to_jsonb(x) FROM "RepairLine" x JOIN repair r ON r.id=x."repairId"
  UNION ALL SELECT 'advances',x.id::text,to_jsonb(x) FROM "Advance" x
   WHERE x."orderId" IN (SELECT id FROM orders) OR x."repairId" IN (SELECT id FROM repair)
  UNION ALL SELECT 'serialReservations',x."serialId"::text,to_jsonb(x) FROM "SerialReservation" x
   WHERE x."storeId"=p_store OR x."orderId" IN (SELECT id FROM orders) OR x."serialId" IN (SELECT id FROM units)
  UNION ALL SELECT 'quantityReservations',x."orderLineId"::text,to_jsonb(x) FROM "OrderBatchHold" x
   WHERE x."orderLineId" IN (SELECT id FROM order_lines) OR x."warehouseId" IN (SELECT id FROM wh)
  UNION ALL SELECT 'returnCases',x.id::text,to_jsonb(x) FROM "RetailReturnCase" x JOIN receipt r ON r.id=x."receiptId"
  UNION ALL SELECT 'commands',x.id::text,to_jsonb(x) FROM "WorkflowRequest" x WHERE x."storeId"=p_store
  UNION ALL SELECT 'auditEvents',x.id::text,to_jsonb(x) FROM "AuditLog" x WHERE x."storeId"=p_store AND x.entity<>'PilotCutover'
 )
 SELECT p.area,p.id,sha256(convert_to(p.value::text,'UTF8')) FROM payload p
$rows$;

REVOKE ALL ON TABLE "PilotHandoverBaseline","PilotHandoverRow" FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION wf_pilot_handover_rows_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;

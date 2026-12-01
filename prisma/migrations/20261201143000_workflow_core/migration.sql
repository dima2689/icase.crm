-- Этап 1. Новая схема рядом с действующей CRM. Без записи в public.
BEGIN;
CREATE SCHEMA IF NOT EXISTS icase_next;
REVOKE ALL ON SCHEMA icase_next FROM PUBLIC;
SET LOCAL search_path = icase_next, pg_catalog;
CREATE TYPE "Role" AS ENUM ('OWNER','MANAGER','SELLER','MASTER','STOREKEEPER');
CREATE TYPE "WarehouseKind" AS ENUM ('SHOWROOM','SERVICE_PARTS','RESERVED','QUARANTINE_USED','IN_TRANSIT','DEFECT_WARRANTY');
CREATE TYPE "Tracking" AS ENUM ('SERIALIZED','BATCH_FIFO','CONSUMABLE_SHEET','SERVICE');
CREATE TYPE "ItemCondition" AS ENUM ('NEW','OPEN_BOX','USED');
CREATE TYPE "SerialState" AS ENUM ('ORDERED','IN_TRANSIT','IN_STOCK_NEW','OPEN_BOX','RESERVED','SOLD','RETURNED','TRADE_IN_BOUGHT','QUARANTINE','REFURBISHING','IN_STOCK_USED','DONOR_SCRAP','IN_REPAIR','DEFECTIVE','WRITTEN_OFF','RETURNED_TO_SUPPLIER');
CREATE TYPE "RepairState" AS ENUM ('ACCEPTED','DIAGNOSTICS','AWAITING_APPROVAL','AWAITING_PARTS','IN_PROGRESS','READY_FOR_PICKUP','DELIVERED','CANCELLED_WITHOUT_REPAIR');
CREATE TYPE "ReceiptKind" AS ENUM ('CHECKOUT','RETURN','STORNO');
CREATE TYPE "ReceiptLineKind" AS ENUM ('SALE_ITEM','REPAIR_PAYOUT','PREORDER_COMPLETE','SITE_ORDER_COMPLETE','TRADE_IN_BUYOUT','PREPAYMENT','REFUND');
CREATE TYPE "DocState" AS ENUM ('DRAFT','POSTED','REVERSED');
CREATE TYPE "StockDocKind" AS ENUM ('RECEIVE','TRANSFER','SALE','RETURN','TRADE_IN','ISSUE_PART','WRITE_OFF','STOCKTAKE','STORNO');
CREATE TYPE "WalletKind" AS ENUM ('KKT_CASH','ACQUIRING','SBP','SAFE_CASH','BANK_ACCOUNT','CRYPTO_USD');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH','ACQUIRING','SBP','TRANSFER','BONUS','PREPAID','TRADE_IN_OFFSET','CREDIT');
CREATE TYPE "Currency" AS ENUM ('RUB','USD','USDT');
CREATE TYPE "SettlementState" AS ENUM ('PENDING','CONFIRMED','CANCELLED');
CREATE TYPE "OrderKind" AS ENUM ('PREORDER','WEB');
CREATE TYPE "OrderState" AS ENUM ('WAITING','RESERVED','READY','COMPLETED','CANCELLED');
CREATE TYPE "LedgerKind" AS ENUM ('REVENUE','BUYOUT','REFUND','EXPENSE','TRANSFER','PREPAYMENT','STORNO');
CREATE TYPE "SimKind" AS ENUM ('ESIM','NANO_ESIM','DUAL_NANO','NA');
CREATE TYPE "PlugKind" AS ENUM ('EU','UK','US','NA');
CREATE TYPE "IdentifierKind" AS ENUM ('IMEI','IMEI2','SERIAL');

-- Для существующих точек, сотрудников и клиентов используются их исходные UUID.
CREATE TABLE "Store" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
  "timeZone" text NOT NULL DEFAULT 'Europe/Moscow', "isTest" boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE "SubWarehouse" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid NOT NULL REFERENCES "Store",
  kind "WarehouseKind" NOT NULL, UNIQUE ("storeId",kind), UNIQUE (id,"storeId")
);
CREATE FUNCTION init_store_warehouses() RETURNS trigger LANGUAGE plpgsql
SET search_path = icase_next, pg_catalog AS $$
BEGIN
  INSERT INTO "SubWarehouse" ("storeId",kind) SELECT NEW.id,unnest(enum_range(NULL::"WarehouseKind"));
  RETURN NEW;
END $$;
CREATE TRIGGER store_warehouses AFTER INSERT ON "Store" FOR EACH ROW EXECUTE FUNCTION init_store_warehouses();
CREATE TABLE "User" (
  id uuid PRIMARY KEY, name text NOT NULL, phone text, active boolean NOT NULL DEFAULT true
);
CREATE INDEX user_phone ON "User"(phone);
CREATE TABLE "StoreRole" (
  "userId" uuid NOT NULL REFERENCES "User", "storeId" uuid NOT NULL REFERENCES "Store", role "Role" NOT NULL,
  PRIMARY KEY ("userId","storeId",role)
);
CREATE TABLE "RolePermission" (
  role "Role" NOT NULL, permission text NOT NULL, PRIMARY KEY(role,permission)
);
CREATE TABLE "Customer" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, phone varchar(12) UNIQUE,
  "discountPct" numeric(5,2) NOT NULL DEFAULT 0 CHECK ("discountPct" BETWEEN 0 AND 100),
  CHECK (phone IS NULL OR phone ~ '^\+7[0-9]{10}$')
);
CREATE TABLE "Supplier" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE TABLE "ProductModel" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, brand text, category text, tracking "Tracking" NOT NULL,
  "isTest" boolean NOT NULL DEFAULT false
);
CREATE TABLE "ModelVariant" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "modelId" uuid NOT NULL REFERENCES "ProductModel", name text NOT NULL,
  sku text, barcode text UNIQUE, memory text, color text, attributes jsonb NOT NULL DEFAULT '{}',
  "retailPrice" numeric(16,2) NOT NULL CHECK ("retailPrice">=0),
  "minStockThreshold" numeric(14,3) NOT NULL DEFAULT 0 CHECK ("minStockThreshold">=0),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX model_variants ON "ModelVariant"("modelId");
CREATE INDEX variant_sku ON "ModelVariant"(sku);
CREATE TABLE "ProductSerialItem" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "variantId" uuid NOT NULL REFERENCES "ModelVariant",
  "warehouseId" uuid REFERENCES "SubWarehouse", "supplierId" uuid REFERENCES "Supplier",
  "sourceCustomerId" uuid REFERENCES "Customer", state "SerialState" NOT NULL, condition "ItemCondition" NOT NULL,
  "regionSim" "SimKind" NOT NULL DEFAULT 'NA', "plugType" "PlugKind" NOT NULL DEFAULT 'NA',
  "batteryHealth" smallint CHECK ("batteryHealth" BETWEEN 0 AND 100),
  completeness text[] NOT NULL DEFAULT '{}', photos text[] NOT NULL DEFAULT '{}',
  "purchasePriceRub" numeric(16,2) NOT NULL CHECK ("purchasePriceRub">=0),
  "sourceCurrency" "Currency" NOT NULL DEFAULT 'RUB', "sourceAmount" numeric(18,6) NOT NULL CHECK ("sourceAmount">=0),
  "exchangeRate" numeric(18,8) NOT NULL CHECK ("exchangeRate">0),
  "receivedAt" timestamptz NOT NULL DEFAULT now(), UNIQUE(id,"variantId")
);
CREATE INDEX serial_stock ON "ProductSerialItem"("warehouseId","variantId",state);
-- Один код нельзя одновременно привязать как IMEI1 одного устройства и IMEI2 другого.
CREATE TABLE "SerialIdentifier" (
  value text PRIMARY KEY, "serialId" uuid NOT NULL REFERENCES "ProductSerialItem", kind "IdentifierKind" NOT NULL,
  UNIQUE ("serialId",kind), CHECK (length(value)>0 AND value=upper(trim(value))),
  CHECK (kind='SERIAL' OR value ~ '^[0-9]{15}$')
);
CREATE TABLE "StockDocument" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid NOT NULL REFERENCES "Store", number text NOT NULL,
  kind "StockDocKind" NOT NULL, state "DocState" NOT NULL DEFAULT 'DRAFT',
  "fromId" uuid REFERENCES "SubWarehouse", "toId" uuid REFERENCES "SubWarehouse", "supplierId" uuid REFERENCES "Supplier",
  invoice text, "invoiceTotalRub" numeric(16,2), "deliveryRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK ("deliveryRub">=0),
  "createdBy" uuid NOT NULL REFERENCES "User", "createdAt" timestamptz NOT NULL DEFAULT now(), "postedAt" timestamptz,
  "reversesId" uuid UNIQUE REFERENCES "StockDocument", reason text,
  UNIQUE ("storeId",number), CHECK ("fromId" IS DISTINCT FROM "toId" OR "fromId" IS NULL),
  CHECK (kind<>'STORNO' OR ("reversesId" IS NOT NULL AND nullif(trim(reason),'') IS NOT NULL))
);
CREATE TABLE "BatchStock" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "variantId" uuid NOT NULL REFERENCES "ModelVariant",
  "warehouseId" uuid NOT NULL REFERENCES "SubWarehouse", "receiveId" uuid NOT NULL REFERENCES "StockDocument",
  "receivedAt" timestamptz NOT NULL, "receivedQty" numeric(14,3) NOT NULL CHECK ("receivedQty">0),
  remaining numeric(14,3) NOT NULL CHECK (remaining BETWEEN 0 AND "receivedQty"),
  "sourceAmount" numeric(18,6) NOT NULL CHECK ("sourceAmount">=0), currency "Currency" NOT NULL,
  "exchangeRate" numeric(18,8) NOT NULL CHECK ("exchangeRate">0),
  "unitCostRub" numeric(18,6) NOT NULL CHECK ("unitCostRub">=0), UNIQUE(id,"variantId")
);
CREATE INDEX fifo_pick ON "BatchStock"("warehouseId","variantId","receivedAt",id) WHERE remaining>0;
CREATE TABLE "RepairOrder" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), number text NOT NULL UNIQUE, "storeId" uuid NOT NULL REFERENCES "Store",
  "customerId" uuid NOT NULL REFERENCES "Customer", "serialId" uuid REFERENCES "ProductSerialItem",
  device text NOT NULL, "deviceCode" text, problem text NOT NULL, status "RepairState" NOT NULL,
  "masterId" uuid REFERENCES "User", "estimateRub" numeric(16,2), "approvedRub" numeric(16,2), "finalRub" numeric(16,2),
  "approvedAt" timestamptz, "approvalIp" inet, "readyAt" timestamptz, "closedAt" timestamptz,
  "intakeChecklist" jsonb NOT NULL DEFAULT '{}', "issueChecklist" jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX repair_queue ON "RepairOrder"("storeId",status);
CREATE INDEX repair_customer ON "RepairOrder"("customerId");
CREATE INDEX repair_device_code ON "RepairOrder"("deviceCode");
CREATE TABLE "RepairLine" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "repairId" uuid NOT NULL REFERENCES "RepairOrder",
  "variantId" uuid REFERENCES "ModelVariant", "executorId" uuid REFERENCES "User", name text NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity>0), "priceRub" numeric(16,2) NOT NULL CHECK ("priceRub">=0)
);
CREATE TABLE "CustomerOrder" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), number text NOT NULL UNIQUE, "storeId" uuid NOT NULL REFERENCES "Store",
  "customerId" uuid REFERENCES "Customer", kind "OrderKind" NOT NULL, state "OrderState" NOT NULL
);
CREATE TABLE "OrderLine" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "orderId" uuid NOT NULL REFERENCES "CustomerOrder",
  "variantId" uuid NOT NULL REFERENCES "ModelVariant", "serialId" uuid,
  quantity numeric(14,3) NOT NULL CHECK(quantity>0), "priceRub" numeric(16,2) NOT NULL CHECK("priceRub">=0),
  FOREIGN KEY ("serialId","variantId") REFERENCES "ProductSerialItem"(id,"variantId"),
  CHECK ("serialId" IS NULL OR quantity=1)
);
CREATE TABLE "CashShift" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid NOT NULL REFERENCES "Store",
  "openedBy" uuid NOT NULL REFERENCES "User", "openedAt" timestamptz NOT NULL DEFAULT now(),
  "closedBy" uuid REFERENCES "User", "closedAt" timestamptz, "openingCash" numeric(16,2) NOT NULL DEFAULT 0,
  UNIQUE(id,"storeId"), CHECK (("closedBy" IS NULL)=("closedAt" IS NULL))
);
CREATE UNIQUE INDEX shift_open_store ON "CashShift"("storeId") WHERE "closedAt" IS NULL;
CREATE TABLE "Receipt" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "requestKey" uuid NOT NULL UNIQUE, "requestHash" text NOT NULL,
  "storeId" uuid NOT NULL REFERENCES "Store", "shiftId" uuid NOT NULL, number text NOT NULL,
  "cashierId" uuid NOT NULL REFERENCES "User", "customerId" uuid REFERENCES "Customer",
  kind "ReceiptKind" NOT NULL, state "DocState" NOT NULL DEFAULT 'DRAFT',
  total numeric(16,2) NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
  "reversesId" uuid REFERENCES "Receipt", reason text,
  FOREIGN KEY ("shiftId","storeId") REFERENCES "CashShift"(id,"storeId"), UNIQUE ("storeId",number),
  CHECK (kind='CHECKOUT' OR ("reversesId" IS NOT NULL AND nullif(trim(reason),'') IS NOT NULL))
);
CREATE INDEX customer_receipts ON "Receipt"("customerId","createdAt");
CREATE TABLE "TradeInChecklist" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "serialId" uuid NOT NULL REFERENCES "ProductSerialItem",
  "customerId" uuid NOT NULL REFERENCES "Customer", "inspectedBy" uuid NOT NULL REFERENCES "User",
  "accountRemoved" boolean NOT NULL, "deviceUnlocked" boolean NOT NULL, "diagnosticAnswers" jsonb NOT NULL,
  photos text[] NOT NULL DEFAULT '{}', "baseRub" numeric(16,2) NOT NULL CHECK ("baseRub">=0),
  deductions jsonb NOT NULL, "offerRub" numeric(16,2) NOT NULL CHECK ("offerRub">=0),
  "approvedBy" uuid REFERENCES "User", "signedDocumentRef" text
);
CREATE TABLE "ReceiptItem" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "receiptId" uuid NOT NULL REFERENCES "Receipt", position integer NOT NULL CHECK(position>0),
  kind "ReceiptLineKind" NOT NULL, name text NOT NULL, "executorId" uuid NOT NULL REFERENCES "User",
  "variantId" uuid REFERENCES "ModelVariant", "serialId" uuid, "repairId" uuid REFERENCES "RepairOrder",
  "orderId" uuid REFERENCES "CustomerOrder", "tradeInId" uuid REFERENCES "TradeInChecklist",
  quantity numeric(14,3) NOT NULL CHECK(quantity>0), "unitPriceRub" numeric(16,2) NOT NULL CHECK ("unitPriceRub">=0),
  "discountRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK("discountRub">=0),
  "prepaidRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK("prepaidRub">=0), "netRub" numeric(16,2) NOT NULL,
  "costRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK ("costRub">=0), comment text,
  "originalLineId" uuid REFERENCES "ReceiptItem", UNIQUE ("receiptId",position),
  FOREIGN KEY ("serialId","variantId") REFERENCES "ProductSerialItem"(id,"variantId"),
  CHECK ("serialId" IS NULL OR ("variantId" IS NOT NULL AND quantity=1)),
  CHECK (kind<>'TRADE_IN_BUYOUT' OR ("tradeInId" IS NOT NULL AND "netRub"<=0)),
  CHECK (kind<>'REPAIR_PAYOUT' OR "repairId" IS NOT NULL),
  CHECK (kind NOT IN ('PREORDER_COMPLETE','SITE_ORDER_COMPLETE') OR "orderId" IS NOT NULL)
);
CREATE TABLE "StockMovement" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "documentId" uuid NOT NULL REFERENCES "StockDocument",
  "warehouseId" uuid NOT NULL REFERENCES "SubWarehouse", "variantId" uuid NOT NULL REFERENCES "ModelVariant",
  "serialId" uuid, "batchId" uuid, "receiptLineId" uuid REFERENCES "ReceiptItem", "repairLineId" uuid REFERENCES "RepairLine",
  quantity numeric(14,3) NOT NULL CHECK (quantity<>0), "costRub" numeric(16,2) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(), FOREIGN KEY ("serialId","variantId") REFERENCES "ProductSerialItem"(id,"variantId"),
  FOREIGN KEY ("batchId","variantId") REFERENCES "BatchStock"(id,"variantId"),
  CHECK ("serialId" IS NULL OR ("batchId" IS NULL AND abs(quantity)=1))
);
CREATE INDEX movements_by_document ON "StockMovement"("documentId");
CREATE INDEX movements_by_variant ON "StockMovement"("variantId","warehouseId","createdAt");
CREATE TABLE "ConsumableLog" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "movementId" uuid NOT NULL UNIQUE REFERENCES "StockMovement",
  "receiptLineId" uuid REFERENCES "ReceiptItem", "repairLineId" uuid REFERENCES "RepairLine",
  "spoiled" boolean NOT NULL DEFAULT false, reason text, "userId" uuid NOT NULL REFERENCES "User",
  CHECK (NOT spoiled OR nullif(trim(reason),'') IS NOT NULL)
);
CREATE TABLE "Wallet" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid REFERENCES "Store", name text NOT NULL,
  kind "WalletKind" NOT NULL, currency "Currency" NOT NULL DEFAULT 'RUB', active boolean NOT NULL DEFAULT true
);
CREATE TABLE "PaymentSplit" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "receiptId" uuid NOT NULL REFERENCES "Receipt", method "PaymentMethod" NOT NULL,
  "walletId" uuid REFERENCES "Wallet", "amountRub" numeric(16,2) NOT NULL CHECK ("amountRub"<>0),
  "feeRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK ("feeRub" BETWEEN 0 AND abs("amountRub")), reference text
);
CREATE TABLE "FinancialTransaction" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind "LedgerKind" NOT NULL, "receiptId" uuid REFERENCES "Receipt",
  "documentId" uuid REFERENCES "StockDocument", "paymentId" uuid REFERENCES "PaymentSplit",
  "userId" uuid NOT NULL REFERENCES "User", "postedAt" timestamptz NOT NULL DEFAULT now(),
  "reversesId" uuid UNIQUE REFERENCES "FinancialTransaction", reason text, ip inet,
  CHECK (kind<>'STORNO' OR ("reversesId" IS NOT NULL AND nullif(trim(reason),'') IS NOT NULL))
);
CREATE TABLE "LedgerEntry" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "transactionId" uuid NOT NULL REFERENCES "FinancialTransaction",
  "walletId" uuid NOT NULL REFERENCES "Wallet", amount numeric(18,6) NOT NULL CHECK (amount<>0),
  "exchangeRate" numeric(18,8) NOT NULL CHECK ("exchangeRate">0), "amountRub" numeric(16,2) NOT NULL
);
CREATE INDEX wallet_ledger ON "LedgerEntry"("walletId","transactionId");
CREATE TABLE "Encashment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "sourceWalletId" uuid NOT NULL REFERENCES "Wallet",
  "targetWalletId" uuid NOT NULL REFERENCES "Wallet", "offeredBy" uuid NOT NULL REFERENCES "User",
  "confirmedBy" uuid REFERENCES "User", amount numeric(16,2) NOT NULL CHECK(amount>0),
  state "SettlementState" NOT NULL DEFAULT 'PENDING', "offeredAt" timestamptz NOT NULL DEFAULT now(), "confirmedAt" timestamptz,
  "transactionId" uuid UNIQUE REFERENCES "FinancialTransaction",
  CHECK ("sourceWalletId"<>"targetWalletId"), CHECK (state<>'CONFIRMED' OR
    ("confirmedBy" IS NOT NULL AND "confirmedBy"<>"offeredBy" AND "confirmedAt" IS NOT NULL AND "transactionId" IS NOT NULL))
);
CREATE TABLE "Stocktake" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "warehouseId" uuid NOT NULL REFERENCES "SubWarehouse",
  "startedBy" uuid NOT NULL REFERENCES "User", "startedAt" timestamptz NOT NULL DEFAULT now(),
  "closedBy" uuid REFERENCES "User", "closedAt" timestamptz, "documentId" uuid UNIQUE REFERENCES "StockDocument"
);
CREATE TABLE "StocktakeLine" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "stocktakeId" uuid NOT NULL REFERENCES "Stocktake",
  "variantId" uuid NOT NULL REFERENCES "ModelVariant", "serialId" uuid,
  expected numeric(14,3) NOT NULL CHECK (expected>=0), counted numeric(14,3) CHECK (counted>=0),
  FOREIGN KEY ("serialId","variantId") REFERENCES "ProductSerialItem"(id,"variantId"),
  CHECK ("serialId" IS NULL OR (expected IN (0,1) AND (counted IS NULL OR counted IN (0,1))))
);
CREATE UNIQUE INDEX count_serial ON "StocktakeLine"("stocktakeId","serialId") WHERE "serialId" IS NOT NULL;
CREATE UNIQUE INDEX count_batch ON "StocktakeLine"("stocktakeId","variantId") WHERE "serialId" IS NULL;
CREATE TABLE "AuditLog" (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "userId" uuid REFERENCES "User",
  "storeId" uuid REFERENCES "Store", "recordedAt" timestamptz NOT NULL DEFAULT clock_timestamp(), ip inet,
  entity text NOT NULL, "entityId" text NOT NULL, action text NOT NULL, reason text,
  "beforeData" jsonb, "afterData" jsonb, "requestId" uuid
);
CREATE INDEX audit_lookup ON "AuditLog"(entity,"entityId","recordedAt");
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is prohibited', TG_OP,TG_TABLE_NAME USING ERRCODE='55000';
END $$;
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['Receipt','ReceiptItem','PaymentSplit','StockDocument','StockMovement','BatchStock',
    'ProductSerialItem','TradeInChecklist','ConsumableLog','Stocktake','StocktakeLine','Encashment','FinancialTransaction','LedgerEntry','AuditLog'] LOOP
    EXECUTE format('CREATE TRIGGER forbid_delete BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',tbl);
    EXECUTE format('CREATE TRIGGER forbid_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',tbl);
  END LOOP;
  FOREACH tbl IN ARRAY ARRAY['AuditLog','StockMovement','FinancialTransaction','LedgerEntry','ConsumableLog'] LOOP
    EXECUTE format('CREATE TRIGGER forbid_update BEFORE UPDATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',tbl);
  END LOOP;
END $$;
-- После проведения допустима только отдельная корректировка с причиной. Блокировка
-- общего заголовка сериализует редактирование его строк с проведением документа.
CREATE FUNCTION guard_receipt_child() RETURNS trigger LANGUAGE plpgsql
SET search_path = icase_next, pg_catalog AS $$
DECLARE parent_state "DocState";
BEGIN
  IF TG_OP='UPDATE' AND NEW."receiptId"<>OLD."receiptId" THEN
    RAISE EXCEPTION 'Строку нельзя переносить между чеками';
  END IF;
  SELECT state INTO STRICT parent_state FROM "Receipt" WHERE id=NEW."receiptId" FOR UPDATE;
  IF parent_state<>'DRAFT' THEN RAISE EXCEPTION 'Чек уже проведён'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER receipt_line_guard BEFORE INSERT OR UPDATE ON "ReceiptItem"
FOR EACH ROW EXECUTE FUNCTION guard_receipt_child();
CREATE TRIGGER split_guard BEFORE INSERT OR UPDATE ON "PaymentSplit"
FOR EACH ROW EXECUTE FUNCTION guard_receipt_child();
CREATE FUNCTION guard_receipt() RETURNS trigger LANGUAGE plpgsql
SET search_path = icase_next, pg_catalog AS $$
DECLARE lines int; net numeric; paid numeric;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.state<>'DRAFT' THEN RAISE EXCEPTION 'Новый чек начинается с черновика'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.state<>'DRAFT' THEN RAISE EXCEPTION 'Для изменения проведённого чека нужно сторно'; END IF;
  IF NEW.state='REVERSED' THEN RAISE EXCEPTION 'Сторно оформляется отдельным документом'; END IF;
  IF NEW.state='POSTED' THEN
    SELECT count(*),coalesce(sum("netRub"),0) INTO lines,net FROM "ReceiptItem" WHERE "receiptId"=NEW.id;
    SELECT coalesce(sum("amountRub"),0) INTO paid FROM "PaymentSplit" WHERE "receiptId"=NEW.id;
    IF lines=0 OR net<>NEW.total OR net<>paid THEN RAISE EXCEPTION 'Позиции, сумма чека и оплаты должны сходиться до копейки'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER receipt_guard BEFORE INSERT OR UPDATE ON "Receipt" FOR EACH ROW EXECUTE FUNCTION guard_receipt();
CREATE FUNCTION workflow_luhn(v text) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT CASE WHEN v ~ '^[0-9]{15}$' THEN (
   SELECT sum(CASE WHEN i%2=0 THEN (digit*2)/10 + (digit*2)%10 ELSE digit END)%10=0
   FROM generate_series(1,15) i CROSS JOIN LATERAL (SELECT substring(v FROM i FOR 1)::int AS digit) d
 ) ELSE false END
$$;
ALTER TABLE "SerialIdentifier" ADD CONSTRAINT imei_checksum CHECK (kind='SERIAL' OR workflow_luhn(value));
CREATE INDEX receipt_executor ON "ReceiptItem"("executorId","receiptId");
CREATE INDEX order_in_store ON "CustomerOrder"("storeId",state);
CREATE INDEX serial_supplier ON "ProductSerialItem"("supplierId","receivedAt");
CREATE INDEX payment_receipt ON "PaymentSplit"("receiptId");
CREATE INDEX transaction_receipt ON "FinancialTransaction"("receiptId");
COMMIT;

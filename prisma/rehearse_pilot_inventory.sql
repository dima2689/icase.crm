-- Trial opening entries. Run only on an isolated copy with both schemas installed.
-- psql -XAt -v point=<legacy-point-uuid> -v actor=<active-legacy-owner-uuid> -f this-file
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = icase_next, pg_catalog, pg_temp;
\if :{?persist_trial}
DO $disposable$
BEGIN
  IF current_database() !~ '^icase_inventory_rehearsal_[a-zA-Z0-9]+

CREATE TEMP TABLE opening_point ON COMMIT DROP AS
SELECT p.id, p.name, p.cash_wh, p.service_wh, s.id AS actor, s.full_name
FROM public.points p CROSS JOIN public.staff s
WHERE p.id = :'point'::uuid AND p.is_active AND s.id = :'actor'::uuid
  AND s.is_active AND s.role IN ('owner', 'manager')
  AND (s.point_id IS NULL OR s.point_id = p.id);

CREATE TEMP TABLE opening_location ON COMMIT DROP AS
SELECT m.kind::"WarehouseKind" kind, w.id AS source_id
FROM opening_point p
CROSS JOIN LATERAL (VALUES ('SHOWROOM', p.cash_wh), ('SERVICE_PARTS', p.service_wh)) m(kind, warehouse)
JOIN public.warehouses w ON w.id = m.warehouse AND w.is_active
WHERE w.point_id = p.id;

CREATE TEMP TABLE opening_stock ON COMMIT DROP AS
SELECT l.kind, l.source_id, s.qty, p.id product, p.track_serial
FROM opening_location l JOIN public.stock s ON s.warehouse_id = l.source_id
JOIN public.products p ON p.id = s.product_id
WHERE s.qty > 0;

CREATE TEMP TABLE opening_units ON COMMIT DROP AS
SELECT u.*, l.kind,
  CASE coalesce(nullif(btrim(u.condition), ''), p.condition)
    WHEN 'Новый' THEN 'NEW' WHEN 'Б/у' THEN 'USED' WHEN 'Б/У' THEN 'USED'
    WHEN 'Open-Box' THEN 'OPEN_BOX' WHEN 'Open-box' THEN 'OPEN_BOX' WHEN 'Вскрыт' THEN 'OPEN_BOX'
  END::"ItemCondition" AS mapped_condition
FROM opening_location l JOIN public.units u ON u.warehouse_id = l.source_id
JOIN public.products p ON p.id = u.product_id
WHERE u.status IN ('in_stock', 'reserved', 'in_repair');

DO $verify$
BEGIN
  IF NOT EXISTS (SELECT FROM opening_point) OR NOT EXISTS (SELECT FROM opening_location WHERE kind = 'SHOWROOM')
     OR EXISTS (SELECT FROM opening_point WHERE service_wh IS NOT NULL AND NOT EXISTS (SELECT FROM opening_location WHERE kind = 'SERVICE_PARTS'))
     OR EXISTS (SELECT FROM opening_location GROUP BY source_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Проверьте владельца и назначения складов точки';
  END IF;
  IF EXISTS (SELECT FROM "Store" s JOIN opening_point p ON s.id = p.id OR s.name = p.name) THEN
    RAISE EXCEPTION 'Для репетиции нужна новая точка в целевой схеме';
  END IF;
  IF EXISTS (SELECT FROM opening_units WHERE status <> 'in_stock' OR mapped_condition IS NULL) THEN
    RAISE EXCEPTION 'Резерв, ремонт или неизвестное состояние экземпляра требуют отдельного переноса';
  END IF;
  IF EXISTS (
    SELECT FROM opening_stock s LEFT JOIN (SELECT kind, product_id, count(*) qty FROM opening_units GROUP BY kind, product_id) u
      ON u.kind = s.kind AND u.product_id = s.product WHERE (s.track_serial AND s.qty <> coalesce(u.qty, 0)) OR (NOT s.track_serial AND u.qty IS NOT NULL)
  ) OR EXISTS (SELECT FROM opening_units u WHERE NOT EXISTS (
    SELECT FROM opening_stock s WHERE s.kind = u.kind AND s.product = u.product_id AND s.track_serial
  )) THEN
    RAISE EXCEPTION 'Серийные экземпляры не совпадают с остатками исходной базы';
  END IF;
  IF EXISTS (SELECT FROM public.warehouses w JOIN opening_point p ON w.point_id = p.id
      WHERE NOT EXISTS (SELECT FROM opening_location l WHERE l.source_id = w.id)
        AND (EXISTS (SELECT FROM public.stock s WHERE s.warehouse_id = w.id AND s.qty > 0)
          OR EXISTS (SELECT FROM public.units u WHERE u.warehouse_id = w.id AND u.status IN ('in_stock', 'reserved', 'in_repair')))) THEN
    RAISE EXCEPTION 'У точки есть остатки на складах без назначения в целевой схеме';
  END IF;
  IF EXISTS (SELECT FROM opening_stock s JOIN public.products p ON p.id = s.product
    WHERE p.is_archived OR p.ownership <> 'own') THEN
    RAISE EXCEPTION 'Архивный или комиссионный остаток требует отдельного переноса';
  END IF;
  IF EXISTS (SELECT FROM opening_units u WHERE coalesce(nullif(btrim(u.imei),''),nullif(btrim(u.imei2),''),nullif(btrim(u.serial_no),'')) IS NULL) THEN
    RAISE EXCEPTION 'Отсутствует идентификатор серийного экземпляра';
  END IF;
END
$verify$;

INSERT INTO "Store"(id,name,"workflowUiEnabled") SELECT id,name,false FROM opening_point;
INSERT INTO "User"(id,name)
SELECT s.id,s.full_name FROM public.staff s CROSS JOIN opening_point p
WHERE s.is_active AND (s.point_id=p.id OR (s.point_id IS NULL AND s.role IN ('owner','manager')))
ON CONFLICT (id) DO NOTHING;

INSERT INTO "StoreRole"("userId","storeId",role)
SELECT s.id,p.id,upper(s.role::text)::"Role"
FROM public.staff s CROSS JOIN opening_point p
WHERE s.is_active AND (s.point_id=p.id OR (s.point_id IS NULL AND s.role IN ('owner','manager')));

WITH RECURSIVE category_path AS (
  SELECT id, name path FROM public.categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, parent.path || '/' || c.name FROM public.categories c JOIN category_path parent ON parent.id = c.parent_id
)
INSERT INTO "ProductModel"(id,name,brand,category,tracking)
SELECT p.id, p.name, p.brand, c.path, CASE WHEN p.track_serial THEN 'SERIALIZED' ELSE 'BATCH_FIFO' END::"Tracking"
FROM public.products p LEFT JOIN category_path c ON c.id = p.category_id
WHERE EXISTS (SELECT FROM opening_stock s WHERE s.product = p.id);

INSERT INTO "ModelVariant"(id,"modelId",name,sku,barcode,memory,color,attributes,"retailPrice","minStockThreshold")
SELECT p.id,p.id,p.name,p.sku,p.barcode,p.memory,p.color,p.attrs,p.price,p.min_qty FROM public.products p
WHERE EXISTS (SELECT FROM opening_stock s WHERE s.product = p.id);

CREATE TEMP TABLE opening_documents ON COMMIT DROP AS
SELECT gen_random_uuid() id, l.kind, w.id AS warehouse, p.id AS store, p.actor
FROM opening_location l CROSS JOIN opening_point p JOIN "SubWarehouse" w ON w."storeId" = p.id
WHERE w.kind = l.kind AND EXISTS (SELECT FROM opening_stock s WHERE s.kind = l.kind);

INSERT INTO "StockDocument"(id,"storeId",number,kind,state,"toId","createdBy","postedAt",reason)
SELECT id,store,'Начальный остаток ' || kind,'RECEIVE','POSTED',warehouse,actor,transaction_timestamp(),
       'Репетиция переноса. Для количественных товаров применяется средняя себестоимость из старого учёта.'
FROM opening_documents;

INSERT INTO "ProductSerialItem"(id,"variantId","warehouseId",state,condition,"batteryHealth",completeness,"purchasePriceRub","retailPriceRub","sourceAmount","exchangeRate","receivedAt")
SELECT u.id,u.product_id,d.warehouse,CASE u.mapped_condition WHEN 'USED' THEN 'IN_STOCK_USED' WHEN 'OPEN_BOX' THEN 'OPEN_BOX' ELSE 'IN_STOCK_NEW' END::"SerialState",
       u.mapped_condition,u.battery_health,CASE WHEN nullif(btrim(u.kit),'') IS NULL THEN '{}'::text[] ELSE ARRAY[u.kit] END,
       u.cost,u.price,u.cost,1,u.created_at
FROM opening_units u JOIN opening_documents d USING(kind);

INSERT INTO "SerialIdentifier"(value,"serialId",kind)
SELECT upper(btrim(x.value)),u.id,x.kind::"IdentifierKind"
FROM opening_units u CROSS JOIN LATERAL (VALUES ('IMEI',u.imei),('IMEI2',u.imei2),('SERIAL',u.serial_no)) x(kind,value)
WHERE nullif(btrim(x.value),'') IS NOT NULL;

WITH batches AS (
  INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
  SELECT p.id,d.warehouse,d.id,transaction_timestamp(),s.qty,s.qty,round(s.qty*p.cost,2),'RUB',1,p.cost,round(s.qty*p.cost,2)
  FROM opening_stock s JOIN opening_documents d USING(kind) JOIN public.products p ON p.id = s.product WHERE NOT s.track_serial
  RETURNING *
)
INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId",quantity,"costRub")
SELECT "receiveId","warehouseId","variantId",id,remaining,"lotCostRub" FROM batches;

INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub")
SELECT d.id,d.warehouse,u.product_id,u.id,1,u.cost FROM opening_units u JOIN opening_documents d USING(kind);

DO $reconcile$
BEGIN
  IF EXISTS (
    SELECT FROM opening_stock s FULL JOIN (
      SELECT d.kind,m."variantId" AS product,sum(m.quantity) qty
      FROM "StockMovement" m JOIN opening_documents d ON m."documentId" = d.id GROUP BY d.kind,m."variantId"
    ) n USING(kind,product) WHERE s.qty IS DISTINCT FROM n.qty
  ) OR EXISTS (
    SELECT FROM opening_units u LEFT JOIN "ProductSerialItem" n ON n.id = u.id
    WHERE n.id IS NULL OR (u.cost,u.price,u.battery_health) IS DISTINCT FROM (n."purchasePriceRub",n."retailPriceRub",n."batteryHealth")
  ) THEN
    RAISE EXCEPTION 'Начальные остатки не прошли сверку';
  END IF;
END
$reconcile$;

\if :{?with_finance}
DO $finance$
BEGIN
  IF (SELECT count(*) FROM public.pilot_finance) <> 1 OR EXISTS (
    SELECT FROM public.pilot_finance WHERE account_count <> 1 OR account_id IS NULL OR opening_rub IS NULL OR opening_rub < 0
  ) THEN
    RAISE EXCEPTION 'Для этой репетиции нужен один локальный счёт кассы и подтверждённый расчётный остаток';
  END IF;
  IF EXISTS (SELECT FROM public.pilot_finance WHERE nonzero_advances <> 0) THEN
    RAISE EXCEPTION 'Есть авансы с остатком. Перед начальным переносом нужно связать их с заказами и оплатой';
  END IF;
END
$finance$;
INSERT INTO "Wallet"(id,"storeId",name,kind,currency,"openingBalance")
SELECT f.account_id,p.id,f.account_name,'KKT_CASH','RUB',f.opening_rub
FROM public.pilot_finance f CROSS JOIN opening_point p;

DO $balance$
BEGIN
  IF EXISTS (
    SELECT FROM public.pilot_finance f LEFT JOIN "Wallet" w ON w.id=f.account_id
    WHERE w."openingBalance" IS DISTINCT FROM f.opening_rub OR EXISTS (
      SELECT FROM "LedgerEntry" l WHERE l."walletId"=w.id
    )
  ) THEN
    RAISE EXCEPTION 'Начальный остаток кассы не совпал или создал проводки';
  END IF;
END
$balance$;
CREATE TEMP TABLE opening_finance_result ON COMMIT DROP AS
SELECT jsonb_build_object('openingCashRub',opening_rub,'nonzeroAdvances',nonzero_advances,
  'sharedAccountsExcluded',shared_accounts,'financeMatched',true) extra FROM public.pilot_finance;
\else
CREATE TEMP TABLE opening_finance_result ON COMMIT DROP AS SELECT '{}'::jsonb extra;
\endif

\if :{?persist_trial}
\set rollback_trial false
\else
\set rollback_trial true
\endif
SELECT jsonb_build_object('point',p.id,'inventoryMatched',true,
  'quantity',coalesce((SELECT sum(qty) FROM opening_stock),0),
  'serialItems',(SELECT count(*) FROM opening_units),
  'openingDocuments',(SELECT count(*) FROM opening_documents),
  'rolledBack',:'rollback_trial'::boolean) || f.extra FROM opening_point p CROSS JOIN opening_finance_result f;
\if :{?persist_trial}
COMMIT;
\else
ROLLBACK;
\endif
 THEN
    RAISE EXCEPTION 'Запись репетиции разрешена только во временную базу';
  END IF;
END
$disposable$;
\endif

CREATE TEMP TABLE opening_point ON COMMIT DROP AS
SELECT p.id, p.name, p.cash_wh, p.service_wh, s.id AS actor, s.full_name
FROM public.points p CROSS JOIN public.staff s
WHERE p.id = :'point'::uuid AND p.is_active AND s.id = :'actor'::uuid
  AND s.is_active AND s.role IN ('owner', 'manager')
  AND (s.point_id IS NULL OR s.point_id = p.id);

CREATE TEMP TABLE opening_location ON COMMIT DROP AS
SELECT m.kind::"WarehouseKind" kind, w.id AS source_id
FROM opening_point p
CROSS JOIN LATERAL (VALUES ('SHOWROOM', p.cash_wh), ('SERVICE_PARTS', p.service_wh)) m(kind, warehouse)
JOIN public.warehouses w ON w.id = m.warehouse AND w.is_active
WHERE w.point_id = p.id;

CREATE TEMP TABLE opening_stock ON COMMIT DROP AS
SELECT l.kind, l.source_id, s.qty, p.id product, p.track_serial
FROM opening_location l JOIN public.stock s ON s.warehouse_id = l.source_id
JOIN public.products p ON p.id = s.product_id
WHERE s.qty > 0;

CREATE TEMP TABLE opening_units ON COMMIT DROP AS
SELECT u.*, l.kind,
  CASE coalesce(nullif(btrim(u.condition), ''), p.condition)
    WHEN 'Новый' THEN 'NEW' WHEN 'Б/у' THEN 'USED' WHEN 'Б/У' THEN 'USED'
    WHEN 'Open-Box' THEN 'OPEN_BOX' WHEN 'Open-box' THEN 'OPEN_BOX' WHEN 'Вскрыт' THEN 'OPEN_BOX'
  END::"ItemCondition" AS mapped_condition
FROM opening_location l JOIN public.units u ON u.warehouse_id = l.source_id
JOIN public.products p ON p.id = u.product_id
WHERE u.status IN ('in_stock', 'reserved', 'in_repair');

DO $verify$
BEGIN
  IF NOT EXISTS (SELECT FROM opening_point) OR NOT EXISTS (SELECT FROM opening_location WHERE kind = 'SHOWROOM')
     OR EXISTS (SELECT FROM opening_point WHERE service_wh IS NOT NULL AND NOT EXISTS (SELECT FROM opening_location WHERE kind = 'SERVICE_PARTS'))
     OR EXISTS (SELECT FROM opening_location GROUP BY source_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Проверьте владельца и назначения складов точки';
  END IF;
  IF EXISTS (SELECT FROM "Store" s JOIN opening_point p ON s.id = p.id OR s.name = p.name) THEN
    RAISE EXCEPTION 'Для репетиции нужна новая точка в целевой схеме';
  END IF;
  IF EXISTS (SELECT FROM opening_units WHERE status <> 'in_stock' OR mapped_condition IS NULL) THEN
    RAISE EXCEPTION 'Резерв, ремонт или неизвестное состояние экземпляра требуют отдельного переноса';
  END IF;
  IF EXISTS (
    SELECT FROM opening_stock s LEFT JOIN (SELECT kind, product_id, count(*) qty FROM opening_units GROUP BY kind, product_id) u
      ON u.kind = s.kind AND u.product_id = s.product WHERE (s.track_serial AND s.qty <> coalesce(u.qty, 0)) OR (NOT s.track_serial AND u.qty IS NOT NULL)
  ) OR EXISTS (SELECT FROM opening_units u WHERE NOT EXISTS (
    SELECT FROM opening_stock s WHERE s.kind = u.kind AND s.product = u.product_id AND s.track_serial
  )) THEN
    RAISE EXCEPTION 'Серийные экземпляры не совпадают с остатками исходной базы';
  END IF;
  IF EXISTS (SELECT FROM public.warehouses w JOIN opening_point p ON w.point_id = p.id
      WHERE NOT EXISTS (SELECT FROM opening_location l WHERE l.source_id = w.id)
        AND (EXISTS (SELECT FROM public.stock s WHERE s.warehouse_id = w.id AND s.qty > 0)
          OR EXISTS (SELECT FROM public.units u WHERE u.warehouse_id = w.id AND u.status IN ('in_stock', 'reserved', 'in_repair')))) THEN
    RAISE EXCEPTION 'У точки есть остатки на складах без назначения в целевой схеме';
  END IF;
  IF EXISTS (SELECT FROM opening_stock s JOIN public.products p ON p.id = s.product
    WHERE p.is_archived OR p.ownership <> 'own') THEN
    RAISE EXCEPTION 'Архивный или комиссионный остаток требует отдельного переноса';
  END IF;
  IF EXISTS (SELECT FROM opening_units u WHERE coalesce(nullif(btrim(u.imei),''),nullif(btrim(u.imei2),''),nullif(btrim(u.serial_no),'')) IS NULL) THEN
    RAISE EXCEPTION 'Отсутствует идентификатор серийного экземпляра';
  END IF;
END
$verify$;

INSERT INTO "Store"(id,name,"workflowUiEnabled") SELECT id,name,false FROM opening_point;
INSERT INTO "User"(id,name) SELECT actor,full_name FROM opening_point ON CONFLICT (id) DO NOTHING;

WITH RECURSIVE category_path AS (
  SELECT id, name path FROM public.categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, parent.path || '/' || c.name FROM public.categories c JOIN category_path parent ON parent.id = c.parent_id
)
INSERT INTO "ProductModel"(id,name,brand,category,tracking)
SELECT p.id, p.name, p.brand, c.path, CASE WHEN p.track_serial THEN 'SERIALIZED' ELSE 'BATCH_FIFO' END::"Tracking"
FROM public.products p LEFT JOIN category_path c ON c.id = p.category_id
WHERE EXISTS (SELECT FROM opening_stock s WHERE s.product = p.id);

INSERT INTO "ModelVariant"(id,"modelId",name,sku,barcode,memory,color,attributes,"retailPrice","minStockThreshold")
SELECT p.id,p.id,p.name,p.sku,p.barcode,p.memory,p.color,p.attrs,p.price,p.min_qty FROM public.products p
WHERE EXISTS (SELECT FROM opening_stock s WHERE s.product = p.id);

CREATE TEMP TABLE opening_documents ON COMMIT DROP AS
SELECT gen_random_uuid() id, l.kind, w.id AS warehouse, p.id AS store, p.actor
FROM opening_location l CROSS JOIN opening_point p JOIN "SubWarehouse" w ON w."storeId" = p.id
WHERE w.kind = l.kind AND EXISTS (SELECT FROM opening_stock s WHERE s.kind = l.kind);

INSERT INTO "StockDocument"(id,"storeId",number,kind,state,"toId","createdBy","postedAt",reason)
SELECT id,store,'Начальный остаток ' || kind,'RECEIVE','POSTED',warehouse,actor,transaction_timestamp(),
       'Репетиция переноса. Для количественных товаров применяется средняя себестоимость из старого учёта.'
FROM opening_documents;

INSERT INTO "ProductSerialItem"(id,"variantId","warehouseId",state,condition,"batteryHealth",completeness,"purchasePriceRub","retailPriceRub","sourceAmount","exchangeRate","receivedAt")
SELECT u.id,u.product_id,d.warehouse,CASE u.mapped_condition WHEN 'USED' THEN 'IN_STOCK_USED' WHEN 'OPEN_BOX' THEN 'OPEN_BOX' ELSE 'IN_STOCK_NEW' END::"SerialState",
       u.mapped_condition,u.battery_health,CASE WHEN nullif(btrim(u.kit),'') IS NULL THEN '{}'::text[] ELSE ARRAY[u.kit] END,
       u.cost,u.price,u.cost,1,u.created_at
FROM opening_units u JOIN opening_documents d USING(kind);

INSERT INTO "SerialIdentifier"(value,"serialId",kind)
SELECT upper(btrim(x.value)),u.id,x.kind::"IdentifierKind"
FROM opening_units u CROSS JOIN LATERAL (VALUES ('IMEI',u.imei),('IMEI2',u.imei2),('SERIAL',u.serial_no)) x(kind,value)
WHERE nullif(btrim(x.value),'') IS NOT NULL;

WITH batches AS (
  INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
  SELECT p.id,d.warehouse,d.id,transaction_timestamp(),s.qty,s.qty,round(s.qty*p.cost,2),'RUB',1,p.cost,round(s.qty*p.cost,2)
  FROM opening_stock s JOIN opening_documents d USING(kind) JOIN public.products p ON p.id = s.product WHERE NOT s.track_serial
  RETURNING *
)
INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId",quantity,"costRub")
SELECT "receiveId","warehouseId","variantId",id,remaining,"lotCostRub" FROM batches;

INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub")
SELECT d.id,d.warehouse,u.product_id,u.id,1,u.cost FROM opening_units u JOIN opening_documents d USING(kind);

DO $reconcile$
BEGIN
  IF EXISTS (
    SELECT FROM opening_stock s FULL JOIN (
      SELECT d.kind,m."variantId" AS product,sum(m.quantity) qty
      FROM "StockMovement" m JOIN opening_documents d ON m."documentId" = d.id GROUP BY d.kind,m."variantId"
    ) n USING(kind,product) WHERE s.qty IS DISTINCT FROM n.qty
  ) OR EXISTS (
    SELECT FROM opening_units u LEFT JOIN "ProductSerialItem" n ON n.id = u.id
    WHERE n.id IS NULL OR (u.cost,u.price,u.battery_health) IS DISTINCT FROM (n."purchasePriceRub",n."retailPriceRub",n."batteryHealth")
  ) THEN
    RAISE EXCEPTION 'Начальные остатки не прошли сверку';
  END IF;
END
$reconcile$;

\if :{?with_finance}
DO $finance$
BEGIN
  IF (SELECT count(*) FROM public.pilot_finance) <> 1 OR EXISTS (
    SELECT FROM public.pilot_finance WHERE account_count <> 1 OR account_id IS NULL OR opening_rub IS NULL OR opening_rub < 0
  ) THEN
    RAISE EXCEPTION 'Для этой репетиции нужен один локальный счёт кассы и подтверждённый расчётный остаток';
  END IF;
  IF EXISTS (SELECT FROM public.pilot_finance WHERE nonzero_advances <> 0) THEN
    RAISE EXCEPTION 'Есть авансы с остатком. Перед начальным переносом нужно связать их с заказами и оплатой';
  END IF;
END
$finance$;
INSERT INTO "Wallet"(id,"storeId",name,kind,currency,"openingBalance")
SELECT f.account_id,p.id,f.account_name,'KKT_CASH','RUB',f.opening_rub
FROM public.pilot_finance f CROSS JOIN opening_point p;

DO $balance$
BEGIN
  IF EXISTS (
    SELECT FROM public.pilot_finance f LEFT JOIN "Wallet" w ON w.id=f.account_id
    WHERE w."openingBalance" IS DISTINCT FROM f.opening_rub OR EXISTS (
      SELECT FROM "LedgerEntry" l WHERE l."walletId"=w.id
    )
  ) THEN
    RAISE EXCEPTION 'Начальный остаток кассы не совпал или создал проводки';
  END IF;
END
$balance$;
CREATE TEMP TABLE opening_finance_result ON COMMIT DROP AS
SELECT jsonb_build_object('openingCashRub',opening_rub,'nonzeroAdvances',nonzero_advances,
  'sharedAccountsExcluded',shared_accounts,'financeMatched',true) extra FROM public.pilot_finance;
\else
CREATE TEMP TABLE opening_finance_result ON COMMIT DROP AS SELECT '{}'::jsonb extra;
\endif

SELECT jsonb_build_object('point',p.id,'inventoryMatched',true,
  'quantity',coalesce((SELECT sum(qty) FROM opening_stock),0),
  'serialItems',(SELECT count(*) FROM opening_units),
  'openingDocuments',(SELECT count(*) FROM opening_documents),
  'rolledBack',true) || f.extra FROM opening_point p CROSS JOIN opening_finance_result f;
ROLLBACK;

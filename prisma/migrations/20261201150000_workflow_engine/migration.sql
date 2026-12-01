BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "WorkflowRequest" (
  id uuid PRIMARY KEY, "storeId" uuid NOT NULL REFERENCES "Store", "userId" uuid NOT NULL REFERENCES "User",
  action text NOT NULL, digest text NOT NULL, result jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "WorkflowTask" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid NOT NULL REFERENCES "Store",
  key text NOT NULL, title text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', "closedAt" timestamptz,
  UNIQUE("storeId",key)
);
CREATE TABLE "WorkflowApproval" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid NOT NULL REFERENCES "Store", "approvedBy" uuid NOT NULL REFERENCES "User",
  purpose text NOT NULL, digest text NOT NULL, "expiresAt" timestamptz NOT NULL, "usedAt" timestamptz
);
CREATE TABLE "SerialReservation" (
  "serialId" uuid PRIMARY KEY REFERENCES "ProductSerialItem", "storeId" uuid NOT NULL REFERENCES "Store",
  "orderId" uuid NOT NULL REFERENCES "CustomerOrder", "customerId" uuid NOT NULL REFERENCES "Customer",
  "reservedBy" uuid NOT NULL REFERENCES "User", "previousState" "SerialState" NOT NULL, "expiresAt" timestamptz NOT NULL
);
CREATE INDEX reservation_expiry ON "SerialReservation"("expiresAt");
CREATE TABLE "OrderBatchHold" (
 "orderLineId" uuid PRIMARY KEY REFERENCES "OrderLine", "warehouseId" uuid NOT NULL REFERENCES "SubWarehouse", "variantId" uuid NOT NULL REFERENCES "ModelVariant",
 quantity numeric(14,3) NOT NULL CHECK(quantity>0), "expiresAt" timestamptz NOT NULL
);
CREATE INDEX batch_hold_queue ON "OrderBatchHold"("warehouseId","variantId","expiresAt");
CREATE TABLE "Advance" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "orderId" uuid REFERENCES "CustomerOrder", "repairId" uuid REFERENCES "RepairOrder",
  "amountRub" numeric(16,2) NOT NULL CHECK("amountRub">0), "paymentId" uuid NOT NULL UNIQUE REFERENCES "PaymentSplit",
  "usedBy" uuid REFERENCES "Receipt", CHECK(num_nonnulls("orderId","repairId")=1)
);
CREATE TABLE "BonusEntry" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "customerId" uuid NOT NULL REFERENCES "Customer", "receiptId" uuid REFERENCES "Receipt",
  amount numeric(16,2) NOT NULL CHECK(amount<>0), reason text NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bonus_by_customer ON "BonusEntry"("customerId");
CREATE TABLE "CustomerDebtEntry" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "customerId" uuid NOT NULL REFERENCES "Customer",
 "paymentId" uuid NOT NULL UNIQUE REFERENCES "PaymentSplit", "amountRub" numeric(16,2) NOT NULL CHECK("amountRub"<>0)
);
CREATE TABLE "BonusExcludedPhone" (phone varchar(12) PRIMARY KEY CHECK(phone ~ '^\+7[0-9]{10}$'));
CREATE TABLE "WorkflowEvidence" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "storeId" uuid NOT NULL REFERENCES "Store", "customerId" uuid NOT NULL REFERENCES "Customer",
  kind text NOT NULL CHECK(kind IN ('front','back','left','right','opening','contract','return_statement')),
  "objectKey" text NOT NULL UNIQUE CHECK(length(trim("objectKey"))>0), "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX trade_in_signed_contract ON "TradeInChecklist"("signedDocumentRef") WHERE "signedDocumentRef" IS NOT NULL;
CREATE TABLE "TradeInTariff" (
  "storeId" uuid NOT NULL REFERENCES "Store","variantId" uuid NOT NULL REFERENCES "ModelVariant",
  "baseRub" numeric(16,2) NOT NULL CHECK("baseRub">=0), deductions jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY("storeId","variantId"), CHECK(jsonb_typeof(deductions)='object')
);
CREATE TABLE "ConsumableRecipe" (
  "serviceVariantId" uuid PRIMARY KEY REFERENCES "ModelVariant", "materialVariantId" uuid NOT NULL REFERENCES "ModelVariant",
  quantity numeric(14,3) NOT NULL CHECK(quantity>0), CHECK("serviceVariantId"<>"materialVariantId")
);
ALTER TABLE "Store" ADD COLUMN "discountLimitPct" numeric(5,2) NOT NULL DEFAULT 10 CHECK("discountLimitPct" BETWEEN 0 AND 100),
  ADD COLUMN "adapterVariantId" uuid REFERENCES "ModelVariant";
ALTER TABLE "BatchStock" ADD COLUMN "lotCostRub" numeric(16,2);
UPDATE "BatchStock" SET "lotCostRub"=round("receivedQty"*"unitCostRub",2);
ALTER TABLE "BatchStock" ALTER COLUMN "lotCostRub" SET NOT NULL;
ALTER TABLE "Wallet" ADD COLUMN "openingBalance" numeric(18,6) NOT NULL DEFAULT 0,
  ADD COLUMN "feeBps" int NOT NULL DEFAULT 0 CHECK("feeBps" BETWEEN 0 AND 10000);
ALTER TABLE "FinancialTransaction" ADD COLUMN "amountRub" numeric(16,2) NOT NULL DEFAULT 0;
ALTER TABLE "RepairOrder" ADD COLUMN internal boolean NOT NULL DEFAULT false, ADD COLUMN "capitalizedAt" timestamptz;
ALTER TABLE "RepairLine" ADD COLUMN "costRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK("costRub">=0);
ALTER TABLE "StockDocument" ADD COLUMN "shiftId" uuid REFERENCES "CashShift";
CREATE INDEX advance_order_unused ON "Advance"("orderId") WHERE "usedBy" IS NULL;
CREATE INDEX advance_repair_unused ON "Advance"("repairId") WHERE "usedBy" IS NULL;
CREATE INDEX receipt_refund_line ON "ReceiptItem"("originalLineId");
CREATE INDEX store_receipt_time ON "Receipt"("storeId","createdAt");
CREATE SEQUENCE workflow_document_number;
CREATE FUNCTION wf_number(prefix text) RETURNS text LANGUAGE sql VOLATILE SET search_path=icase_next,pg_catalog AS $$
 SELECT prefix||'-'||nextval('workflow_document_number')
$$;

-- Только серверный шлюз предъявляет проверенные JWT claims. Субъект никогда не берётся из тела запроса.
CREATE FUNCTION wf_actor() RETURNS uuid LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub',
                 nullif(current_setting('request.jwt.claim.sub',true),''))::uuid
$$;
CREATE FUNCTION wf_task(store_id uuid, task_key text, title text, detail jsonb DEFAULT '{}') RETURNS void
LANGUAGE sql SET search_path=icase_next,pg_catalog AS $$
 INSERT INTO "WorkflowTask"("storeId",key,title,detail) VALUES($1,$2,$3,$4)
 ON CONFLICT ("storeId",key) DO UPDATE SET title=excluded.title,detail=excluded.detail,"closedAt"=null
$$;
CREATE FUNCTION wf_audit(store_id uuid, entity text, entity_id uuid, action text, reason text, old_data jsonb, new_data jsonb)
RETURNS void LANGUAGE sql SET search_path=icase_next,pg_catalog AS $$
 INSERT INTO "AuditLog"("storeId","userId",entity,"entityId",action,reason,ip,"beforeData","afterData","requestId")
 VALUES($1,wf_actor(),$2,$3::text,$4,$5,inet_client_addr(),$6,$7,nullif(current_setting('icase.workflow_request',true),'')::uuid)
$$;
CREATE FUNCTION wf_digest(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(p::text,'UTF8')),'hex')
$$;
CREATE FUNCTION wf_approval(store_id uuid,purpose text,p jsonb) RETURNS void LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
BEGIN
 UPDATE "WorkflowApproval" a SET "usedAt"=now()
 WHERE a.id=(p->>'approvalId')::uuid AND a."storeId"=store_id AND a.purpose=$2
   AND a."approvedBy"<>wf_actor() AND a.digest=wf_digest(p-'approvalId') AND a."usedAt" IS NULL AND a."expiresAt">clock_timestamp()
   AND EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
       WHERE sr."userId"=a."approvedBy" AND sr."storeId"=store_id AND sr.role IN ('MANAGER','OWNER'));
 IF NOT FOUND THEN RAISE EXCEPTION 'Требуется действующее согласование для этой операции'; END IF;
END $$;
CREATE FUNCTION wf_identifier(code text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT upper(trim(code))$$;
CREATE FUNCTION wf_wh(store_id uuid,kind "WarehouseKind") RETURNS uuid LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 SELECT id FROM "SubWarehouse" w WHERE w."storeId"=$1 AND w.kind=$2
$$;
CREATE FUNCTION wf_lock_variant(wh uuid,v uuid) RETURNS void LANGUAGE sql AS $$
 SELECT pg_advisory_xact_lock(hashtextextended(wh::text||v::text,127))
$$;
-- Блокируем FIFO-очередь для пары товар/склад. Стоимость каждой части — разница округлённых
-- накопленных сумм, поэтому последнее списание полностью погашает копейки партии.
CREATE FUNCTION wf_fifo(doc uuid, wh uuid,v uuid,qty numeric,receipt_line uuid DEFAULT null,repair_line uuid DEFAULT null)
RETURNS numeric LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE b "BatchStock"; need numeric:=qty; take numeric; cost numeric; total numeric:=0;
BEGIN
 IF qty IS NULL OR qty<=0 OR qty<>round(qty,3) THEN RAISE EXCEPTION 'Неверное количество списания'; END IF;
 PERFORM wf_lock_variant(wh,v);
 IF (SELECT coalesce(sum(remaining),0) FROM "BatchStock" WHERE "warehouseId"=wh AND "variantId"=v)-
    (SELECT coalesce(sum(quantity),0) FROM "OrderBatchHold" WHERE "warehouseId"=wh AND "variantId"=v AND "expiresAt">clock_timestamp())<qty THEN RAISE EXCEPTION 'Недостаточно свободного товара для списания FIFO'; END IF;
 FOR b IN SELECT * FROM "BatchStock" WHERE "warehouseId"=wh AND "variantId"=v AND remaining>0 ORDER BY "receivedAt",id FOR UPDATE LOOP
  take:=least(need,b.remaining);
  cost:=round(b."lotCostRub"*b.remaining/b."receivedQty",2)-round(b."lotCostRub"*(b.remaining-take)/b."receivedQty",2);
  UPDATE "BatchStock" SET remaining=remaining-take WHERE id=b.id;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId","receiptLineId","repairLineId",quantity,"costRub")
   VALUES(doc,wh,v,b.id,receipt_line,repair_line,-take,-cost);
  total:=total+cost; need:=need-take; EXIT WHEN need=0;
 END LOOP;
 IF need<>0 THEN RAISE EXCEPTION 'Недостаточно товара для списания FIFO'; END IF;
 RETURN total;
END $$;

CREATE TABLE "SerialTransition" ("fromState" "SerialState" NOT NULL,"toState" "SerialState" NOT NULL,PRIMARY KEY("fromState","toState"));
INSERT INTO "SerialTransition" VALUES
 ('ORDERED','IN_TRANSIT'),('IN_TRANSIT','IN_STOCK_NEW'),('IN_TRANSIT','IN_STOCK_USED'),('IN_STOCK_NEW','OPEN_BOX'),
 ('IN_STOCK_NEW','RESERVED'),('OPEN_BOX','RESERVED'),('IN_STOCK_USED','RESERVED'),
 ('RESERVED','IN_STOCK_NEW'),('RESERVED','OPEN_BOX'),('RESERVED','IN_STOCK_USED'),
 ('IN_STOCK_NEW','SOLD'),('IN_STOCK_USED','SOLD'),('OPEN_BOX','SOLD'),('RESERVED','SOLD'),
 ('SOLD','RETURNED'),('RETURNED','QUARANTINE'),('TRADE_IN_BOUGHT','QUARANTINE'),('QUARANTINE','REFURBISHING'),
 ('REFURBISHING','IN_STOCK_USED'),('REFURBISHING','DONOR_SCRAP'),('IN_STOCK_NEW','DEFECTIVE'),('OPEN_BOX','DEFECTIVE'),
 ('IN_STOCK_USED','DEFECTIVE'),('DEFECTIVE','RETURNED_TO_SUPPLIER'),('DEFECTIVE','WRITTEN_OFF'),('IN_STOCK_USED','IN_TRANSIT'),
 ('IN_STOCK_NEW','IN_TRANSIT'),('OPEN_BOX','IN_TRANSIT');
CREATE TABLE "RepairTransition" ("fromState" "RepairState" NOT NULL,"toState" "RepairState" NOT NULL,PRIMARY KEY("fromState","toState"));
INSERT INTO "RepairTransition" VALUES ('ACCEPTED','DIAGNOSTICS'),('DIAGNOSTICS','AWAITING_APPROVAL'),('DIAGNOSTICS','AWAITING_PARTS'),
 ('DIAGNOSTICS','IN_PROGRESS'),('AWAITING_APPROVAL','IN_PROGRESS'),('AWAITING_APPROVAL','AWAITING_PARTS'),('IN_PROGRESS','AWAITING_PARTS'),
 ('AWAITING_PARTS','IN_PROGRESS'),('IN_PROGRESS','READY_FOR_PICKUP'),('READY_FOR_PICKUP','IN_PROGRESS'),('READY_FOR_PICKUP','DELIVERED'),
 ('ACCEPTED','CANCELLED_WITHOUT_REPAIR'),('DIAGNOSTICS','CANCELLED_WITHOUT_REPAIR'),('AWAITING_APPROVAL','CANCELLED_WITHOUT_REPAIR'),
 ('AWAITING_PARTS','CANCELLED_WITHOUT_REPAIR'),('IN_PROGRESS','CANCELLED_WITHOUT_REPAIR');
CREATE FUNCTION wf_direct_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF coalesce(current_setting('icase.transition',true),'')<>NEW.id::text THEN RAISE EXCEPTION 'Используйте операцию перехода статуса'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER serial_state_guard BEFORE UPDATE OF state ON "ProductSerialItem"
 FOR EACH ROW WHEN(NEW.state<>OLD.state) EXECUTE FUNCTION wf_direct_guard();
CREATE TRIGGER repair_state_guard BEFORE UPDATE OF status ON "RepairOrder"
 FOR EACH ROW WHEN(NEW.status<>OLD.status) EXECUTE FUNCTION wf_direct_guard();
CREATE TABLE "SerialTransfer" (
 "serialId" uuid PRIMARY KEY REFERENCES "ProductSerialItem", "documentId" uuid NOT NULL UNIQUE REFERENCES "StockDocument",
 "sourceStoreId" uuid NOT NULL REFERENCES "Store", "targetStoreId" uuid NOT NULL REFERENCES "Store",
 "previousState" "SerialState" NOT NULL, CHECK ("sourceStoreId"<>"targetStoreId")
);
INSERT INTO "SerialTransition" VALUES('IN_TRANSIT','OPEN_BOX');
CREATE FUNCTION wf_move_serial(store_id uuid, unit_id uuid, target "SerialState", target_wh uuid, reason text)
RETURNS void LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE u "ProductSerialItem";
BEGIN
 SELECT * INTO STRICT u FROM "ProductSerialItem" WHERE id=unit_id FOR UPDATE;
 IF NOT EXISTS(SELECT FROM "SerialTransition" WHERE "fromState"=u.state AND "toState"=target)
   THEN RAISE EXCEPTION 'Недопустимый переход устройства % → %',u.state,target; END IF;
 PERFORM set_config('icase.transition',u.id::text,true);
 UPDATE "ProductSerialItem" SET state=target,"warehouseId"=target_wh,
  condition=CASE target WHEN 'OPEN_BOX' THEN 'OPEN_BOX'::"ItemCondition" WHEN 'IN_STOCK_USED' THEN 'USED'::"ItemCondition" ELSE condition END WHERE id=u.id;
 PERFORM set_config('icase.transition','',true);
 PERFORM wf_audit(store_id,'ProductSerialItem',u.id,'TRANSITION',reason,jsonb_build_object('state',u.state,'warehouse',u."warehouseId"),jsonb_build_object('state',target,'warehouse',target_wh));
END $$;
CREATE FUNCTION wf_move_repair(store_id uuid, repair_id uuid, target "RepairState",reason text) RETURNS void
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE r "RepairOrder";
BEGIN
 SELECT * INTO STRICT r FROM "RepairOrder" WHERE id=repair_id AND "storeId"=store_id FOR UPDATE;
 IF NOT EXISTS(SELECT FROM "RepairTransition" WHERE "fromState"=r.status AND "toState"=target)
    THEN RAISE EXCEPTION 'Недопустимый переход ремонта % → %',r.status,target; END IF;
 PERFORM set_config('icase.transition',r.id::text,true);
 UPDATE "RepairOrder" SET status=target,"readyAt"=CASE WHEN target='READY_FOR_PICKUP' THEN now() ELSE "readyAt" END,
  "closedAt"=CASE WHEN target IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR') THEN now() ELSE "closedAt" END WHERE id=r.id;
 PERFORM set_config('icase.transition','',true);
 IF target='READY_FOR_PICKUP' AND NOT r.internal THEN PERFORM wf_task(store_id,'call-'||r.id,'Позвонить клиенту: готов ремонт '||r.number);
 ELSE UPDATE "WorkflowTask" SET "closedAt"=now() WHERE "storeId"=store_id AND key='call-'||r.id AND "closedAt" IS NULL; END IF;
 PERFORM wf_audit(store_id,'RepairOrder',r.id,'TRANSITION',reason,to_jsonb(r.status),to_jsonb(target));
END $$;
CREATE FUNCTION wf_release_expired(u uuid) RETURNS void LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE h "SerialReservation";
BEGIN
 PERFORM 1 FROM "ProductSerialItem" WHERE id=u FOR UPDATE;
 SELECT * INTO h FROM "SerialReservation" WHERE "serialId"=u FOR UPDATE;
 IF FOUND AND h."expiresAt"<=clock_timestamp() THEN
  PERFORM wf_move_serial(h."storeId",u,h."previousState",wf_wh(h."storeId",'SHOWROOM'),'Истёк срок резерва');
  DELETE FROM "SerialReservation" WHERE "serialId"=u;
 END IF;
END $$;
CREATE FUNCTION wf_reserve(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE o "CustomerOrder"; u "ProductSerialItem"; expiry timestamptz; paid boolean; source_store uuid;
BEGIN
 SELECT * INTO STRICT o FROM "CustomerOrder" WHERE id=(p->>'orderId')::uuid FOR UPDATE;
 IF o.state NOT IN ('WAITING','RESERVED','READY') OR o."customerId" IS NULL THEN RAISE EXCEPTION 'Заказ закрыт или отсутствует клиент'; END IF;
 IF o."storeId"<>store_id THEN RAISE EXCEPTION 'Заказ оформлен другой точкой'; END IF;
 SELECT i.* INTO STRICT u FROM "ProductSerialItem" i JOIN "SerialIdentifier" c ON c."serialId"=i.id WHERE c.value=wf_identifier(p->>'code') FOR UPDATE OF i;
 PERFORM wf_release_expired(u.id);
 SELECT * INTO u FROM "ProductSerialItem" WHERE id=u.id;
 SELECT w."storeId" INTO source_store FROM "SubWarehouse" w JOIN "Store" s ON s.id=w."storeId" AND s.active WHERE w.id=u."warehouseId" AND w.kind='SHOWROOM';
 IF source_store IS NULL OR u.state NOT IN ('IN_STOCK_NEW','OPEN_BOX','IN_STOCK_USED') THEN RAISE EXCEPTION 'Экземпляр недоступен для резерва'; END IF;
 IF NOT EXISTS(SELECT FROM "OrderLine" WHERE "orderId"=o.id AND "serialId"=u.id) THEN RAISE EXCEPTION 'Устройство не входит в заказ'; END IF;
 SELECT EXISTS(SELECT FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL) INTO paid;
 expiry:=clock_timestamp()+CASE WHEN paid THEN interval '2 hours' ELSE interval '15 minutes' END;
 INSERT INTO "SerialReservation" VALUES(u.id,source_store,o.id,o."customerId",wf_actor(),u.state,expiry);
 PERFORM wf_move_serial(source_store,u.id,'RESERVED',wf_wh(source_store,'RESERVED'),'Резерв заказа '||o.number);
 UPDATE "CustomerOrder" SET state='RESERVED' WHERE id=o.id AND state='WAITING';
 RETURN jsonb_build_object('serialId',u.id,'expiresAt',expiry);
END $$;

CREATE FUNCTION wf_reserve_quantity(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE o "CustomerOrder"; l "OrderLine"; wh uuid:=wf_wh(store_id,'SHOWROOM'); expiry timestamptz; free_qty numeric;
BEGIN
 SELECT * INTO STRICT o FROM "CustomerOrder" WHERE id=(p->>'orderId')::uuid AND "storeId"=store_id AND state IN ('WAITING','RESERVED','READY') AND "customerId" IS NOT NULL FOR UPDATE;
 SELECT ol.* INTO STRICT l FROM "OrderLine" ol JOIN "ModelVariant" v ON v.id=ol."variantId" AND v.active JOIN "ProductModel" m ON m.id=v."modelId" AND m.tracking IN ('BATCH_FIFO','CONSUMABLE_SHEET') WHERE ol.id=(p->>'orderLineId')::uuid AND ol."orderId"=o.id FOR UPDATE OF ol;
 PERFORM wf_lock_variant(wh,l."variantId");
 SELECT (SELECT coalesce(sum(remaining),0) FROM "BatchStock" WHERE "warehouseId"=wh AND "variantId"=l."variantId")-
        (SELECT coalesce(sum(quantity),0) FROM "OrderBatchHold" WHERE "warehouseId"=wh AND "variantId"=l."variantId" AND "expiresAt">clock_timestamp() AND "orderLineId"<>l.id) INTO free_qty;
 IF free_qty<l.quantity THEN RAISE EXCEPTION 'Недостаточно свободного остатка для резерва'; END IF;
 expiry:=clock_timestamp()+CASE WHEN EXISTS(SELECT FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL) THEN interval '2 hours' ELSE interval '15 minutes' END;
 INSERT INTO "OrderBatchHold" VALUES(l.id,wh,l."variantId",l.quantity,expiry) ON CONFLICT ("orderLineId") DO UPDATE SET quantity=excluded.quantity,"expiresAt"=excluded."expiresAt";
 UPDATE "CustomerOrder" SET state='RESERVED' WHERE id=o.id AND state='WAITING';
 RETURN jsonb_build_object('orderLineId',l.id,'expiresAt',expiry);
END $$;

CREATE FUNCTION wf_receive(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE doc uuid; line jsonb; v "ModelVariant"; model "ProductModel"; wh uuid; unit_id uuid; batch_id uuid;
 qty numeric; source_price numeric; rate numeric; allocated numeric:=0; cumulative numeric:=0; line_base numeric; freight numeric; base_total numeric;
 share numeric; line_cost numeric; code text; cond "ItemCondition"; destination "WarehouseKind"; plug "PlugKind"; adapter uuid; count_lines int:=0;
BEGIN
 IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines')=0 THEN RAISE EXCEPTION 'Приёмка пуста'; END IF;
 freight:=coalesce((p->>'deliveryRub')::numeric,0);
 IF freight<0 OR freight<>round(freight,2) THEN RAISE EXCEPTION 'Некорректная стоимость доставки'; END IF;
 SELECT sum(round((i->>'unitAmount')::numeric*(i->>'qty')::numeric*(i->>'rate')::numeric,2)) INTO base_total FROM jsonb_array_elements(p->'lines') i;
 IF base_total=0 AND freight>0 THEN RAISE EXCEPTION 'Для распределения доставки нужна сумма закупки'; END IF;
 destination:=coalesce((p->>'destination')::"WarehouseKind",'SHOWROOM');
 IF destination NOT IN ('SHOWROOM','SERVICE_PARTS','QUARANTINE_USED') THEN RAISE EXCEPTION 'Недопустимый склад приёмки'; END IF;
 wh:=wf_wh(store_id,destination);
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","supplierId","toId","deliveryRub",invoice,"invoiceTotalRub")
 VALUES(store_id,wf_number('ПР'),'RECEIVE',wf_actor(),(p->>'supplierId')::uuid,wh,freight,p->>'invoice',(p->>'invoiceTotalRub')::numeric) RETURNING id INTO doc;
 FOR line IN SELECT value FROM jsonb_array_elements(p->'lines') LOOP
  SELECT * INTO STRICT v FROM "ModelVariant" WHERE id=(line->>'variantId')::uuid AND active;
  SELECT * INTO STRICT model FROM "ProductModel" WHERE id=v."modelId";
  qty:=(line->>'qty')::numeric; rate:=(line->>'rate')::numeric; source_price:=(line->>'unitAmount')::numeric;
  IF qty IS NULL OR qty<=0 OR qty<>round(qty,3) OR rate IS NULL OR rate<=0 OR source_price IS NULL OR source_price<0 OR
     (line->>'currency')::"Currency" IS NULL OR (line->>'currency'='RUB' AND rate<>1) THEN RAISE EXCEPTION 'Проверьте количество, валюту, курс и цену строки'; END IF;
  IF model.tracking<>'CONSUMABLE_SHEET' AND qty<>trunc(qty) THEN RAISE EXCEPTION 'Для этого товара количество должно быть целым'; END IF;
  line_base:=round(source_price*qty*rate,2); cumulative:=cumulative+line_base;
  share:=CASE WHEN freight=0 THEN 0 ELSE round(freight*cumulative/base_total,2)-allocated END;
  allocated:=allocated+share; line_cost:=line_base+share;
  unit_id:=null; batch_id:=null;
  IF model.tracking='SERIALIZED' THEN
   code:=wf_identifier(line->>'code'); cond:=(line->>'condition')::"ItemCondition"; plug:=coalesce((line->>'plug')::"PlugKind",'NA');
   IF qty<>1 OR code IS NULL OR code='' OR cond IS NULL THEN RAISE EXCEPTION 'Укажите код и состояние каждого экземпляра'; END IF;
   IF lower(model.brand)='dyson' AND plug IN ('UK','US') THEN
    SELECT "adapterVariantId" INTO adapter FROM "Store" WHERE id=store_id;
    IF adapter IS NULL THEN RAISE EXCEPTION 'Укажите модель переходника EU в настройках точки'; END IF;
    line_cost:=line_cost+wf_fifo(doc,wf_wh(store_id,'SHOWROOM'),adapter,1);
   END IF;
   INSERT INTO "ProductSerialItem"("variantId","warehouseId","supplierId",state,condition,"regionSim","plugType","batteryHealth","purchasePriceRub","sourceCurrency","sourceAmount","exchangeRate",completeness,photos)
   VALUES(v.id,wh,(p->>'supplierId')::uuid,CASE WHEN destination='QUARANTINE_USED' THEN 'QUARANTINE' WHEN cond='USED' THEN 'IN_STOCK_USED' WHEN cond='OPEN_BOX' THEN 'OPEN_BOX' ELSE 'IN_STOCK_NEW' END::"SerialState",
    cond,coalesce((line->>'regionSim')::"SimKind",'NA'),plug,(line->>'batteryHealth')::smallint,line_cost,(line->>'currency')::"Currency",source_price,rate,
    ARRAY(SELECT jsonb_array_elements_text(line->'completeness')),ARRAY(SELECT jsonb_array_elements_text(line->'photos'))) RETURNING id INTO unit_id;
   INSERT INTO "SerialIdentifier"(value,"serialId",kind) VALUES(code,unit_id,CASE WHEN code ~ '^[0-9]{15}$' THEN 'IMEI' ELSE 'SERIAL' END::"IdentifierKind");
   IF line ? 'imei2' THEN INSERT INTO "SerialIdentifier" VALUES(wf_identifier(line->>'imei2'),unit_id,'IMEI2'); END IF;
  ELSIF model.tracking IN ('BATCH_FIFO','CONSUMABLE_SHEET') THEN
   PERFORM wf_lock_variant(wh,v.id);
   INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
   VALUES(v.id,wh,doc,clock_timestamp(),qty,qty,source_price*qty,(line->>'currency')::"Currency",rate,line_cost/qty,line_cost) RETURNING id INTO batch_id;
  ELSE RAISE EXCEPTION 'Услугу нельзя оприходовать'; END IF;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId","batchId",quantity,"costRub")
   VALUES(doc,wh,v.id,unit_id,batch_id,qty,line_cost); count_lines:=count_lines+1;
 END LOOP;
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 PERFORM wf_audit(store_id,'StockDocument',doc,'RECEIVE',p->>'invoice',null,jsonb_build_object('lines',count_lines,'goodsRub',base_total,'deliveryRub',allocated));
 RETURN jsonb_build_object('documentId',doc,'goodsRub',base_total,'deliveryRub',allocated);
END $$;

CREATE FUNCTION wf_evidence(store_id uuid,customer uuid,evidence_id uuid,category text) RETURNS text
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE path text;
BEGIN
 SELECT "objectKey" INTO path FROM "WorkflowEvidence" e WHERE id=evidence_id AND e."storeId"=store_id AND e."customerId"=customer AND kind=category;
 IF path IS NULL THEN RAISE EXCEPTION 'Отсутствует подтверждённое вложение %',category; END IF;
 RETURN path;
END $$;
CREATE FUNCTION wf_tradein(store_id uuid,customer uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE tariff "TradeInTariff"; unit_id uuid; checklist uuid; qty_off numeric:=0; offer numeric; item text; code text; wh uuid:=wf_wh(store_id,'QUARANTINE_USED');
 images text[]:='{}'; contract text; defects jsonb:=coalesce(p->'defects','[]'); answer text;
BEGIN
 IF customer IS NULL THEN RAISE EXCEPTION 'Для выкупа нужен клиент'; END IF;
 IF (p->>'accountRemoved')::boolean IS DISTINCT FROM true OR (p->>'unlocked')::boolean IS DISTINCT FROM true
    THEN RAISE EXCEPTION 'Снимите блокировку учётной записи и устройства'; END IF;
 FOREACH item IN ARRAY ARRAY['mdmClear','carrierClear','blacklistClear'] LOOP
  IF (p->'checks'->>item)::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Не пройдена проверка %',item; END IF;
 END LOOP;
 FOREACH item IN ARRAY ARRAY['biometrics','display','cameras','microphone','moisture','opened'] LOOP
  answer:=p->'checks'->>item;
  IF answer IS NULL OR answer NOT IN ('ok','defect','not_applicable') THEN RAISE EXCEPTION 'Заполните диагностику %',item; END IF;
  IF answer='defect' AND NOT(defects ? item) THEN RAISE EXCEPTION 'Отразите выявленный дефект % в оценке',item; END IF;
 END LOOP;
 SELECT t.* INTO STRICT tariff FROM "TradeInTariff" t JOIN "ModelVariant" v ON v.id=t."variantId" AND v.active
 JOIN "ProductModel" m ON m.id=v."modelId" AND m.tracking='SERIALIZED'
 WHERE t."storeId"=store_id AND t."variantId"=(p->>'variantId')::uuid;
 IF (p->>'batteryHealth')::int NOT BETWEEN 0 AND 100 OR p->>'batteryHealth' IS NULL THEN RAISE EXCEPTION 'Укажите состояние АКБ'; END IF;
 IF (p->>'batteryHealth')::int<80 AND tariff.deductions?'batteryBelow80' AND NOT(defects?'batteryBelow80') THEN
  defects:=defects||'["batteryBelow80"]'::jsonb; END IF;
 FOR item IN SELECT DISTINCT jsonb_array_elements_text(defects) LOOP
  IF NOT(tariff.deductions?item) OR (tariff.deductions->>item)::numeric<0 THEN RAISE EXCEPTION 'Нет тарифа для дефекта %',item; END IF;
  qty_off:=qty_off+(tariff.deductions->>item)::numeric;
 END LOOP;
 offer:=coalesce((p->>'offerRub')::numeric,greatest(0,tariff."baseRub"-qty_off));
 IF offer<=0 OR offer<>round(offer,2) THEN RAISE EXCEPTION 'Проверьте сумму выкупа'; END IF;
 IF offer>greatest(0,tariff."baseRub"-qty_off) THEN PERFORM wf_approval(store_id,'TRADE_IN_OVERRIDE',p); END IF;
 FOREACH item IN ARRAY ARRAY['front','back','left','right'] LOOP images:=array_append(images,wf_evidence(store_id,customer,(p->'photos'->>item)::uuid,item)); END LOOP;
 contract:=wf_evidence(store_id,customer,(p->>'contractId')::uuid,'contract'); code:=wf_identifier(p->>'code');
 IF coalesce(code,'')='' THEN RAISE EXCEPTION 'Отсканируйте IMEI или серийный номер'; END IF;
 SELECT i.id INTO unit_id FROM "ProductSerialItem" i JOIN "SerialIdentifier" c ON c."serialId"=i.id WHERE c.value=code FOR UPDATE OF i;
 IF unit_id IS NULL THEN
  INSERT INTO "ProductSerialItem"("variantId","warehouseId","sourceCustomerId",state,condition,"batteryHealth",photos,"purchasePriceRub","sourceAmount","exchangeRate")
  VALUES(tariff."variantId",wh,customer,'TRADE_IN_BOUGHT','USED',(p->>'batteryHealth')::int,images,offer,offer,1) RETURNING id INTO unit_id;
  INSERT INTO "SerialIdentifier" VALUES(code,unit_id,CASE WHEN code ~ '^[0-9]{15}$' THEN 'IMEI' ELSE 'SERIAL' END::"IdentifierKind");
 ELSE
  IF NOT EXISTS(SELECT FROM "ProductSerialItem" WHERE id=unit_id AND state='SOLD' AND "variantId"=tariff."variantId")
    THEN RAISE EXCEPTION 'Устройство уже числится на складе или указана другая модель'; END IF;
  PERFORM wf_move_serial(store_id,unit_id,'TRADE_IN_BOUGHT',wh,'Повторный выкуп');
  UPDATE "ProductSerialItem" SET "sourceCustomerId"=customer,"supplierId"=null,condition='USED',"batteryHealth"=(p->>'batteryHealth')::int,photos=images,
   "purchasePriceRub"=offer,"sourceAmount"=offer,"sourceCurrency"='RUB',"exchangeRate"=1 WHERE id=unit_id;
 END IF;
 IF jsonb_typeof(p->'completeness') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Зафиксируйте комплектность выкупа'; END IF;
 UPDATE "ProductSerialItem" SET completeness=ARRAY(SELECT jsonb_array_elements_text(p->'completeness')) WHERE id=unit_id;
 PERFORM wf_move_serial(store_id,unit_id,'QUARANTINE',wh,'Выкуп по договору');
 INSERT INTO "TradeInChecklist"("serialId","customerId","inspectedBy","accountRemoved","deviceUnlocked","diagnosticAnswers",photos,"baseRub",deductions,"offerRub","signedDocumentRef","approvedBy")
 VALUES(unit_id,customer,wf_actor(),true,true,p->'checks',images,tariff."baseRub",defects,offer,contract,
  (SELECT "approvedBy" FROM "WorkflowApproval" WHERE id=(p->>'approvalId')::uuid AND "usedAt" IS NOT NULL AND purpose='TRADE_IN_OVERRIDE' AND digest=wf_digest(p-'approvalId'))) RETURNING id INTO checklist;
 RETURN jsonb_build_object('serialId',unit_id,'checklistId',checklist,'amount',offer);
END $$;
INSERT INTO "SerialTransition" VALUES('SOLD','TRADE_IN_BOUGHT');

-- Складская часть продажи. Скан серийного кода сверяется с моделью и конкретным резервом.
CREATE FUNCTION wf_sell_stock(store_id uuid,doc uuid,line_id uuid,variant uuid,quantity numeric,code text,order_id uuid DEFAULT null)
RETURNS numeric LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE track "Tracking"; u "ProductSerialItem"; h "SerialReservation"; wh uuid:=wf_wh(store_id,'SHOWROOM'); recipe "ConsumableRecipe"; amount numeric; mov record;
BEGIN
 SELECT m.tracking INTO STRICT track FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId" WHERE v.id=variant AND v.active;
 IF quantity IS NULL OR quantity<=0 OR quantity<>round(quantity,3) OR (track<>'CONSUMABLE_SHEET' AND quantity<>trunc(quantity)) THEN RAISE EXCEPTION 'Некорректное количество товара'; END IF;
 IF track='SERIALIZED' THEN
  IF quantity<>1 OR coalesce(trim(code),'')='' THEN RAISE EXCEPTION 'Отсканируйте отдельный экземпляр'; END IF;
  SELECT i.* INTO STRICT u FROM "ProductSerialItem" i JOIN "SerialIdentifier" s ON s."serialId"=i.id AND s.value=wf_identifier(code) WHERE i."variantId"=variant FOR UPDATE OF i;
  PERFORM wf_release_expired(u.id); SELECT * INTO u FROM "ProductSerialItem" WHERE id=u.id;
  IF order_id IS NOT NULL THEN
   SELECT * INTO h FROM "SerialReservation" WHERE "serialId"=u.id AND "orderId"=order_id AND "expiresAt">clock_timestamp() FOR UPDATE;
   IF NOT FOUND OR u.state<>'RESERVED' OR u."warehouseId" IS DISTINCT FROM wf_wh(store_id,'RESERVED') THEN RAISE EXCEPTION 'Нет действующего резерва для выдачи'; END IF;
   DELETE FROM "SerialReservation" WHERE "serialId"=u.id;
  ELSIF u.state NOT IN ('IN_STOCK_NEW','OPEN_BOX','IN_STOCK_USED') OR u."warehouseId" IS DISTINCT FROM wh THEN
   RAISE EXCEPTION 'Устройство продано, забронировано или находится на другом складе';
  END IF;
  UPDATE "ReceiptItem" SET "serialId"=u.id WHERE id=line_id;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId","receiptLineId",quantity,"costRub") VALUES(doc,u."warehouseId",variant,u.id,line_id,-1,-u."purchasePriceRub");
  PERFORM wf_move_serial(store_id,u.id,'SOLD',null,'Выдача по чеку'); RETURN u."purchasePriceRub";
 ELSIF track='SERVICE' THEN
  SELECT * INTO recipe FROM "ConsumableRecipe" WHERE "serviceVariantId"=variant;
  IF NOT FOUND THEN RETURN 0; END IF;
  amount:=wf_fifo(doc,wh,recipe."materialVariantId",quantity*recipe.quantity,line_id);
  INSERT INTO "ConsumableLog"("movementId","receiptLineId","userId") SELECT id,line_id,wf_actor() FROM "StockMovement" WHERE "receiptLineId"=line_id AND "variantId"=recipe."materialVariantId";
  RETURN amount;
 END IF;
 RETURN wf_fifo(doc,wh,variant,quantity,line_id);
END $$;

CREATE FUNCTION wf_payment(store_id uuid,ticket uuid,customer uuid,p jsonb) RETURNS uuid LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE method "PaymentMethod":=(p->>'method')::"PaymentMethod"; amount numeric:=(p->>'amount')::numeric; wallet "Wallet"; fee numeric:=0; split uuid; txn uuid; available numeric;
BEGIN
 IF amount IS NULL OR amount=0 OR amount<>round(amount,2) THEN RAISE EXCEPTION 'Проверьте сумму оплаты'; END IF;
 IF method IN ('CASH','ACQUIRING','SBP','TRANSFER') THEN
  SELECT * INTO STRICT wallet FROM "Wallet" WHERE id=(p->>'walletId')::uuid AND "storeId"=store_id AND active AND currency='RUB' FOR UPDATE;
  IF wallet.kind<>(CASE method WHEN 'CASH' THEN 'KKT_CASH' WHEN 'ACQUIRING' THEN 'ACQUIRING' WHEN 'SBP' THEN 'SBP' ELSE 'BANK_ACCOUNT' END)::"WalletKind" THEN RAISE EXCEPTION 'Способ оплаты не соответствует кошельку'; END IF;
  IF method='CASH' AND amount<0 THEN
   SELECT wallet."openingBalance"+coalesce(sum(e."amountRub"),0) INTO available FROM "LedgerEntry" e WHERE e."walletId"=wallet.id;
   IF available+amount<0 THEN RAISE EXCEPTION 'В кассе недостаточно наличных'; END IF;
  END IF;
  IF amount>0 AND method IN ('ACQUIRING','SBP') THEN fee:=round(amount*wallet."feeBps"/10000,2); END IF;
 ELSIF method='BONUS' THEN
  IF customer IS NULL THEN RAISE EXCEPTION 'Укажите клиента для списания бонусов'; END IF;
  PERFORM 1 FROM "Customer" WHERE id=customer FOR UPDATE;
  IF amount>0 THEN
   IF EXISTS(SELECT FROM "Customer" c WHERE c.id=customer AND (EXISTS(SELECT FROM "BonusExcludedPhone" b WHERE b.phone=c.phone) OR
      EXISTS(SELECT FROM "User" u WHERE regexp_replace(u.phone,'[^0-9]','','g') IN (substring(c.phone FROM 2),'8'||right(c.phone,10))))) THEN RAISE EXCEPTION 'Для этого телефона списание бонусов заблокировано'; END IF;
  IF (SELECT count(*) FROM "Receipt" WHERE "customerId"=customer AND state='POSTED' AND kind='CHECKOUT' AND "createdAt">=now()-interval '7 days')>=2 THEN
   PERFORM wf_approval(store_id,'BONUS_REVIEW',p||jsonb_build_object('customerId',customer)); END IF;
  IF (SELECT coalesce(sum(b.amount),0) FROM "BonusEntry" b WHERE b."customerId"=customer)<amount THEN RAISE EXCEPTION 'Недостаточно бонусов'; END IF;
  END IF;
  INSERT INTO "BonusEntry"("customerId","receiptId",amount,reason) VALUES(customer,ticket,-amount,CASE WHEN amount>0 THEN 'Оплата чека' ELSE 'Возврат по чеку' END);
 ELSIF method='CREDIT' THEN
  IF customer IS NULL THEN RAISE EXCEPTION 'Для продажи в долг нужен клиент'; END IF;
 ELSE RAISE EXCEPTION 'Зачёт аванса и выкупа рассчитывает сервер'; END IF;
 INSERT INTO "PaymentSplit"("receiptId",method,"walletId","amountRub","feeRub",reference) VALUES(ticket,method,wallet.id,amount,fee,p->>'reference') RETURNING id INTO split;
 IF method='CREDIT' THEN INSERT INTO "CustomerDebtEntry"("customerId","paymentId","amountRub") VALUES(customer,split,amount); END IF;
 IF wallet.id IS NOT NULL THEN
  INSERT INTO "FinancialTransaction"(kind,"receiptId","paymentId","userId","amountRub") VALUES('TRANSFER',ticket,split,wf_actor(),amount) RETURNING id INTO txn;
  INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(txn,wallet.id,amount,1,amount);
  IF fee>0 THEN
   INSERT INTO "FinancialTransaction"(kind,"receiptId","paymentId","userId","amountRub",reason) VALUES('EXPENSE',ticket,split,wf_actor(),-fee,'Комиссия банка') RETURNING id INTO txn;
   INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(txn,wallet.id,-fee,1,-fee);
  END IF;
 END IF;
 RETURN split;
END $$;

CREATE FUNCTION wf_checkout(store_id uuid,req uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE t uuid; doc uuid; customer uuid:=(p->>'customerId')::uuid; sh uuid; line jsonb; tender jsonb; pos int:=0; row_id uuid;
 k "ReceiptLineKind"; worker uuid; v "ModelVariant"; r "RepairOrder"; o "CustomerOrder"; ol record; price numeric; qty numeric; disc numeric; advance numeric;
 gross numeric:=0; buy_total numeric:=0; net numeric:=0; cost numeric; sale_gross numeric; ti jsonb; num text;
 refund_source uuid; orig "ReceiptItem"; rv_qty numeric; rv_cost numeric; prior_qty numeric; prior_cost numeric; physical uuid; batch uuid;
 paid_advance numeric; original_amount numeric; prev_refunds numeric; track "Tracking"; original_tender numeric; expected_tender numeric; refund_method "PaymentMethod"; return_mode boolean:=p?'refundReceiptId';
BEGIN
 IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines')=0 OR jsonb_typeof(p->'payments') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Пустой чек или отсутствует распределение оплаты'; END IF;
 SELECT id INTO STRICT sh FROM "CashShift" WHERE "storeId"=store_id AND "closedAt" IS NULL FOR SHARE;
 IF customer IS NOT NULL THEN PERFORM 1 FROM "Customer" WHERE id=customer FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Клиент не найден'; END IF; END IF;
 IF return_mode THEN
  SELECT id INTO STRICT refund_source FROM "Receipt" WHERE id=(p->>'refundReceiptId')::uuid AND "storeId"=store_id AND kind='CHECKOUT' AND state='POSTED' AND "customerId" IS NOT DISTINCT FROM customer FOR UPDATE;
  IF nullif(trim(p->>'reason'),'') IS NULL THEN RAISE EXCEPTION 'Для возврата нужна причина'; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(p->'payments') x WHERE x->>'method'='CASH') THEN
   PERFORM wf_evidence(store_id,customer,(p->>'statementId')::uuid,'return_statement'); PERFORM wf_approval(store_id,'CASH_REFUND',p);
  END IF;
 END IF;
 INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash","reversesId",reason)
 VALUES(store_id,sh,wf_number('Ч'),wf_actor(),customer,CASE WHEN return_mode THEN 'RETURN' ELSE 'CHECKOUT' END::"ReceiptKind",0,req,wf_digest(p),refund_source,p->>'reason') RETURNING id,number INTO t,num;
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","shiftId") VALUES(store_id,wf_number('Д'),CASE WHEN return_mode THEN 'RETURN' ELSE 'SALE' END::"StockDocKind",wf_actor(),sh) RETURNING id INTO doc;
 FOR line IN SELECT value FROM jsonb_array_elements(p->'lines') LOOP
  k:=(line->>'kind')::"ReceiptLineKind"; pos:=pos+1; worker:=coalesce((line->>'executorId')::uuid,wf_actor());
  IF NOT EXISTS(SELECT FROM "User" eu JOIN "StoreRole" er ON er."userId"=eu.id WHERE eu.id=worker AND eu.active AND er."storeId"=store_id)
   THEN RAISE EXCEPTION 'Исполнитель недоступен на этой точке'; END IF;
  IF return_mode<>(k='REFUND') THEN RAISE EXCEPTION 'Возврат оформляется со ссылкой на исходный чек'; END IF;
  IF k='SALE_ITEM' THEN
   SELECT * INTO STRICT v FROM "ModelVariant" WHERE id=(line->>'variantId')::uuid AND active;
   qty:=(line->>'qty')::numeric; price:=v."retailPrice"; disc:=coalesce((line->>'discountRub')::numeric,0);
   IF disc<0 OR disc<>round(disc,2) OR disc>price*qty THEN RAISE EXCEPTION 'Некорректная скидка'; END IF;
   IF disc*100>price*qty*(SELECT "discountLimitPct" FROM "Store" WHERE id=store_id) THEN PERFORM wf_approval(store_id,'DISCOUNT',line||jsonb_build_object('customerId',customer)); END IF;
   sale_gross:=round(price*qty-disc,2);
   INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","variantId",quantity,"unitPriceRub","netRub","discountRub",comment)
   VALUES(t,pos,k,v.name,worker,v.id,qty,price,sale_gross,disc,line->>'comment') RETURNING id INTO row_id;
   cost:=wf_sell_stock(store_id,doc,row_id,v.id,qty,line->>'code'); UPDATE "ReceiptItem" SET "costRub"=cost WHERE id=row_id;
   gross:=gross+sale_gross;
  ELSIF k='TRADE_IN_BUYOUT' THEN
   ti:=wf_tradein(store_id,customer,line||jsonb_build_object('customerId',customer)); price:=(ti->>'amount')::numeric;
   INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","variantId","serialId","tradeInId",quantity,"unitPriceRub","netRub")
    SELECT t,pos,k,vv.name,worker,vv.id,(ti->>'serialId')::uuid,(ti->>'checklistId')::uuid,1,price,-price FROM "ModelVariant" vv WHERE vv.id=(line->>'variantId')::uuid RETURNING id INTO row_id;
   INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId","receiptLineId",quantity,"costRub")
    VALUES(doc,wf_wh(store_id,'QUARANTINE_USED'),(line->>'variantId')::uuid,(ti->>'serialId')::uuid,row_id,1,price);
   buy_total:=buy_total+price;
  ELSIF k='REPAIR_PAYOUT' THEN
   SELECT * INTO STRICT r FROM "RepairOrder" WHERE id=(line->>'repairId')::uuid AND "storeId"=store_id AND "customerId"=customer AND status='READY_FOR_PICKUP' AND NOT internal FOR UPDATE;
   SELECT coalesce(r."finalRub",r."approvedRub",nullif(sum(rl.quantity*rl."priceRub"),0),r."estimateRub",0),coalesce(sum(rl."costRub"),0) INTO price,cost FROM "RepairLine" rl WHERE rl."repairId"=r.id;
   SELECT coalesce(sum(a."amountRub"),0) INTO advance FROM "Advance" a WHERE a."repairId"=r.id AND a."usedBy" IS NULL;
   IF r."warrantyOf" IS NOT NULL THEN price:=0; END IF;
   IF advance>price THEN RAISE EXCEPTION 'Аванс превышает стоимость ремонта'; END IF;
   INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","repairId",quantity,"unitPriceRub","netRub","prepaidRub","costRub")
   VALUES(t,pos,k,'Выдача ремонта '||r.number,coalesce((line->>'executorId')::uuid,r."masterId",worker),r.id,1,price,price-advance,advance,cost);
   UPDATE "Advance" SET "usedBy"=t WHERE "repairId"=r.id AND "usedBy" IS NULL;
   UPDATE "RepairOrder" SET "issueChecklist"=coalesce(line->'checklist',"issueChecklist"),"finalRub"=price WHERE id=r.id;
   PERFORM wf_move_repair(store_id,r.id,'DELIVERED','Выдача по чеку '||num); gross:=gross+price;
  ELSIF k IN ('PREORDER_COMPLETE','SITE_ORDER_COMPLETE') THEN
   SELECT * INTO STRICT o FROM "CustomerOrder" WHERE id=(line->>'orderId')::uuid AND ("storeId"=store_id OR EXISTS(SELECT FROM "SerialReservation" sr WHERE sr."orderId"="CustomerOrder".id AND sr."storeId"=store_id AND sr."expiresAt">clock_timestamp()))
     AND "customerId" IS NOT DISTINCT FROM customer AND state IN ('READY','RESERVED') FOR UPDATE;
   IF (o.kind='WEB')<>(k='SITE_ORDER_COMPLETE') THEN RAISE EXCEPTION 'Вид заказа не соответствует строке'; END IF;
   SELECT coalesce(sum(a."amountRub"),0) INTO advance FROM "Advance" a WHERE a."orderId"=o.id AND a."usedBy" IS NULL;
   IF NOT EXISTS(SELECT FROM "OrderLine" WHERE "orderId"=o.id) THEN RAISE EXCEPTION 'Заказ пуст'; END IF;
   FOR ol IN SELECT l.*,vv.name,m.tracking FROM "OrderLine" l JOIN "ModelVariant" vv ON vv.id=l."variantId" JOIN "ProductModel" m ON m.id=vv."modelId" WHERE l."orderId"=o.id ORDER BY l.id LOOP
    sale_gross:=round(ol.quantity*ol."priceRub",2); paid_advance:=least(advance,sale_gross); advance:=advance-paid_advance;
    IF ol.tracking='SERIALIZED' AND NOT EXISTS(SELECT FROM "SerialIdentifier" WHERE "serialId"=ol."serialId" AND value=wf_identifier(line->'scans'->>ol.id::text)) THEN RAISE EXCEPTION 'Сверьте код зарезервированного устройства'; END IF;
    INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","orderId","variantId",quantity,"unitPriceRub","prepaidRub","netRub")
    VALUES(t,pos,k,ol.name,worker,o.id,ol."variantId",ol.quantity,ol."priceRub",paid_advance,sale_gross-paid_advance) RETURNING id INTO row_id;
    IF ol.tracking IN ('BATCH_FIFO','CONSUMABLE_SHEET') THEN
     PERFORM wf_lock_variant(wf_wh(store_id,'SHOWROOM'),ol."variantId");
     DELETE FROM "OrderBatchHold" WHERE "orderLineId"=ol.id AND "warehouseId"=wf_wh(store_id,'SHOWROOM') AND "expiresAt">clock_timestamp() AND quantity=ol.quantity;
     IF NOT FOUND AND o.kind='WEB' THEN RAISE EXCEPTION 'Нет действующего количественного резерва для выдачи'; END IF;
    END IF;
    cost:=wf_sell_stock(store_id,doc,row_id,ol."variantId",ol.quantity,line->'scans'->>ol.id::text,o.id);
    UPDATE "ReceiptItem" SET "costRub"=cost WHERE id=row_id;
    pos:=pos+1; gross:=gross+sale_gross;
   END LOOP;
   pos:=pos-1;
   IF advance>0 THEN RAISE EXCEPTION 'Аванс превышает стоимость заказа'; END IF;
   UPDATE "Advance" SET "usedBy"=t WHERE "orderId"=o.id AND "usedBy" IS NULL;
   UPDATE "CustomerOrder" SET state='COMPLETED' WHERE id=o.id;
  ELSIF k='REFUND' THEN
   SELECT * INTO STRICT orig FROM "ReceiptItem" WHERE id=(line->>'originalLineId')::uuid AND "receiptId"=refund_source AND kind IN ('SALE_ITEM','PREORDER_COMPLETE','SITE_ORDER_COMPLETE') FOR UPDATE;
   SELECT coalesce(sum(i.quantity),0),coalesce(sum(i."costRub"),0),coalesce(-sum(i."netRub"),0) INTO prior_qty,prior_cost,prev_refunds FROM "ReceiptItem" i WHERE i."originalLineId"=orig.id;
   SELECT m.tracking INTO track FROM "ModelVariant" vv JOIN "ProductModel" m ON m.id=vv."modelId" WHERE vv.id=orig."variantId";
   rv_qty:=(line->>'qty')::numeric; IF rv_qty IS NULL OR rv_qty<=0 OR rv_qty<>round(rv_qty,3) OR (track<>'CONSUMABLE_SHEET' AND rv_qty<>trunc(rv_qty)) OR prior_qty+rv_qty>orig.quantity THEN RAISE EXCEPTION 'Превышено возвращаемое количество'; END IF;
   original_amount:=orig."netRub"+orig."prepaidRub";
   price:=round(original_amount*(prior_qty+rv_qty)/orig.quantity,2)-prev_refunds;
   rv_cost:=round(orig."costRub"*(prior_qty+rv_qty)/orig.quantity,2)-prior_cost;
   INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","variantId","serialId","originalLineId",quantity,"unitPriceRub","netRub","costRub")
    VALUES(t,pos,k,orig.name,worker,orig."variantId",orig."serialId",orig.id,rv_qty,orig."unitPriceRub",-price,rv_cost) RETURNING id INTO row_id;
   physical:=wf_wh(store_id,CASE WHEN track='SERIALIZED' THEN 'QUARANTINE_USED' ELSE 'SHOWROOM' END::"WarehouseKind"); batch:=null;
   IF orig."serialId" IS NOT NULL THEN
    IF NOT EXISTS(SELECT FROM "SerialIdentifier" WHERE "serialId"=orig."serialId" AND value=wf_identifier(line->>'code')) THEN RAISE EXCEPTION 'IMEI возврата не совпадает с продажей'; END IF;
    PERFORM wf_move_serial(store_id,orig."serialId",'RETURNED',physical,'Возврат по чеку');
    PERFORM wf_move_serial(store_id,orig."serialId",'QUARANTINE',physical,'Проверка возврата');
   ELSIF track IN ('BATCH_FIFO','CONSUMABLE_SHEET') THEN
    PERFORM wf_lock_variant(physical,orig."variantId");
    INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
     VALUES(orig."variantId",physical,doc,clock_timestamp(),rv_qty,rv_qty,rv_cost,'RUB',1,rv_cost/rv_qty,rv_cost) RETURNING id INTO batch;
   END IF;
   IF track<>'SERVICE' THEN INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId","batchId","receiptLineId",quantity,"costRub")
    VALUES(doc,physical,orig."variantId",orig."serialId",batch,row_id,rv_qty,rv_cost); END IF;
   gross:=gross-price;
  ELSE RAISE EXCEPTION 'Для аванса используйте операцию advance'; END IF;
 END LOOP;
 SELECT sum("netRub") INTO net FROM "ReceiptItem" WHERE "receiptId"=t;
 IF return_mode THEN
  -- Доля бонусов/долга возвращается исходным способом. Накопительное округление
  -- распределяет копейки между несколькими частичными возвратами одного чека.
  SELECT coalesce(sum("netRub"+"prepaidRub"),0) INTO original_amount FROM "ReceiptItem" WHERE "receiptId"=refund_source AND "netRub">=0;
  SELECT coalesce(-sum(total),0) INTO prev_refunds FROM "Receipt" WHERE "reversesId"=refund_source AND state='POSTED';
  FOR refund_method IN SELECT unnest(ARRAY['BONUS','CREDIT']::"PaymentMethod"[]) LOOP
   SELECT coalesce(sum("amountRub"),0) INTO original_tender FROM "PaymentSplit" WHERE "receiptId"=refund_source AND method=refund_method;
   expected_tender:=CASE WHEN original_amount=0 THEN 0 ELSE round(original_tender*(prev_refunds-net)/original_amount,2)-round(original_tender*prev_refunds/original_amount,2) END;
   IF expected_tender<>(SELECT coalesce(-sum((x->>'amount')::numeric),0) FROM jsonb_array_elements(p->'payments') x WHERE x->>'method'=refund_method::text)
   THEN RAISE EXCEPTION 'Проверьте возврат способом %: %',refund_method,expected_tender; END IF;
  END LOOP;
 END IF;
 FOR tender IN SELECT value FROM jsonb_array_elements(p->'payments') LOOP
  IF sign((tender->>'amount')::numeric)<>sign(net) THEN RAISE EXCEPTION 'Оплата имеет неверное направление'; END IF;
  IF NOT return_mode AND (tender->>'amount')::numeric<0 AND tender->>'method' IN ('BONUS','CREDIT') THEN RAISE EXCEPTION 'Выдача по выкупу требует денежного кошелька'; END IF;
  PERFORM wf_payment(store_id,t,customer,tender);
 END LOOP;
 IF gross<>0 THEN INSERT INTO "FinancialTransaction"(kind,"receiptId","documentId","userId","amountRub")
  VALUES(CASE WHEN return_mode THEN 'REFUND' ELSE 'REVENUE' END::"LedgerKind",t,doc,wf_actor(),gross); END IF;
 IF buy_total>0 THEN INSERT INTO "FinancialTransaction"(kind,"receiptId","documentId","userId","amountRub")
  VALUES('BUYOUT',t,doc,wf_actor(),-buy_total); END IF;
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 UPDATE "Receipt" SET total=net,state='POSTED' WHERE id=t;
 PERFORM wf_audit(store_id,'Receipt',t,'POST',p->>'reason',null,jsonb_build_object('grossRub',gross,'buyoutRub',buy_total,'netRub',net));
 RETURN jsonb_build_object('receiptId',t,'number',num,'stockDocumentId',doc,'totalRub',net,'grossRub',gross,'buyoutRub',buy_total);
END $$;

CREATE FUNCTION wf_advance(store_id uuid,req uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE o uuid:=(p->>'orderId')::uuid; r uuid:=(p->>'repairId')::uuid; client uuid;
 ceiling_rub numeric; paid numeric; a numeric:=(p->'payment'->>'amount')::numeric; shift_id uuid; ticket uuid; split uuid;
BEGIN
 IF num_nonnulls(o,r)<>1 OR a IS NULL OR a<=0 OR coalesce(p->'payment'->>'method','') NOT IN ('CASH','ACQUIRING','SBP','TRANSFER') THEN RAISE EXCEPTION 'Укажите один документ и положительную предоплату'; END IF;
 SELECT id INTO STRICT shift_id FROM "CashShift" WHERE "storeId"=store_id AND "closedAt" IS NULL FOR SHARE;
 IF o IS NOT NULL THEN
  SELECT "customerId" INTO STRICT client FROM "CustomerOrder" WHERE id=o AND "storeId"=store_id AND state IN ('READY','WAITING','RESERVED') FOR UPDATE;
  SELECT sum(quantity*"priceRub") INTO ceiling_rub FROM "OrderLine" WHERE "orderId"=o;
 ELSE
  SELECT "customerId",coalesce("finalRub","approvedRub","estimateRub") INTO STRICT client,ceiling_rub FROM "RepairOrder"
   WHERE id=r AND "storeId"=store_id AND NOT internal AND status NOT IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR') FOR UPDATE;
 END IF;
 SELECT coalesce(sum("amountRub"),0) INTO paid FROM "Advance" WHERE ("orderId"=o OR "repairId"=r) AND "usedBy" IS NULL;
 IF client IS NULL OR ceiling_rub IS NULL OR a+paid>ceiling_rub THEN RAISE EXCEPTION 'Проверьте клиента и остаток к оплате'; END IF;
 INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash")
 VALUES(store_id,shift_id,wf_number('АВ'),wf_actor(),client,'CHECKOUT',a,req,wf_digest(p)) RETURNING id INTO ticket;
 INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","orderId","repairId",quantity,"unitPriceRub","netRub")
 VALUES(ticket,1,'PREPAYMENT','Предоплата',wf_actor(),o,r,1,a,a);
 split:=wf_payment(store_id,ticket,client,p->'payment');
 INSERT INTO "Advance"("orderId","repairId","amountRub","paymentId") VALUES(o,r,a,split);
 UPDATE "OrderBatchHold" h SET "expiresAt"=clock_timestamp()+interval '2 hours' FROM "OrderLine" ol WHERE h."orderLineId"=ol.id AND ol."orderId"=o AND h."expiresAt">clock_timestamp();
 UPDATE "SerialReservation" SET "expiresAt"=clock_timestamp()+interval '2 hours' WHERE "orderId"=o AND "expiresAt">clock_timestamp();
 INSERT INTO "FinancialTransaction"(kind,"receiptId","paymentId","userId","amountRub") VALUES('PREPAYMENT',ticket,split,wf_actor(),a);
 UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
 RETURN jsonb_build_object('receiptId',ticket,'advanceRub',a);
END $$;

-- Две точки подтверждают отгрузку и физическое получение раздельно.
CREATE FUNCTION wf_transfer(store_id uuid,p jsonb,receiving boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE u "ProductSerialItem"; transfer "SerialTransfer"; dest uuid; src uuid; wh uuid; doc uuid; next_state "SerialState";
BEGIN
 SELECT i.* INTO STRICT u FROM "ProductSerialItem" i JOIN "SerialIdentifier" c ON c."serialId"=i.id WHERE c.value=wf_identifier(p->>'code') FOR UPDATE OF i;
 IF receiving THEN
  SELECT * INTO STRICT transfer FROM "SerialTransfer" WHERE "serialId"=u.id AND "targetStoreId"=store_id FOR UPDATE;
  src:=u."warehouseId"; wh:=wf_wh(store_id,'SHOWROOM'); next_state:=transfer."previousState";
 ELSE
  dest:=(p->>'targetStoreId')::uuid; src:=wf_wh(store_id,'SHOWROOM'); wh:=wf_wh(dest,'IN_TRANSIT'); next_state:='IN_TRANSIT';
  IF dest=store_id OR NOT EXISTS(SELECT FROM "Store" WHERE id=dest AND active) OR u."warehouseId" IS DISTINCT FROM src OR u.state NOT IN ('IN_STOCK_NEW','OPEN_BOX','IN_STOCK_USED')
    THEN RAISE EXCEPTION 'Проверьте доступность устройства и точку назначения'; END IF;
 END IF;
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","fromId","toId") VALUES(store_id,wf_number('ПМ'),'TRANSFER',wf_actor(),src,wh) RETURNING id INTO doc;
 IF receiving THEN DELETE FROM "SerialTransfer" WHERE "serialId"=u.id;
 ELSE INSERT INTO "SerialTransfer" VALUES(u.id,doc,store_id,dest,u.state); END IF;
 INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub")
 VALUES(doc,src,u."variantId",u.id,-1,-u."purchasePriceRub"),(doc,wh,u."variantId",u.id,1,u."purchasePriceRub");
 PERFORM wf_move_serial(store_id,u.id,next_state,wh,'Перемещение по документу '||doc);
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 RETURN jsonb_build_object('documentId',doc,'serialId',u.id,'state',next_state);
END $$;

ALTER TABLE "ModelVariant" ADD COLUMN "laborCostRub" numeric(16,2) NOT NULL DEFAULT 0 CHECK("laborCostRub">=0);
ALTER TABLE "Store" ADD COLUMN "warrantyDays" integer NOT NULL DEFAULT 90 CHECK("warrantyDays" BETWEEN 0 AND 365);
ALTER TABLE "RepairOrder" ADD COLUMN "componentCode" text, ADD COLUMN "warrantyOf" uuid REFERENCES "RepairOrder";
CREATE INDEX repair_warranty ON "RepairOrder"("deviceCode","componentCode","closedAt") WHERE "closedAt" IS NOT NULL;
CREATE UNIQUE INDEX one_internal_preparation ON "RepairOrder"("serialId") WHERE internal AND status NOT IN ('CANCELLED_WITHOUT_REPAIR','DELIVERED');
CREATE FUNCTION wf_intake(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE r uuid; num text; unit_id uuid; customer uuid:=(p->>'customerId')::uuid; code text:=nullif(wf_identifier(p->>'code'),''); previous uuid; in_house boolean:=coalesce((p->>'internal')::boolean,false);
BEGIN
 IF nullif(trim(p->>'device'),'') IS NULL OR nullif(trim(p->>'problem'),'') IS NULL THEN RAISE EXCEPTION 'Укажите устройство и неисправность'; END IF;
 IF code ~ '^[0-9]{15}$' AND NOT workflow_luhn(code) THEN RAISE EXCEPTION 'Проверьте IMEI'; END IF;
 SELECT i.id INTO unit_id FROM "ProductSerialItem" i JOIN "SerialIdentifier" c ON c."serialId"=i.id WHERE c.value=code FOR UPDATE OF i;
 IF in_house THEN
  SELECT "sourceCustomerId" INTO STRICT customer FROM "ProductSerialItem" WHERE id=unit_id AND state='REFURBISHING' AND "warehouseId"=wf_wh(store_id,'SERVICE_PARTS');
 ELSIF code IS NOT NULL AND nullif(trim(p->>'component'),'') IS NOT NULL THEN
  SELECT ro.id INTO previous FROM "RepairOrder" ro JOIN "Store" st ON st.id=store_id WHERE ro."deviceCode"=code AND ro."componentCode"=p->>'component' AND ro.status='DELIVERED' AND NOT ro.internal AND ro."customerId"=customer
    AND ro."closedAt">now()-st."warrantyDays"*interval '1 day' ORDER BY ro."closedAt" DESC LIMIT 1;
 END IF;
 IF customer IS NULL THEN RAISE EXCEPTION 'Укажите клиента'; END IF;
 INSERT INTO "RepairOrder"(number,"storeId","customerId","serialId",device,"deviceCode",problem,status,internal,"componentCode","warrantyOf","estimateRub","intakeChecklist")
 VALUES(wf_number('Р'),store_id,customer,unit_id,p->>'device',code,p->>'problem','ACCEPTED',in_house,p->>'component',previous,
 CASE WHEN previous IS NOT NULL THEN 0 ELSE (p->>'estimateRub')::numeric END,coalesce(p->'checklist','{}')) RETURNING id,number INTO r,num;
 RETURN jsonb_build_object('repairId',r,'number',num,'warrantyOf',previous);
END $$;

-- Доверенный канал доставки читает очередь. Сотрудник, выпустивший смету,
-- получает только статус отправки. Одноразовый ключ доступен получателю ссылки.
CREATE TABLE "EstimateDelivery" (
 "repairId" uuid PRIMARY KEY REFERENCES "RepairOrder", digest text NOT NULL UNIQUE,
 token text, "amountRub" numeric(16,2) NOT NULL CHECK("amountRub">=0),
 "expiresAt" timestamptz NOT NULL, "acceptedAt" timestamptz
);
CREATE FUNCTION public.icase_estimate_accept(p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE e "EstimateDelivery"; r "RepairOrder"; ticket uuid; client_ip inet;
BEGIN
 IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Ссылка недействительна'; END IF;
 SELECT "repairId" INTO ticket FROM "EstimateDelivery" WHERE digest=wf_digest(to_jsonb(p_token));
 SELECT * INTO r FROM "RepairOrder" WHERE id=ticket FOR UPDATE;
 SELECT * INTO e FROM "EstimateDelivery" WHERE "repairId"=ticket AND digest=wf_digest(to_jsonb(p_token)) FOR UPDATE;
 IF e."repairId" IS NULL OR e."expiresAt"<=clock_timestamp() OR e."acceptedAt" IS NOT NULL OR r.status<>'AWAITING_APPROVAL' THEN RAISE EXCEPTION 'Ссылка недействительна'; END IF;
 client_ip:=inet_client_addr();
 UPDATE "EstimateDelivery" SET token=null,"acceptedAt"=clock_timestamp() WHERE "repairId"=r.id;
 UPDATE "RepairOrder" SET "approvedAt"=clock_timestamp(),"approvedRub"=e."amountRub","approvalIp"=client_ip WHERE id=r.id;
 INSERT INTO "AuditLog"("storeId",entity,"entityId",action,ip,"afterData") VALUES(r."storeId",'RepairOrder',r.id::text,'CUSTOMER_APPROVED',client_ip,jsonb_build_object('amountRub',e."amountRub"));
 RETURN jsonb_build_object('accepted',true,'amountRub',e."amountRub");
END $$;

CREATE FUNCTION wf_repair(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE r "RepairOrder"; target "RepairState":=(p->>'state')::"RepairState"; cost numeric; l uuid; v uuid; qty numeric; doc uuid; approval_token text;
BEGIN
 SELECT * INTO STRICT r FROM "RepairOrder" WHERE id=(p->>'repairId')::uuid AND "storeId"=store_id FOR UPDATE;
 IF r.status IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR') THEN RAISE EXCEPTION 'Ремонт закрыт'; END IF;
 IF p?'laborVariantId' THEN
  IF r.status<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Работы добавляются в открытый наряд'; END IF;
  qty:=(p->>'qty')::numeric;
  IF qty IS NULL OR qty<>trunc(qty) OR qty<=0 THEN RAISE EXCEPTION 'Проверьте количество работ'; END IF;
  INSERT INTO "RepairLine"("repairId","variantId","executorId",name,quantity,"priceRub","costRub")
   SELECT r.id,vv.id,wf_actor(),vv.name,qty,vv."retailPrice",qty*vv."laborCostRub" FROM "ModelVariant" vv JOIN "ProductModel" m ON m.id=vv."modelId" AND m.tracking='SERVICE' WHERE vv.id=(p->>'laborVariantId')::uuid AND vv.active RETURNING id INTO STRICT l;
  RETURN jsonb_build_object('repairLineId',l);
 END IF;
 IF p?'partVariantId' THEN
  IF r.status<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Запчасти списываются в работе'; END IF;
  SELECT vv.id INTO STRICT v FROM "ModelVariant" vv JOIN "ProductModel" m ON m.id=vv."modelId" WHERE vv.id=(p->>'partVariantId')::uuid AND vv.active AND m.tracking='BATCH_FIFO';
  qty:=(p->>'qty')::numeric;
  IF qty IS NULL OR qty<>trunc(qty) OR qty<=0 THEN RAISE EXCEPTION 'Некорректное количество запчастей'; END IF;
  INSERT INTO "RepairLine"("repairId","variantId","executorId",name,quantity,"priceRub") SELECT r.id,v,wf_actor(),name,qty,"retailPrice" FROM "ModelVariant" WHERE id=v RETURNING id INTO l;
  INSERT INTO "StockDocument"("storeId",number,kind,"createdBy") VALUES(store_id,wf_number('ЗЧ'),'ISSUE_PART',wf_actor()) RETURNING id INTO doc;
  cost:=wf_fifo(doc,wf_wh(store_id,'SERVICE_PARTS'),v,qty,null,l);
  UPDATE "RepairLine" SET "costRub"=cost WHERE id=l;
  UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
  RETURN jsonb_build_object('repairLineId',l,'costRub',cost);
 END IF;
 IF target='DELIVERED' AND NOT r.internal THEN RAISE EXCEPTION 'Выдача клиенту доступна только через чек'; END IF;
 IF target IN ('IN_PROGRESS','AWAITING_PARTS') AND r.status='AWAITING_APPROVAL' AND r."approvedAt" IS NULL THEN RAISE EXCEPTION 'Клиент ещё не согласовал смету'; END IF;
 IF target='AWAITING_APPROVAL' THEN
  cost:=coalesce((p->>'estimateRub')::numeric,r."estimateRub");
  IF r.internal OR cost IS NULL OR cost<0 OR cost<>round(cost,2) THEN RAISE EXCEPTION 'Проверьте смету для согласования'; END IF;
  approval_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  INSERT INTO "EstimateDelivery"("repairId",digest,token,"amountRub","expiresAt") VALUES(r.id,wf_digest(to_jsonb(approval_token)),approval_token,cost,clock_timestamp()+interval '72 hours')
  ON CONFLICT ("repairId") DO UPDATE SET digest=excluded.digest,token=excluded.token,"amountRub"=excluded."amountRub","expiresAt"=excluded."expiresAt","acceptedAt"=null;
  UPDATE "RepairOrder" SET "estimateRub"=cost,"approvedAt"=null,"approvedRub"=null,"approvalIp"=null WHERE id=r.id;
 END IF;
 IF target='AWAITING_APPROVAL' AND r.status=target THEN
  PERFORM wf_audit(store_id,'RepairOrder',r.id,'REISSUE_ESTIMATE',p->>'reason',null,jsonb_build_object('estimateRub',cost));
 ELSE PERFORM wf_move_repair(store_id,r.id,target,p->>'reason'); END IF;
 IF target='CANCELLED_WITHOUT_REPAIR' AND NOT r.internal THEN PERFORM wf_task(store_id,'repair-feedback-'||r.id,'Отправить клиенту запрос оценки диагностики',jsonb_build_object('repairId',r.id)); END IF;
 RETURN jsonb_build_object('repairId',r.id,'state',target);
END $$;
CREATE FUNCTION wf_serial(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE u "ProductSerialItem"; target "SerialState":=(p->>'state')::"SerialState"; wh uuid; additional numeric:=0; e text; doc uuid;
BEGIN
 SELECT i.* INTO STRICT u FROM "ProductSerialItem" i JOIN "SubWarehouse" w ON w.id=i."warehouseId" AND w."storeId"=store_id WHERE i.id=(p->>'serialId')::uuid FOR UPDATE OF i;
 IF target='OPEN_BOX' AND u.state='IN_STOCK_NEW' THEN
  SELECT "objectKey" INTO STRICT e FROM "WorkflowEvidence" WHERE id=(p->>'photoId')::uuid AND "storeId"=store_id AND kind='opening';
  UPDATE "ProductSerialItem" SET photos=array_append(photos,e) WHERE id=u.id;
  PERFORM wf_task(store_id,'reprice-'||u.id,'Переоценить вскрытое устройство',jsonb_build_object('serialId',u.id)); wh:=wf_wh(store_id,'SHOWROOM');
 ELSIF target='REFURBISHING' THEN wh:=wf_wh(store_id,'SERVICE_PARTS');
 ELSIF target='IN_STOCK_USED' AND u.state='REFURBISHING' THEN
  PERFORM 1 FROM "RepairOrder" WHERE "serialId"=u.id AND internal ORDER BY id FOR UPDATE;
  IF NOT EXISTS(SELECT FROM "RepairOrder" WHERE "serialId"=u.id AND "storeId"=store_id AND internal AND status='DELIVERED' AND "capitalizedAt" IS NULL)
    OR EXISTS(SELECT FROM "RepairOrder" WHERE "serialId"=u.id AND internal AND status NOT IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR'))
    THEN RAISE EXCEPTION 'Закройте внутренний наряд предпродажной подготовки'; END IF;
  SELECT coalesce(sum(l."costRub"),0) INTO additional FROM "RepairLine" l JOIN "RepairOrder" r ON r.id=l."repairId" WHERE r."serialId"=u.id AND r."storeId"=store_id AND r.internal AND r.status='DELIVERED' AND r."capitalizedAt" IS NULL;
  UPDATE "RepairOrder" SET "capitalizedAt"=now() WHERE "serialId"=u.id AND "storeId"=store_id AND internal AND status='DELIVERED' AND "capitalizedAt" IS NULL;
  UPDATE "ProductSerialItem" SET "purchasePriceRub"="purchasePriceRub"+additional WHERE id=u.id; wh:=wf_wh(store_id,'SHOWROOM');
 ELSIF target='DEFECTIVE' THEN wh:=wf_wh(store_id,'DEFECT_WARRANTY');
 ELSIF target IN ('WRITTEN_OFF','RETURNED_TO_SUPPLIER','DONOR_SCRAP') AND nullif(trim(p->>'reason'),'') IS NOT NULL THEN wh:=null;
 ELSE RAISE EXCEPTION 'Для этого перехода требуется соответствующий учётный документ'; END IF;
 IF wh IS DISTINCT FROM u."warehouseId" THEN
  INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","fromId","toId",reason) VALUES(store_id,wf_number('СД'),CASE WHEN wh IS NULL THEN 'WRITE_OFF' ELSE 'TRANSFER' END::"StockDocKind",wf_actor(),u."warehouseId",wh,p->>'reason') RETURNING id INTO doc;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub") VALUES(doc,u."warehouseId",u."variantId",u.id,-1,-u."purchasePriceRub");
  IF wh IS NOT NULL THEN INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub") VALUES(doc,wh,u."variantId",u.id,1,u."purchasePriceRub"+additional); END IF;
  UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 END IF;
 PERFORM wf_move_serial(store_id,u.id,target,wh,p->>'reason');
 RETURN jsonb_build_object('serialId',u.id,'state',target,'capitalizedRub',additional);
END $$;

CREATE FUNCTION wf_lookup(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog AS $$
DECLARE q text:=trim(p->>'query'); code text:=wf_identifier(q); digits text:=regexp_replace(q,'[^0-9]','','g'); result jsonb; typ text;
BEGIN
 IF coalesce(length(q),0) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Введите запрос от 1 до 160 символов'; END IF;
 IF code ~ '^[0-9]{15}$' AND NOT workflow_luhn(code) THEN RETURN jsonb_build_object('kind','invalidImei'); END IF;
 SELECT jsonb_build_object('serialId',u.id,'variantId',u."variantId",'state',u.state,'store',s.name,'canSell',coalesce(w."storeId"=store_id AND w.kind='SHOWROOM' AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX'),false),
 'reservation',CASE WHEN h."expiresAt">clock_timestamp() AND w."storeId"=store_id THEN jsonb_build_object('expiresAt',h."expiresAt",'employee',staff.name,'phone',client.phone) END) INTO result
 FROM "SerialIdentifier" c JOIN "ProductSerialItem" u ON u.id=c."serialId" LEFT JOIN "SubWarehouse" w ON w.id=u."warehouseId" LEFT JOIN "Store" s ON s.id=w."storeId"
 LEFT JOIN "SerialReservation" h ON h."serialId"=u.id LEFT JOIN "User" staff ON staff.id=h."reservedBy" LEFT JOIN "Customer" client ON client.id=h."customerId" WHERE c.value=code;
 IF FOUND OR code ~ '^[0-9]{15}$' THEN typ:='serial';
 ELSIF code ~ '^[РP]-' THEN
  typ:='repair'; SELECT jsonb_build_object('repairId',r.id,'state',r.status,'ready',r.status='READY_FOR_PICKUP','customerId',r."customerId",'dueRub',coalesce(r."finalRub",r."approvedRub",r."estimateRub",0)-coalesce((SELECT sum("amountRub") FROM "Advance" WHERE "repairId"=r.id AND "usedBy" IS NULL),0)) INTO result
  FROM "RepairOrder" r WHERE r."storeId"=store_id AND NOT r.internal AND upper(r.number)=regexp_replace(code,'^P-','Р-');
 ELSIF code ~ '^(ПЗ|[СC])-' THEN
  typ:='order'; SELECT jsonb_build_object('orderId',o.id,'state',o.state,'kind',o.kind,'customerId',o."customerId",'dueRub',coalesce((SELECT sum(quantity*"priceRub") FROM "OrderLine" WHERE "orderId"=o.id),0)-coalesce((SELECT sum("amountRub") FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL),0)) INTO result
  FROM "CustomerOrder" o WHERE o."storeId"=store_id AND upper(o.number)=regexp_replace(code,'^C-','С-');
 ELSIF q ~ '^[+()0-9 -]+$' AND digits ~ '^[78][0-9]{10}$' THEN
  typ:='customer'; SELECT jsonb_build_object('customerId',c.id,'name',c.name,'phone',c.phone,'discountPct',c."discountPct",'bonusRub',(SELECT coalesce(sum(amount),0) FROM "BonusEntry" WHERE "customerId"=c.id),
  'repairs',(SELECT coalesce(jsonb_agg(r.number),'[]') FROM "RepairOrder" r WHERE r."customerId"=c.id AND r."storeId"=store_id AND NOT r.internal AND r.status NOT IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR')),
  'orders',(SELECT coalesce(jsonb_agg(o.number),'[]') FROM "CustomerOrder" o WHERE o."customerId"=c.id AND o."storeId"=store_id AND o.state NOT IN ('COMPLETED','CANCELLED')),
  'receipts',(SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT number,total,"createdAt" FROM "Receipt" WHERE "customerId"=c.id AND "storeId"=store_id AND state='POSTED' ORDER BY "createdAt" DESC LIMIT 10)x)) INTO result
  FROM "Customer" c WHERE c.phone='+7'||right(digits,10);
 ELSE
  typ:='catalog'; SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT v.id,v.name,v."retailPrice",v.barcode,m.tracking FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId" WHERE v.active AND (v.barcode=q OR upper(v.sku)=code OR strpos(lower(v.name),lower(q))>0) ORDER BY (v.barcode=q) DESC NULLS LAST,v.name,v.id LIMIT 30)x;
 END IF;
 RETURN jsonb_build_object('kind',typ,'result',result);
END $$;

CREATE FUNCTION wf_spoil(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE v uuid; sh uuid; doc uuid; cost numeric; spoiled_qty numeric; services numeric; q numeric:=(p->>'qty')::numeric;
BEGIN
 SELECT id INTO STRICT sh FROM "CashShift" WHERE "storeId"=store_id AND "closedAt" IS NULL FOR SHARE;
 SELECT vv.id INTO STRICT v FROM "ModelVariant" vv JOIN "ProductModel" m ON m.id=vv."modelId" AND m.tracking='CONSUMABLE_SHEET' WHERE vv.id=(p->>'variantId')::uuid;
 IF nullif(trim(p->>'reason'),'') IS NULL THEN RAISE EXCEPTION 'Укажите причину брака'; END IF;
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","shiftId",reason) VALUES(store_id,wf_number('БР'),'WRITE_OFF',wf_actor(),sh,p->>'reason') RETURNING id INTO doc;
 cost:=wf_fifo(doc,wf_wh(store_id,'SHOWROOM'),v,q);
 INSERT INTO "ConsumableLog"("movementId",spoiled,reason,"userId") SELECT id,true,p->>'reason',wf_actor() FROM "StockMovement" WHERE "documentId"=doc;
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 SELECT coalesce(-sum(m.quantity),0) INTO spoiled_qty FROM "StockMovement" m JOIN "ConsumableLog" c ON c."movementId"=m.id AND c.spoiled JOIN "StockDocument" d ON d.id=m."documentId" WHERE d."shiftId"=sh AND m."variantId"=v;
 SELECT coalesce(sum(l.quantity),0) INTO services FROM "ReceiptItem" l JOIN "Receipt" t ON t.id=l."receiptId" AND t.state='POSTED' JOIN "ConsumableRecipe" cr ON cr."serviceVariantId"=l."variantId" WHERE t."shiftId"=sh AND cr."materialVariantId"=v AND l.kind IN ('SALE_ITEM','PREORDER_COMPLETE','SITE_ORDER_COMPLETE');
 IF spoiled_qty>services*.05 THEN PERFORM wf_task(store_id,'spoil-'||sh||'-'||v,'Проверить брак плёнки за смену',jsonb_build_object('spoiled',spoiled_qty,'services',services)); END IF;
 RETURN jsonb_build_object('documentId',doc,'costRub',cost);
END $$;

CREATE FUNCTION wf_encash(store_id uuid,p jsonb,confirming boolean) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE e "Encashment"; source "Wallet"; dest uuid; available numeric; txn uuid;
BEGIN
 IF confirming THEN
  IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2' THEN RAISE EXCEPTION 'Для подтверждения инкассации нужен второй фактор'; END IF;
  SELECT ec.* INTO STRICT e FROM "Encashment" ec JOIN "Wallet" w ON w.id=ec."sourceWalletId" AND w."storeId"=store_id WHERE ec.id=(p->>'id')::uuid AND ec.state='PENDING' FOR UPDATE OF ec;
  IF e."offeredBy"=wf_actor() THEN RAISE EXCEPTION 'Подтверждение выполняет другой сотрудник'; END IF;
 ELSE
  e."sourceWalletId":=(p->>'from')::uuid; e."targetWalletId":=(p->>'to')::uuid; e.amount:=(p->>'amount')::numeric;
  IF e.amount IS NULL OR e.amount<=0 OR (p->>'amount')::numeric<>round((p->>'amount')::numeric,2) THEN RAISE EXCEPTION 'Некорректная сумма инкассации'; END IF;
 END IF;
 SELECT * INTO STRICT source FROM "Wallet" WHERE id=e."sourceWalletId" AND "storeId"=store_id AND active AND currency='RUB' AND kind='KKT_CASH' FOR UPDATE;
 SELECT id INTO STRICT dest FROM "Wallet" WHERE id=e."targetWalletId" AND "storeId"=store_id AND active AND currency='RUB' AND kind='SAFE_CASH' FOR UPDATE;
 SELECT source."openingBalance"+coalesce(sum("amountRub"),0) INTO available FROM "LedgerEntry" WHERE "walletId"=source.id;
 IF available<e.amount THEN RAISE EXCEPTION 'Недостаточно денег в кассе'; END IF;
 IF confirming THEN
  INSERT INTO "FinancialTransaction"(kind,"userId","amountRub",reason) VALUES('TRANSFER',wf_actor(),0,'Инкассация') RETURNING id INTO txn;
  INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(txn,source.id,-e.amount,1,-e.amount),(txn,dest,e.amount,1,e.amount);
  UPDATE "Encashment" SET state='CONFIRMED',"confirmedBy"=wf_actor(),"confirmedAt"=now(),"transactionId"=txn WHERE id=e.id;
 ELSE
  INSERT INTO "Encashment"("sourceWalletId","targetWalletId","offeredBy",amount) VALUES(source.id,dest,wf_actor(),e.amount) RETURNING id INTO e.id;
 END IF;
 RETURN jsonb_build_object('id',e.id,'state',CASE WHEN confirming THEN 'CONFIRMED' ELSE 'PENDING' END);
END $$;

CREATE FUNCTION wf_maintenance(store_id uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE row record; expired int:=0; reminders int:=0;
BEGIN
 DELETE FROM "OrderBatchHold" h USING "SubWarehouse" w WHERE h."warehouseId"=w.id AND w."storeId"=store_id AND h."expiresAt"<=clock_timestamp();
 FOR row IN SELECT "serialId" id FROM "SerialReservation" WHERE "storeId"=store_id AND "expiresAt"<=clock_timestamp() ORDER BY "serialId" LOOP
  PERFORM wf_release_expired(row.id); expired:=expired+1;
 END LOOP;
 FOR row IN SELECT id,number,"readyAt" FROM "RepairOrder" WHERE "storeId"=store_id AND NOT internal AND status='READY_FOR_PICKUP' AND "readyAt"<now()-interval '14 days' LOOP
  PERFORM wf_task(store_id,'overdue-'||row.id,'Позвонить по просроченной выдаче '||row.number);
  IF row."readyAt"<now()-interval '45 days' THEN PERFORM wf_task(store_id,'storage-'||row.id,'Уведомить клиента об условиях хранения',jsonb_build_object('repairId',row.id)); END IF; reminders:=reminders+1;
 END LOOP;
 RETURN jsonb_build_object('released',expired,'overdue',reminders);
END $$;
CREATE FUNCTION wf_register_evidence(store_id uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE client uuid:=(p->>'customerId')::uuid; path text:=p->>'objectKey'; category text:=p->>'kind'; exists_object boolean; evidence uuid;
BEGIN
 IF client IS NULL OR path IS NULL OR split_part(path,'/',1)<>store_id::text OR split_part(path,'/',2)<>client::text OR split_part(path,'/',3)<>wf_actor()::text OR
    path !~ '^[0-9a-f-]+/[0-9a-f-]+/[0-9a-f-]+/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|pdf)$' OR (category<>'contract' AND path ~ '\.pdf$') THEN RAISE EXCEPTION 'Некорректная ссылка на вложение'; END IF;
 IF to_regclass('storage.objects') IS NULL THEN RAISE EXCEPTION 'Хранилище вложений не подключено'; END IF;
 EXECUTE 'SELECT EXISTS(SELECT FROM storage.objects WHERE bucket_id=$1 AND name=$2 AND owner_id::text=$3)' INTO exists_object USING 'icase-workflow-evidence',path,wf_actor()::text;
 IF NOT exists_object THEN RAISE EXCEPTION 'Загрузка файла не подтверждена'; END IF;
 INSERT INTO "WorkflowEvidence"("storeId","customerId",kind,"objectKey") VALUES(store_id,client,category,path) RETURNING id INTO evidence;
 RETURN jsonb_build_object('evidenceId',evidence);
END $$;

INSERT INTO "RolePermission"(role,permission)
 SELECT x.role::"Role",unnest(x.actions) FROM (VALUES
 ('OWNER',ARRAY['lookup','checkout','advance','reserve','receive','transfer_dispatch','transfer_receive','repair_intake','repair','serial','open_box','evidence','approve','spoil','maintenance','encash_offer','encash_confirm']),
 ('MANAGER',ARRAY['lookup','checkout','advance','reserve','receive','transfer_dispatch','transfer_receive','repair_intake','repair','serial','open_box','evidence','approve','spoil','maintenance','encash_offer','encash_confirm']),
 ('SELLER',ARRAY['lookup','repair_intake','checkout','advance','reserve','open_box','evidence','spoil','encash_offer']),
 ('MASTER',ARRAY['repair_intake','repair','spoil']),
 ('STOREKEEPER',ARRAY['receive','transfer_dispatch','transfer_receive','serial','open_box','evidence','maintenance'])) x(role,actions)
 ON CONFLICT DO NOTHING;

CREATE FUNCTION public.icase_workflow(p_store uuid,p_action text,p jsonb,p_request uuid DEFAULT null) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; result jsonb; approval uuid; fingerprint text:=wf_digest(p);
BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' THEN RAISE EXCEPTION 'Ожидается объект операции'; END IF;
 IF NOT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active JOIN "Store" s ON s.id=sr."storeId" AND s.active
  JOIN "RolePermission" rp ON rp.role=sr.role AND rp.permission=p_action WHERE sr."storeId"=p_store AND sr."userId"=actor) THEN RAISE EXCEPTION 'Нет доступа к операции на этой точке' USING ERRCODE='42501'; END IF;
 IF jsonb_path_exists(p, '$.** ? (@ == "NaN" || @ == "Infinity" || @ == "-Infinity")') THEN RAISE EXCEPTION 'Ожидается конечное числовое значение'; END IF;
 IF p_action='lookup' THEN RETURN wf_lookup(p_store,p); END IF;
 IF p_request IS NULL THEN RAISE EXCEPTION 'Передайте уникальный ключ запроса'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>p_action OR prior.digest<>fingerprint THEN RAISE EXCEPTION 'Ключ запроса уже привязан к другой операции'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 CASE p_action
 WHEN 'checkout' THEN result:=wf_checkout(p_store,p_request,p);
 WHEN 'receive' THEN result:=wf_receive(p_store,p);
 WHEN 'transfer_dispatch' THEN result:=wf_transfer(p_store,p,false);
 WHEN 'transfer_receive' THEN result:=wf_transfer(p_store,p,true);
 WHEN 'reserve' THEN IF p?'orderLineId' THEN result:=wf_reserve_quantity(p_store,p); ELSE result:=wf_reserve(p_store,p); END IF;
 WHEN 'advance' THEN result:=wf_advance(p_store,p_request,p);
 WHEN 'repair_intake' THEN result:=wf_intake(p_store,p);
 WHEN 'repair' THEN result:=wf_repair(p_store,p);
 WHEN 'serial' THEN result:=wf_serial(p_store,p);
 WHEN 'open_box' THEN result:=wf_serial(p_store,p||'{"state":"OPEN_BOX"}');
 WHEN 'evidence' THEN result:=wf_register_evidence(p_store,p);
 WHEN 'encash_offer' THEN result:=wf_encash(p_store,p,false);
 WHEN 'encash_confirm' THEN result:=wf_encash(p_store,p,true);
 WHEN 'spoil' THEN result:=wf_spoil(p_store,p);
 WHEN 'maintenance' THEN result:=wf_maintenance(p_store);
 WHEN 'approve' THEN
  IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2' THEN RAISE EXCEPTION 'Для согласования нужен второй фактор'; END IF;
  IF coalesce(p->>'purpose','') NOT IN ('CASH_REFUND','BONUS_REVIEW','DISCOUNT','TRADE_IN_OVERRIDE') OR jsonb_typeof(p->'payload') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Некорректный предмет согласования'; END IF;
  INSERT INTO "WorkflowApproval"("storeId","approvedBy",purpose,digest,"expiresAt") VALUES(p_store,actor,p->>'purpose',wf_digest(p->'payload'),clock_timestamp()+interval '10 minutes') RETURNING id INTO approval;
  result:=jsonb_build_object('approvalId',approval);
 ELSE RAISE EXCEPTION 'Неизвестная операция';
 END CASE;
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,p_action,fingerprint,result);
 PERFORM wf_audit(p_store,'WorkflowRequest',p_request,upper(p_action),null,null,result);
 RETURN result;
END $$;
-- Запускается владельцем задания. При наличии pg_cron регистрируется один таймер.
CREATE FUNCTION wf_tick() RETURNS void LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE s uuid; BEGIN
 FOR s IN SELECT id FROM "Store" WHERE active ORDER BY id LOOP PERFORM wf_maintenance(s); END LOOP;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_extension WHERE extname='pg_cron') AND current_database()=coalesce(nullif(current_setting('cron.database_name',true),''),'postgres') THEN
  EXECUTE $job$SELECT cron.schedule('icase-workflow-maintenance','*/5 * * * *','select icase_next.wf_tick()')$job$;
 END IF;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA icase_next FROM PUBLIC;
REVOKE ALL ON FUNCTION public.icase_workflow(uuid,text,jsonb,uuid),public.icase_estimate_accept(text) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON SCHEMA icase_next FROM %I',r);
   EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA icase_next FROM %I',r);
   EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA icase_next FROM %I',r);
   EXECUTE format('REVOKE ALL ON FUNCTION public.icase_workflow(uuid,text,jsonb,uuid),public.icase_estimate_accept(text) FROM %I',r);
   IF r IN ('anon','authenticated') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.icase_estimate_accept(text) TO %I',r); END IF;
  END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN GRANT EXECUTE ON FUNCTION public.icase_workflow(uuid,text,jsonb,uuid) TO authenticated; END IF;
END $$;
COMMIT;

BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
CREATE TABLE "WarehouseTransfer" (
 "dispatchId" uuid PRIMARY KEY REFERENCES "StockDocument",
 "receiptId" uuid UNIQUE REFERENCES "StockDocument",
 "sourceStoreId" uuid NOT NULL REFERENCES "Store", "targetStoreId" uuid NOT NULL REFERENCES "Store",
 "variantId" uuid NOT NULL REFERENCES "ModelVariant", "serialId" uuid, "previousState" "SerialState",
 quantity numeric(14,3) NOT NULL CHECK(quantity>0),
 FOREIGN KEY ("serialId","variantId") REFERENCES "ProductSerialItem"(id,"variantId"),
 CHECK ("sourceStoreId"<>"targetStoreId"),
 CHECK (("serialId" IS NULL AND "previousState" IS NULL) OR
  ("serialId" IS NOT NULL AND "previousState" IS NOT NULL AND quantity=1))
);
CREATE INDEX warehouse_transfer_source ON "WarehouseTransfer"("sourceStoreId");
CREATE INDEX warehouse_transfer_target ON "WarehouseTransfer"("targetStoreId");
REVOKE ALL ON "WarehouseTransfer" FROM PUBLIC;

CREATE FUNCTION wf_stock_operator(s uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" r JOIN "Store" st ON st.id=r."storeId" AND st.active
   JOIN "User" u ON u.id=r."userId" AND u.active
   WHERE r."storeId"=s AND r."userId"=wf_actor() AND r.role IN ('OWNER','MANAGER','STOREKEEPER'))
$$;
REVOKE ALL ON FUNCTION wf_stock_operator(uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_inventory_ops(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE result jsonb; off integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0))); requested_kind text:=coalesce(p->>'kind','');
BEGIN
 IF NOT wf_stock_operator(p_store) THEN RAISE EXCEPTION 'Нет доступа к складу точки' USING ERRCODE='42501'; END IF;
 IF p_view='inventoryDestinations' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.name) ORDER BY d.name,d.id),'[]') INTO result
  FROM "Store" s JOIN "Store" d ON d.id<>s.id AND d."isTest"=s."isTest"
   WHERE s.id=p_store AND (s."isTest" OR s."workflowUiEnabled") AND d.active AND (d."workflowUiEnabled" OR d."isTest");
 ELSIF p_view='inventoryTransfers' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY (r."receiptId" IS NULL) DESC,r."postedAt" DESC,r.id),'[]') INTO result FROM (
   SELECT d.id,d.number,d."postedAt",t.quantity,t."receiptId",v.name,v.sku,
     src.name source,dst.name target,serial.code,r.number "receiptNumber",p_store=t."targetStoreId" incoming
   FROM "WarehouseTransfer" t
   JOIN "StockDocument" d ON d.id=t."dispatchId"
   JOIN "Store" src ON src.id=t."sourceStoreId" JOIN "Store" dst ON dst.id=t."targetStoreId"
   JOIN "ModelVariant" v ON v.id=t."variantId" LEFT JOIN "StockDocument" r ON r.id=t."receiptId"
   LEFT JOIN LATERAL (SELECT c.value code FROM "SerialIdentifier" c WHERE c."serialId"=t."serialId" ORDER BY c.kind LIMIT 1) serial ON true
   WHERE p_store IN (t."sourceStoreId",t."targetStoreId")
   ORDER BY (t."receiptId" IS NULL) DESC,d."postedAt" DESC,d.id LIMIT 51 OFFSET off
  )r;
 ELSIF p_view='inventoryJournal' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r."postedAt" DESC,r.id),'[]') INTO result FROM (
   SELECT d.id,d.number,d.kind,d.invoice,d.reason,d."postedAt" FROM "StockDocument" d
   WHERE d."storeId"=p_store AND d.state='POSTED' AND (requested_kind='' OR d.kind::text=requested_kind)
   ORDER BY d."postedAt" DESC,d.id LIMIT 51 OFFSET off
  )r;
 ELSIF p_view='inventoryCount' THEN
  SELECT jsonb_build_object('number',d.number,'reason',d.reason,'postedAt',d."postedAt",'lines',
   (SELECT coalesce(jsonb_agg(jsonb_build_object('name',v.name,'expected',l.expected,'counted',l.counted,
      'difference',l.counted-l.expected) ORDER BY v.name,l.id),'[]')
    FROM "StocktakeLine" l JOIN "ModelVariant" v ON v.id=l."variantId" WHERE l."stocktakeId"=c.id))
  INTO result FROM "StockDocument" d JOIN "Stocktake" c ON c."documentId"=d.id
  WHERE d.id=(p->>'id')::uuid AND d."storeId"=p_store AND d.kind='STOCKTAKE' AND d.state='POSTED';
  IF NOT FOUND THEN RAISE EXCEPTION 'Ведомость не найдена на этой точке' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Неизвестный раздел склада';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_inventory_move(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE t "WarehouseTransfer"; st "Store"; from_wh uuid; to_wh uuid; dst uuid; v uuid; doc uuid; doc_no text; lot uuid; model "Tracking";
 actor uuid:=wf_actor(); fingerprint text; prior "WorkflowRequest"; unit "ProductSerialItem"; kind text; qty numeric; take record;
 result jsonb; sum_received numeric:=0; label text;
BEGIN
 IF NOT wf_stock_operator(p_store) THEN RAISE EXCEPTION 'Нет доступа к складу точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p_action NOT IN ('dispatch','receive') OR p_action IS NULL
  THEN RAISE EXCEPTION 'Неверная операция'; END IF;
 fingerprint:=wf_digest(p);
 dst:=CASE WHEN p_action='dispatch' THEN (p->>'targetStoreId')::uuid ELSE p_store END;
 -- Lock stores in one order before touching lots or documents. The pause/cutover waits on these locks.
 PERFORM 1 FROM "Store" WHERE id IN (p_store,dst) ORDER BY id FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>('warehouse_'||p_action) OR prior.digest<>fingerprint THEN
   RAISE EXCEPTION 'Ключ занят другой операцией';
  END IF;
  RETURN prior.result;
 END IF;
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active AND ("isTest" OR "workflowUiEnabled");
 IF NOT FOUND THEN RAISE EXCEPTION 'Рабочая точка не принимает складские операции' USING ERRCODE='42501'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);

 IF p_action='dispatch' THEN
  IF dst=p_store OR NOT EXISTS(SELECT FROM "Store" d WHERE d.id=dst AND d.active AND d."isTest"=st."isTest" AND (d."isTest" OR d."workflowUiEnabled"))
     THEN RAISE EXCEPTION 'Выберите другую точку с включённым новым учётом'; END IF;
  from_wh:=wf_wh(p_store,'SHOWROOM'); to_wh:=wf_wh(dst,'IN_TRANSIT');
  kind:=p->>'tracking';
  label:=nullif(btrim(p->>'reason'),'');
  IF length(label)>500 THEN RAISE EXCEPTION 'Комментарий не должен превышать 500 символов'; END IF;
  IF kind='SERIALIZED' THEN
   SELECT u.* INTO unit FROM "ProductSerialItem" u JOIN "SerialIdentifier" c ON c."serialId"=u.id
   WHERE c.value=wf_identifier(p->>'code') AND u."warehouseId"=from_wh AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX')
   FOR UPDATE OF u;
   IF NOT FOUND THEN RAISE EXCEPTION 'Экземпляр не найден среди свободных устройств торгового зала'; END IF;
   v:=unit."variantId"; qty:=1;
  ELSE
   v:=(p->>'variantId')::uuid;
   SELECT m.tracking INTO model FROM "ModelVariant" a JOIN "ProductModel" m ON m.id=a."modelId" WHERE a.id=v AND a.active;
   IF model IS NULL OR model NOT IN ('BATCH_FIFO','CONSUMABLE_SHEET') THEN RAISE EXCEPTION 'Выберите количественный товар'; END IF;
   IF coalesce(p->>'quantity','') !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' THEN RAISE EXCEPTION 'Укажите количество товара'; END IF;
   qty:=(p->>'quantity')::numeric;
   IF qty<=0 OR qty>1000000 OR (model='BATCH_FIFO' AND trunc(qty)<>qty) THEN RAISE EXCEPTION 'Проверьте количество товара'; END IF;
  END IF;
  INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","fromId","toId",reason)
   VALUES(p_store,wf_number('ПМ'),'TRANSFER',actor,from_wh,to_wh,label) RETURNING id,number INTO doc,doc_no;
  IF unit.id IS NOT NULL THEN
   INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub") VALUES
    (doc,from_wh,v,unit.id,-1,-unit."purchasePriceRub"),(doc,to_wh,v,unit.id,1,unit."purchasePriceRub");
   PERFORM wf_move_serial(p_store,unit.id,'IN_TRANSIT',to_wh,'Отправка по документу '||doc_no);
  ELSE
   PERFORM wf_fifo(doc,from_wh,v,qty);
   FOR take IN SELECT -m.quantity quantity,-m."costRub" cost
    FROM "StockMovement" m JOIN "BatchStock" b ON b.id=m."batchId" WHERE m."documentId"=doc AND m.quantity<0
    ORDER BY b."receivedAt",b.id
   LOOP
    INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
     VALUES(v,to_wh,doc,clock_timestamp(),take.quantity,take.quantity,take.cost,'RUB',1,take.cost/take.quantity,take.cost) RETURNING id INTO lot;
    INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId",quantity,"costRub") VALUES(doc,to_wh,v,lot,take.quantity,take.cost);
   END LOOP;
  END IF;
  INSERT INTO "WarehouseTransfer"("dispatchId","sourceStoreId","targetStoreId","variantId","serialId","previousState",quantity)
   VALUES(doc,p_store,dst,v,unit.id,unit.state,qty);
  result:=jsonb_build_object('id',doc,'number',doc_no,'state','IN_TRANSIT');
 ELSE
  SELECT * INTO t FROM "WarehouseTransfer" WHERE "dispatchId"=(p->>'id')::uuid AND "targetStoreId"=p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Входящее перемещение не найдено на этой точке' USING ERRCODE='42501'; END IF;
  IF t."receiptId" IS NOT NULL THEN RAISE EXCEPTION 'Перемещение уже принято'; END IF;
  IF t."serialId" IS NULL THEN
   IF coalesce(p->>'counted','') !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' OR (p->>'counted')::numeric IS DISTINCT FROM t.quantity THEN
    RAISE EXCEPTION 'Фактическое количество не совпадает с отправкой. Перемещение остаётся в пути';
   END IF;
  END IF;
  from_wh:=wf_wh(p_store,'IN_TRANSIT'); to_wh:=wf_wh(p_store,'SHOWROOM'); v:=t."variantId";
  INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","fromId","toId",reason)
   VALUES(p_store,wf_number('ПМ'),'TRANSFER',actor,from_wh,to_wh,'Подтверждение перемещения') RETURNING id,number INTO doc,doc_no;
  IF t."serialId" IS NOT NULL THEN
   SELECT * INTO unit FROM "ProductSerialItem" WHERE id=t."serialId" AND "warehouseId"=from_wh AND state='IN_TRANSIT' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Экземпляр не числится в пути'; END IF;
   IF NOT EXISTS(SELECT FROM "SerialIdentifier" c WHERE c."serialId"=unit.id AND c.value=wf_identifier(p->>'code'))
    THEN RAISE EXCEPTION 'Код не совпадает с отправленным экземпляром'; END IF;
   INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub") VALUES
    (doc,from_wh,v,unit.id,-1,-unit."purchasePriceRub"),(doc,to_wh,v,unit.id,1,unit."purchasePriceRub");
   PERFORM wf_move_serial(p_store,unit.id,t."previousState",to_wh,'Принято по документу '||doc_no);
  ELSE
   PERFORM wf_lock_variant(to_wh,v);
   FOR take IN SELECT * FROM "BatchStock" WHERE "warehouseId"=from_wh AND "receiveId"=t."dispatchId" AND "variantId"=v
    ORDER BY "receivedAt",id FOR UPDATE
   LOOP
    IF take.remaining<>take."receivedQty" THEN RAISE EXCEPTION 'Остаток партии в пути изменился'; END IF;
    UPDATE "BatchStock" SET remaining=0 WHERE id=take.id;
    INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
     VALUES(v,to_wh,doc,clock_timestamp(),take.remaining,take.remaining,take."sourceAmount",take.currency,take."exchangeRate",take."unitCostRub",take."lotCostRub") RETURNING id INTO lot;
    INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId",quantity,"costRub") VALUES
     (doc,from_wh,v,take.id,-take.remaining,-take."lotCostRub"),(doc,to_wh,v,lot,take.remaining,take."lotCostRub");
    sum_received:=sum_received+take.remaining;
   END LOOP;
   IF sum_received<>t.quantity THEN RAISE EXCEPTION 'Количество в пути не совпадает с отправкой'; END IF;
  END IF;
  UPDATE "WarehouseTransfer" SET "receiptId"=doc WHERE "dispatchId"=t."dispatchId";
  result:=jsonb_build_object('id',t."dispatchId",'receiptId',doc,'number',doc_no,'state','RECEIVED');
 END IF;
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'warehouse_'||p_action,fingerprint,result);
 PERFORM wf_audit(p_store,'StockDocument',doc,upper('transfer_'||p_action),label,null,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_inventory_move(uuid,text,jsonb,uuid),public.icase_inventory_ops(uuid,text,jsonb) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_inventory_move(uuid,text,jsonb,uuid),public.icase_inventory_ops(uuid,text,jsonb) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

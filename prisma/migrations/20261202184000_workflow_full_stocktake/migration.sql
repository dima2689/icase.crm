BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
ALTER TABLE "Stocktake" ADD COLUMN "fullSnapshot" text, ADD COLUMN "cancelledAt" timestamptz,
 ADD COLUMN revision integer NOT NULL DEFAULT 0;
ALTER TABLE "StocktakeLine" ADD COLUMN "unitCost" numeric(16,2) CHECK("unitCost">=0);
CREATE UNIQUE INDEX stocktake_one_draft ON "Stocktake"("warehouseId")
 WHERE "fullSnapshot" IS NOT NULL AND "cancelledAt" IS NULL AND "closedAt" IS NULL;
CREATE INDEX stocktake_movement_warehouse ON "StockMovement"("warehouseId");
CREATE INDEX stocktake_lines_header ON "StocktakeLine"("stocktakeId");

CREATE FUNCTION wf_full_stocktake_snapshot(w uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT wf_digest(jsonb_build_array(
  (SELECT count(*) FROM "StockMovement" m WHERE m."warehouseId"=w),
  (SELECT jsonb_agg(jsonb_build_array(b.id,b.remaining) ORDER BY b.id) FROM "BatchStock" b WHERE b."warehouseId"=w AND b.remaining>0),
  (SELECT jsonb_agg(jsonb_build_array(u.id,u."variantId",u.state) ORDER BY u.id) FROM "ProductSerialItem" u WHERE u."warehouseId"=w)
 ))
$$;
REVOKE ALL ON FUNCTION wf_full_stocktake_snapshot(uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_stocktake(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE stock "Stocktake"; wh uuid; s text:=left(lower(btrim(coalesce(p->>'q',''))),160);
 f text:=coalesce(p->>'filter',''); off integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0))); result jsonb;
BEGIN
 IF NOT wf_stock_operator(p_store) THEN RAISE EXCEPTION 'Нет доступа к складу точки' USING ERRCODE='42501'; END IF;
 wh:=wf_wh(p_store,'SHOWROOM');
 IF p_view='fullcountDraft' THEN
  SELECT * INTO stock FROM "Stocktake" WHERE "warehouseId"=wh AND "fullSnapshot" IS NOT NULL AND "cancelledAt" IS NULL AND "closedAt" IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('id',stock.id,'revision',stock.revision,'startedAt',stock."startedAt",
   'total',count(*),'pending',count(*) FILTER (WHERE counted IS NULL),'diff',count(*) FILTER (WHERE counted<>expected),
   'serialMissing',count(*) FILTER (WHERE "serialId" IS NOT NULL AND counted=0),'stale',stock."fullSnapshot"<>wf_full_stocktake_snapshot(wh))
  INTO result FROM "StocktakeLine" WHERE "stocktakeId"=stock.id;
 ELSIF p_view='fullcountLines' THEN
  SELECT * INTO stock FROM "Stocktake" WHERE id=(p->>'id')::uuid AND "warehouseId"=wh AND "fullSnapshot" IS NOT NULL AND "cancelledAt" IS NULL AND "closedAt" IS NULL;
  IF NOT FOUND THEN RETURN '[]'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name,x.code NULLS FIRST,x.id),'[]') INTO result FROM (
   SELECT l.id,v.id "variantId",v.name,v.barcode,v.sku,m.tracking,l.expected,l.counted,l."unitCost",sc.code
   FROM "StocktakeLine" l JOIN "ModelVariant" v ON v.id=l."variantId" JOIN "ProductModel" m ON m.id=v."modelId"
   LEFT JOIN LATERAL (SELECT c.value code FROM "SerialIdentifier" c WHERE c."serialId"=l."serialId" ORDER BY c.kind LIMIT 1) sc ON true
   WHERE l."stocktakeId"=stock.id AND (f='' OR (f='pending' AND l.counted IS NULL) OR (f='diff' AND l.counted<>l.expected))
    AND (s='' OR strpos(lower(v.name),s)>0 OR lower(v.sku)=s OR lower(v.barcode)=s OR EXISTS(
      SELECT FROM "SerialIdentifier" c WHERE c."serialId"=l."serialId" AND lower(c.value)=s))
   ORDER BY v.name,sc.code NULLS FIRST,l.id LIMIT 51 OFFSET off
  )x;
 ELSE RAISE EXCEPTION 'Неизвестный раздел инвентаризации';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_stocktake_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE stock "Stocktake"; line "StocktakeLine"; wh uuid; doc uuid; doc_no text; lot uuid; v uuid; value numeric; unit_cost numeric;
 shift_qty numeric; total_expense numeric:=0; total numeric; reason text; actor uuid:=wf_actor(); tracking "Tracking"; target uuid;
 prior "WorkflowRequest"; fingerprint text; signature text; req_action text:='fullcount_'||p_action; missing int; result jsonb;
BEGIN
 IF NOT wf_stock_operator(p_store) THEN RAISE EXCEPTION 'Нет доступа к складу точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p_action IS NULL
 THEN RAISE EXCEPTION 'Недействительный запрос инвентаризации'; END IF;
 fingerprint:=wf_digest(p);
 PERFORM 1 FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>req_action OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF NOT EXISTS(SELECT FROM "Store" WHERE id=p_store AND active AND ("isTest" OR "workflowUiEnabled"))
  THEN RAISE EXCEPTION 'Рабочая точка не принимает складские операции' USING ERRCODE='42501'; END IF;
 wh:=wf_wh(p_store,'SHOWROOM');
 PERFORM set_config('icase.workflow_request',p_request::text,true);

 IF p_action='start' THEN
  -- Short barrier only while taking the snapshot, never during a physical count.
  BEGIN
   LOCK TABLE "BatchStock","ProductSerialItem","StockMovement" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'Идёт складская операция. Повторите через несколько секунд'; END;
  IF EXISTS(SELECT FROM "Stocktake" WHERE "warehouseId"=wh AND "fullSnapshot" IS NOT NULL AND "closedAt" IS NULL AND "cancelledAt" IS NULL)
   THEN RAISE EXCEPTION 'Пересчёт уже открыт. Откройте существующий черновик'; END IF;
  signature:=wf_full_stocktake_snapshot(wh);
  INSERT INTO "Stocktake"("warehouseId","startedBy","fullSnapshot") VALUES(wh,actor,signature) RETURNING * INTO stock;
  INSERT INTO "StocktakeLine"("stocktakeId","variantId",expected)
   SELECT stock.id,b."variantId",sum(b.remaining) FROM "BatchStock" b WHERE b."warehouseId"=wh AND b.remaining>0 GROUP BY b."variantId";
  INSERT INTO "StocktakeLine"("stocktakeId","variantId","serialId",expected)
   SELECT stock.id,u."variantId",u.id,1 FROM "ProductSerialItem" u WHERE u."warehouseId"=wh;
 ELSE
  SELECT * INTO stock FROM "Stocktake" WHERE id=(p->>'id')::uuid AND "warehouseId"=wh AND "fullSnapshot" IS NOT NULL
   AND "closedAt" IS NULL AND "cancelledAt" IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Активный черновик не найден на этой точке' USING ERRCODE='42501'; END IF;
  IF stock.revision IS DISTINCT FROM (p->>'revision')::integer THEN RAISE EXCEPTION 'Черновик изменился. Обновите список'; END IF;
  CASE p_action
  WHEN 'scan' THEN
   SELECT l.* INTO line FROM "StocktakeLine" l JOIN "SerialIdentifier" c ON c."serialId"=l."serialId"
    WHERE l."stocktakeId"=stock.id AND c.value=wf_identifier(p->>'code');
   IF NOT FOUND THEN RAISE EXCEPTION 'Серийного номера нет в снимке торгового зала. Проверьте склад и документ приёмки'; END IF;
   UPDATE "StocktakeLine" SET counted=1 WHERE id=line.id;
   result:=jsonb_build_object('already',line.counted IS NOT DISTINCT FROM 1::numeric);
  WHEN 'missing' THEN
   UPDATE "StocktakeLine" SET counted=0 WHERE id=(p->>'lineId')::uuid AND "stocktakeId"=stock.id AND "serialId" IS NOT NULL RETURNING * INTO line;
   IF NOT FOUND THEN RAISE EXCEPTION 'Серийная позиция не найдена'; END IF;
  WHEN 'quantity' THEN
   target:=(p->>'lineId')::uuid;
   IF target IS NOT NULL THEN
    SELECT * INTO line FROM "StocktakeLine" WHERE id=target AND "stocktakeId"=stock.id AND "serialId" IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Количественная позиция не найдена'; END IF;
    v:=line."variantId";
   ELSE
    v:=(p->>'variantId')::uuid;
    IF EXISTS(SELECT FROM "StocktakeLine" WHERE "stocktakeId"=stock.id AND "variantId"=v AND "serialId" IS NULL)
     THEN RAISE EXCEPTION 'Позиция уже есть в черновике. Откройте её в списке'; END IF;
   END IF;
   SELECT m.tracking INTO tracking FROM "ModelVariant" w JOIN "ProductModel" m ON m.id=w."modelId"
     WHERE w.id=v AND (target IS NOT NULL OR w.active);
   IF tracking IS NULL OR tracking NOT IN ('BATCH_FIFO','CONSUMABLE_SHEET')
    OR coalesce(p->>'quantity','') !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' THEN RAISE EXCEPTION 'Укажите товар и фактическое количество'; END IF;
   value:=(p->>'quantity')::numeric;
   IF value>1000000 OR (value<>trunc(value) AND tracking='BATCH_FIFO') THEN RAISE EXCEPTION 'Проверьте количество'; END IF;
   IF value>coalesce(line.expected,0) THEN
    IF coalesce(p->>'unitCost','') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'Укажите себестоимость единицы излишка'; END IF;
    unit_cost:=(p->>'unitCost')::numeric;
   END IF;
   IF target IS NULL THEN
    IF value<=0 THEN RAISE EXCEPTION 'Количество найденного излишка должно быть больше нуля'; END IF;
    INSERT INTO "StocktakeLine"("stocktakeId","variantId",expected,counted,"unitCost") VALUES(stock.id,v,0,value,unit_cost);
   ELSE UPDATE "StocktakeLine" SET counted=value,"unitCost"=unit_cost WHERE id=target;
   END IF;
  WHEN 'cancel' THEN
   UPDATE "Stocktake" SET "cancelledAt"=now() WHERE id=stock.id;
  WHEN 'post' THEN
   reason:=nullif(btrim(p->>'reason'),'');
   IF reason IS NULL OR length(reason)>500 THEN RAISE EXCEPTION 'Укажите основание (до 500 символов)'; END IF;
   IF EXISTS(SELECT FROM "StocktakeLine" WHERE "stocktakeId"=stock.id AND counted IS NULL)
    THEN RAISE EXCEPTION 'Зафиксируйте результат по всем позициям, в том числе нулевой'; END IF;
   SELECT count(*) INTO missing FROM "StocktakeLine" WHERE "stocktakeId"=stock.id AND "serialId" IS NOT NULL AND counted=0;
   IF missing>0 AND (p->'confirmSerialReview') IS DISTINCT FROM 'true'::jsonb
    THEN RAISE EXCEPTION 'Подтвердите, что отсутствующие серийные номера будут проверены отдельно'; END IF;
   BEGIN
    LOCK TABLE "BatchStock","ProductSerialItem","StockMovement","OrderBatchHold" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
   EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'Идёт складская операция. Повторите проведение через несколько секунд'; END;
   IF stock."fullSnapshot"<>wf_full_stocktake_snapshot(wh)
    THEN RAISE EXCEPTION 'Остатки изменились во время пересчёта. Сохраните результаты для сверки и начните новый пересчёт'; END IF;
   INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","toId",reason)
    VALUES(p_store,wf_number('ИН'),'STOCKTAKE',actor,wh,reason) RETURNING id,number INTO doc,doc_no;
   FOR line IN SELECT * FROM "StocktakeLine" WHERE "stocktakeId"=stock.id AND "serialId" IS NULL AND expected<>counted ORDER BY "variantId" LOOP
    shift_qty:=line.counted-line.expected;
    IF shift_qty<0 THEN
     IF NOT pg_try_advisory_xact_lock(hashtextextended(wh::text||line."variantId"::text,127))
      THEN RAISE EXCEPTION 'Идёт операция по товару. Повторите проведение через несколько секунд'; END IF;
     total_expense:=total_expense+wf_fifo(doc,wh,line."variantId",-shift_qty);
    ELSE
     total:=round(shift_qty*line."unitCost",2);
     INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
      VALUES(line."variantId",wh,doc,clock_timestamp(),shift_qty,shift_qty,total,'RUB',1,line."unitCost",total) RETURNING id INTO lot;
     INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId",quantity,"costRub")
      VALUES(doc,wh,line."variantId",lot,shift_qty,total);
    END IF;
   END LOOP;
   IF total_expense>0 THEN INSERT INTO "FinancialTransaction"(kind,"documentId","userId","amountRub",reason)
      VALUES('EXPENSE',doc,actor,-total_expense,reason); END IF;
   IF missing>0 THEN PERFORM wf_task(p_store,'stocktake-serial-'||doc,'Проверить недостачу по инвентаризации '||doc_no,jsonb_build_object('documentId',doc,'missing',missing)); END IF;
   UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
   UPDATE "Stocktake" SET "closedBy"=actor,"closedAt"=now(),"documentId"=doc WHERE id=stock.id;
   result:=jsonb_build_object('documentId',doc,'number',doc_no,'serialForReview',missing);
  ELSE RAISE EXCEPTION 'Неизвестная операция инвентаризации';
  END CASE;
  UPDATE "Stocktake" SET revision=revision+1 WHERE id=stock.id RETURNING * INTO stock;
 END IF;
 result:=coalesce(result,'{}')||jsonb_build_object('id',stock.id,'revision',stock.revision);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,req_action,fingerprint,result);
 PERFORM wf_audit(p_store,'Stocktake',stock.id,upper(req_action),reason,null,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.icase_stocktake(uuid,text,jsonb),public.icase_stocktake_command(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_stocktake(uuid,text,jsonb),public.icase_stocktake_command(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.icase_inventory_ops(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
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
   (SELECT coalesce(jsonb_agg(jsonb_build_object('name',v.name,'code',codes.code,'expected',l.expected,'counted',l.counted,
      'difference',l.counted-l.expected) ORDER BY v.name,l.id),'[]')
    FROM "StocktakeLine" l JOIN "ModelVariant" v ON v.id=l."variantId" LEFT JOIN LATERAL (SELECT si.value code FROM "SerialIdentifier" si WHERE si."serialId"=l."serialId" ORDER BY si.kind LIMIT 1) codes ON true WHERE l."stocktakeId"=c.id))
  INTO result FROM "StockDocument" d JOIN "Stocktake" c ON c."documentId"=d.id
  WHERE d.id=(p->>'id')::uuid AND d."storeId"=p_store AND d.kind='STOCKTAKE' AND d.state='POSTED';
  IF NOT FOUND THEN RAISE EXCEPTION 'Ведомость не найдена на этой точке' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Неизвестный раздел склада';
 END IF;
 RETURN result;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;

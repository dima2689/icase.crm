BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
CREATE TABLE "SerialCountResolution" (
 "lineId" uuid PRIMARY KEY REFERENCES "StocktakeLine",
 decision text NOT NULL CHECK(decision IN ('FOUND','WRITTEN_OFF','ACCOUNTED')),
 "documentId" uuid REFERENCES "StockDocument",
 "resolvedBy" uuid NOT NULL REFERENCES "User",
 "resolvedAt" timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 CHECK ((decision='FOUND' AND "documentId" IS NULL) OR (decision<>'FOUND' AND "documentId" IS NOT NULL))
);
CREATE INDEX serial_movement_history ON "StockMovement"("serialId","createdAt" DESC) WHERE "serialId" IS NOT NULL;
CREATE TRIGGER serial_count_resolution_keep BEFORE UPDATE OR DELETE OR TRUNCATE ON "SerialCountResolution"
 FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
REVOKE ALL ON "SerialCountResolution" FROM PUBLIC;

CREATE FUNCTION wf_serial_review_manager(s uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
  WHERE sr."storeId"=s AND sr."userId"=wf_actor() AND sr.role IN ('OWNER','MANAGER'))
$$;
CREATE FUNCTION wf_serial_review_outgoing(s uuid,w uuid,u uuid,since timestamptz)
RETURNS TABLE(id uuid,number text,kind "StockDocKind")
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT d.id,d.number,d.kind
 FROM "StockMovement" m JOIN "StockDocument" d ON d.id=m."documentId"
 WHERE m."serialId"=u AND m."warehouseId"=w AND m.quantity<0 AND d."storeId"=s AND d.state='POSTED' AND d."postedAt">since
 ORDER BY d."postedAt" DESC,m."createdAt" DESC,m.id LIMIT 1
$$;
CREATE FUNCTION wf_serial_review_can_write_off(w uuid,u uuid,since timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "ProductSerialItem" x WHERE x.id=u AND x."warehouseId"=w AND x.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX'))
 AND NOT EXISTS(SELECT FROM "StockMovement" m JOIN "StockDocument" d ON d.id=m."documentId"
   WHERE m."serialId"=u AND d.state='POSTED' AND d."postedAt">since)
 AND NOT EXISTS(SELECT FROM "StocktakeLine" l JOIN "Stocktake" c ON c.id=l."stocktakeId"
   WHERE l."serialId"=u AND l.counted=1 AND c."closedAt">since)
 AND NOT EXISTS(SELECT FROM "OrderLine" l JOIN "CustomerOrder" o ON o.id=l."orderId"
   WHERE l."serialId"=u AND o.state IN ('WAITING','RESERVED','READY'))
 AND NOT EXISTS(SELECT FROM "SerialReservation" r WHERE r."serialId"=u)
 AND NOT EXISTS(SELECT FROM "RepairOrder" r WHERE r."serialId"=u AND r.status NOT IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR'))
$$;
REVOKE ALL ON FUNCTION wf_serial_review_manager(uuid),wf_serial_review_outgoing(uuid,uuid,uuid,timestamptz),
 wf_serial_review_can_write_off(uuid,uuid,timestamptz) FROM PUBLIC;

CREATE FUNCTION public.icase_stocktake_review(p_store uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE original "StockDocument"; c "Stocktake"; result jsonb; off integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0)));
 pending integer; editor boolean;
BEGIN
 IF NOT wf_stock_operator(p_store) THEN RAISE EXCEPTION 'Нет доступа к складу точки' USING ERRCODE='42501'; END IF;
 SELECT * INTO original FROM "StockDocument" WHERE id=(p->>'id')::uuid AND "storeId"=p_store AND kind='STOCKTAKE' AND state='POSTED';
 IF NOT FOUND THEN RAISE EXCEPTION 'Ведомость не найдена на этой точке' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM "Stocktake" WHERE "documentId"=original.id AND "fullSnapshot" IS NOT NULL AND "closedAt" IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'В этой ведомости нет разбора серийных позиций'; END IF;
 editor:=wf_serial_review_manager(p_store) AND EXISTS(SELECT FROM "Store" WHERE id=p_store AND active AND ("workflowUiEnabled" OR "isTest"));
 SELECT count(*) INTO pending FROM "StocktakeLine" l WHERE l."stocktakeId"=c.id
  AND l."serialId" IS NOT NULL AND l.expected=1 AND l.counted=0 AND NOT EXISTS(SELECT FROM "SerialCountResolution" x WHERE x."lineId"=l.id);
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY (x.decision IS NULL) DESC,x.name,x.id),'[]') INTO result FROM (
  SELECT l.id,v.name,sc.code,r.decision,r.reason,r."resolvedAt",rd.number "resolvedNumber",
   CASE WHEN r.decision IS NULL AND editor THEN u."warehouseId"=c."warehouseId" AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX') ELSE false END "canFind",
   CASE WHEN r.decision IS NULL AND editor THEN wf_serial_review_can_write_off(c."warehouseId",l."serialId",original."postedAt") ELSE false END "canWriteOff",
   CASE WHEN r.decision IS NULL AND editor THEN
    (SELECT to_jsonb(m) FROM wf_serial_review_outgoing(p_store,c."warehouseId",l."serialId",original."postedAt") m) END movement
  FROM "StocktakeLine" l JOIN "ModelVariant" v ON v.id=l."variantId" JOIN "ProductSerialItem" u ON u.id=l."serialId"
  LEFT JOIN "SerialCountResolution" r ON r."lineId"=l.id LEFT JOIN "StockDocument" rd ON rd.id=r."documentId"
  LEFT JOIN LATERAL (SELECT k.value code FROM "SerialIdentifier" k WHERE k."serialId"=l."serialId" ORDER BY k.kind LIMIT 1) sc ON true
  WHERE l."stocktakeId"=c.id AND l.expected=1 AND l.counted=0
  ORDER BY (r.decision IS NULL) DESC,v.name,l.id LIMIT 51 OFFSET off
 )x;
 RETURN jsonb_build_object('id',original.id,'number',original.number,'open',pending,'rows',result,'editable',editor);
END $$;

CREATE FUNCTION wf_no_close_unreviewed_serial_count() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM "Stocktake" c JOIN "StockDocument" d ON d.id=c."documentId" AND d."storeId"=OLD."storeId"
   JOIN "StocktakeLine" l ON l."stocktakeId"=c.id
   WHERE d.id=nullif(OLD.detail->>'documentId','')::uuid AND c."fullSnapshot" IS NOT NULL
     AND l."serialId" IS NOT NULL AND l.expected=1 AND l.counted=0
     AND NOT EXISTS(SELECT FROM "SerialCountResolution" r WHERE r."lineId"=l.id))
  THEN RAISE EXCEPTION 'Сначала разберите каждый серийный номер в ведомости'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER no_close_unreviewed_serial_count BEFORE UPDATE OF "closedAt" ON "WorkflowTask"
 FOR EACH ROW WHEN (OLD.key LIKE 'stocktake-serial-%' AND OLD."closedAt" IS NULL AND NEW."closedAt" IS NOT NULL)
 EXECUTE FUNCTION wf_no_close_unreviewed_serial_count();
REVOKE ALL ON FUNCTION wf_no_close_unreviewed_serial_count() FROM PUBLIC;

CREATE FUNCTION public.icase_stocktake_resolve_serial(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE c "Stocktake"; l "StocktakeLine"; original "StockDocument"; u "ProductSerialItem"; prior "WorkflowRequest";
 actor uuid:=wf_actor(); fingerprint text; decision text:=p->>'decision'; note text:=nullif(btrim(p->>'reason'),'');
 doc uuid; num text; pending integer; result jsonb; movement record;
BEGIN
 IF NOT wf_stock_operator(p_store) OR NOT wf_serial_review_manager(p_store)
  THEN RAISE EXCEPTION 'Разбор доступен владельцу и управляющему этой точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(decision,'') NOT IN ('FOUND','ACCOUNTED','WRITTEN_OFF')
  THEN RAISE EXCEPTION 'Неверный запрос разбора'; END IF;
 fingerprint:=wf_digest(p);
 PERFORM 1 FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'stocktake_resolve_serial' OR prior.digest<>fingerprint
  THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF NOT EXISTS(SELECT FROM "Store" WHERE id=p_store AND active AND ("workflowUiEnabled" OR "isTest"))
  THEN RAISE EXCEPTION 'Рабочая точка не принимает складские операции' USING ERRCODE='42501'; END IF;
 IF note IS NULL OR length(note)>500 THEN RAISE EXCEPTION 'Укажите результат проверки (до 500 символов)'; END IF;
 SELECT * INTO original FROM "StockDocument" WHERE id=(p->>'id')::uuid AND "storeId"=p_store AND kind='STOCKTAKE' AND state='POSTED';
 IF NOT FOUND THEN RAISE EXCEPTION 'Ведомость не найдена на этой точке' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM "Stocktake" WHERE "documentId"=original.id AND "fullSnapshot" IS NOT NULL AND "closedAt" IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'В этой ведомости нет разбора серийных позиций'; END IF;
 SELECT * INTO l FROM "StocktakeLine" WHERE id=(p->>'lineId')::uuid AND "stocktakeId"=c.id AND "serialId" IS NOT NULL AND expected=1 AND counted=0;
 IF NOT FOUND THEN RAISE EXCEPTION 'Строка серийной недостачи не найдена'; END IF;
 IF EXISTS(SELECT FROM "SerialCountResolution" WHERE "lineId"=l.id) THEN RAISE EXCEPTION 'Этот экземпляр уже разобран'; END IF;
 SELECT * INTO STRICT u FROM "ProductSerialItem" WHERE id=l."serialId" FOR UPDATE;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 IF decision='FOUND' THEN
  IF u."warehouseId" IS DISTINCT FROM c."warehouseId" OR u.state NOT IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX')
   THEN RAISE EXCEPTION 'Экземпляр больше не числится в торговом зале этой ведомости. Проверьте движения'; END IF;
  IF NOT EXISTS(SELECT FROM "SerialIdentifier" WHERE "serialId"=u.id AND value=wf_identifier(p->>'code'))
   THEN RAISE EXCEPTION 'Отсканированный код не совпадает с экземпляром'; END IF;
 ELSIF decision='ACCOUNTED' THEN
  SELECT * INTO movement FROM wf_serial_review_outgoing(p_store,c."warehouseId",u.id,original."postedAt");
  IF NOT FOUND OR movement.id IS DISTINCT FROM (p->>'movementId')::uuid
   THEN RAISE EXCEPTION 'Исходящее движение изменилось или не найдено. Обновите разбор'; END IF;
  doc:=movement.id;num:=movement.number;
 ELSE
  IF NOT wf_serial_review_can_write_off(c."warehouseId",u.id,original."postedAt")
   THEN RAISE EXCEPTION 'Экземпляр перемещён, связан с заказом или ремонтом, либо найден в более свежей инвентаризации. Списание из этой ведомости недоступно'; END IF;
  IF (p->'confirm') IS DISTINCT FROM 'true'::jsonb OR NOT EXISTS(
    SELECT FROM "SerialIdentifier" WHERE "serialId"=u.id AND value=wf_identifier(p->>'code'))
   THEN RAISE EXCEPTION 'Подтвердите списание и повторите точный IMEI или серийный номер'; END IF;
  INSERT INTO "StockDocument"("storeId",number,kind,"fromId","createdBy",reason)
   VALUES(p_store,wf_number('СП'),'WRITE_OFF',c."warehouseId",actor,note) RETURNING id,number INTO doc,num;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId",quantity,"costRub")
   VALUES(doc,c."warehouseId",u."variantId",u.id,-1,-u."purchasePriceRub");
  IF u."purchasePriceRub">0 THEN
   INSERT INTO "FinancialTransaction"(kind,"documentId","userId","amountRub",reason) VALUES('EXPENSE',doc,actor,-u."purchasePriceRub",note);
  END IF;
  -- This transition is deliberately scoped to inventory review, not generic serial commands.
  PERFORM set_config('icase.transition',u.id::text,true);
  UPDATE "ProductSerialItem" SET state='WRITTEN_OFF',"warehouseId"=NULL WHERE id=u.id;
  PERFORM set_config('icase.transition','',true);
  PERFORM wf_audit(p_store,'ProductSerialItem',u.id,'STOCKTAKE_WRITE_OFF',note,
   jsonb_build_object('state',u.state,'warehouseId',u."warehouseId"),jsonb_build_object('state','WRITTEN_OFF','documentId',doc));
  UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 END IF;
 INSERT INTO "SerialCountResolution"("lineId",decision,"documentId","resolvedBy",reason) VALUES(l.id,decision,doc,actor,note);
 SELECT count(*) INTO pending FROM "StocktakeLine" x WHERE x."stocktakeId"=c.id AND x."serialId" IS NOT NULL AND x.expected=1 AND x.counted=0
  AND NOT EXISTS(SELECT FROM "SerialCountResolution" r WHERE r."lineId"=x.id);
 IF pending=0 THEN UPDATE "WorkflowTask" SET "closedAt"=now() WHERE "storeId"=p_store AND key='stocktake-serial-'||original.id AND "closedAt" IS NULL; END IF;
 result:=jsonb_build_object('id',original.id,'lineId',l.id,'decision',decision,'documentId',doc,'number',num,'open',pending);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'stocktake_resolve_serial',fingerprint,result);
 PERFORM wf_audit(p_store,'StocktakeLine',l.id,'SERIAL_COUNT_RESOLVED',note,null,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_stocktake_review(uuid,jsonb),public.icase_stocktake_resolve_serial(uuid,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_stocktake_review(uuid,jsonb),public.icase_stocktake_resolve_serial(uuid,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

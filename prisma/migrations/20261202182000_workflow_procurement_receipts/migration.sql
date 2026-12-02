BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

ALTER TABLE "PurchaseDraft" DROP CONSTRAINT "PurchaseDraft_state_check",
 ADD CONSTRAINT "PurchaseDraft_state_check" CHECK(state IN ('DRAFT','CANCELLED','ORDERED','PARTIAL','RECEIVED','CLOSED_SHORT')),
 ADD COLUMN "supplierReference" text,
 ADD COLUMN "orderedAt" timestamptz,
 ADD COLUMN "closeReason" text;
CREATE TABLE "PurchaseReceipt" (
 "documentId" uuid PRIMARY KEY REFERENCES "StockDocument",
 "draftId" uuid NOT NULL REFERENCES "PurchaseDraft"
);
CREATE INDEX purchase_receipt_draft ON "PurchaseReceipt"("draftId");
REVOKE ALL ON "PurchaseReceipt" FROM PUBLIC;

CREATE FUNCTION wf_purchase_delivered(d uuid) RETURNS TABLE("variantId" uuid,received numeric)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT m."variantId",sum(m.quantity) FROM "PurchaseReceipt" r
 JOIN "StockDocument" doc ON doc.id=r."documentId" AND doc.kind='RECEIVE' AND doc.state='POSTED'
 JOIN "StockMovement" m ON m."documentId"=doc.id AND m."warehouseId"=doc."toId" AND m.quantity>0
 WHERE r."draftId"=d GROUP BY m."variantId"
$$;
REVOKE ALL ON FUNCTION wf_purchase_delivered(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION wf_purchase_needs(s uuid,q text,only_ids uuid[] DEFAULT NULL)
RETURNS TABLE(id uuid,name text,sku text,barcode text,minimum numeric,available numeric,preorders numeric,drafted numeric,needed numeric)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 WITH hall AS (SELECT wf_wh(s,'SHOWROOM') id), candidates AS (
  SELECT v.id,v.name,v.sku,v.barcode,m.tracking,coalesce(t.minimum,v."minStockThreshold") minimum
  FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
  LEFT JOIN "PurchaseTarget" t ON t."storeId"=s AND t."variantId"=v.id
  WHERE v.active AND NOT v."awaitingApproval" AND m.tracking<>'SERVICE'
    AND (only_ids IS NULL OR v.id=ANY(only_ids))
    AND (q='' OR strpos(lower(v.name),lower(q))>0 OR lower(v.sku)=lower(q) OR v.barcode=q)
 ), open_orders AS (
  SELECT l."variantId",sum(greatest(l.quantity-coalesce(h.quantity,0),0)) quantity
  FROM "CustomerOrder" o JOIN "OrderLine" l ON l."orderId"=o.id
  LEFT JOIN "OrderBatchHold" h ON h."orderLineId"=l.id AND h."expiresAt">now()
  WHERE o."storeId"=s AND o.kind='PREORDER' AND o.state='WAITING' AND l."serialId" IS NULL
  GROUP BY l."variantId"
 ), draft_qty AS (
  SELECT l."variantId",sum(greatest(l.quantity-coalesce(r.received,0),0)) quantity
  FROM "PurchaseDraft" d JOIN "PurchaseDraftLine" l ON l."draftId"=d.id
  LEFT JOIN LATERAL wf_purchase_delivered(d.id) r ON r."variantId"=l."variantId"
  WHERE d."storeId"=s AND d.state IN ('DRAFT','ORDERED','PARTIAL') GROUP BY l."variantId"
 ), balances AS (
  SELECT c.id,c.name,c.sku,c.barcode,c.minimum,
   CASE WHEN c.tracking='SERIALIZED' THEN (SELECT count(*) FROM "ProductSerialItem" u
     WHERE u."variantId"=c.id AND u."warehouseId"=hall.id AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX'))
    ELSE greatest(coalesce((SELECT sum(b.remaining) FROM "BatchStock" b WHERE b."variantId"=c.id AND b."warehouseId"=hall.id AND b.remaining>0),0)
     -coalesce((SELECT sum(h.quantity) FROM "OrderBatchHold" h WHERE h."variantId"=c.id AND h."warehouseId"=hall.id AND h."expiresAt">now()),0),0)
   END available,
   coalesce(o.quantity,0) preorders,coalesce(d.quantity,0) drafted
  FROM candidates c CROSS JOIN hall LEFT JOIN open_orders o ON o."variantId"=c.id LEFT JOIN draft_qty d ON d."variantId"=c.id
 )
 SELECT b.*,greatest(b.minimum+b.preorders-b.available-b.drafted,0) FROM balances b
$$;

CREATE OR REPLACE FUNCTION public.icase_procurement(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE st "Store"; today date; result jsonb; q text:=left(btrim(coalesce(p->>'q','')),160);
 lim integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0))); v uuid;
BEGIN
 st:=wf_purchase_access(p_store,false);
 today:=(now() AT TIME ZONE st."timeZone")::date;
 IF p_view='purchaseNeeds' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(n)||jsonb_build_object('best',(
   SELECT to_jsonb(offer) FROM wf_purchase_quotes(p_store,n.id,n.needed,today) offer LIMIT 1
  )) ORDER BY n.needed DESC,n.name,n.id),'[]') INTO result
  FROM (SELECT * FROM wf_purchase_needs(p_store,q)
    WHERE needed>0 OR q<>'' ORDER BY needed DESC,name,id LIMIT 51 OFFSET lim)n;
 ELSIF p_view='purchaseOffers' THEN
  v:=(p->>'id')::uuid;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x."unitRub",x.supplier,x."supplierId"),'[]') INTO result
  FROM (SELECT p."supplierId",s.name supplier,p."unitRub",p.available,p."validThrough",
   s.active AND p."validThrough">=today AND p.available>0 usable
   FROM "SupplierPrice" p JOIN "Supplier" s ON s.id=p."supplierId"
   WHERE p."storeId"=p_store AND p."variantId"=v ORDER BY p."unitRub",s.name,p."supplierId" LIMIT 100)x;
 ELSIF p_view='purchaseDrafts' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d."createdAt" DESC,d.id),'[]') INTO result FROM (
   SELECT d.id,d.state,d."createdAt",d."supplierReference",s.name supplier,sum(l.quantity*l."unitRub") total,count(*) positions
   FROM "PurchaseDraft" d JOIN "Supplier" s ON s.id=d."supplierId" JOIN "PurchaseDraftLine" l ON l."draftId"=d.id
   WHERE d."storeId"=p_store GROUP BY d.id,s.name ORDER BY d."createdAt" DESC,d.id LIMIT 51 OFFSET lim)d;
 ELSIF p_view='purchaseDraft' THEN
  SELECT jsonb_build_object('id',d.id,'state',d.state,'supplier',s.name,'supplierId',d."supplierId",
   'reference',d."supplierReference",'orderedAt',d."orderedAt",'closeReason',d."closeReason",'closedAt',d."closedAt",
   'receipts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',sd.id,'number',sd.number,'invoice',sd.invoice,'postedAt',sd."postedAt")
     ORDER BY sd."postedAt",sd.id),'[]') FROM "PurchaseReceipt" pr JOIN "StockDocument" sd ON sd.id=pr."documentId" WHERE pr."draftId"=d.id),
   'lines',(SELECT jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'sku',v.sku,'quantity',l.quantity,'unitRub',l."unitRub",
     'received',coalesce(r.received,0),'remaining',greatest(l.quantity-coalesce(r.received,0),0)) ORDER BY v.name,v.id)
     FROM "PurchaseDraftLine" l JOIN "ModelVariant" v ON v.id=l."variantId"
     LEFT JOIN LATERAL wf_purchase_delivered(d.id) r ON r."variantId"=l."variantId" WHERE l."draftId"=d.id))
  INTO result FROM "PurchaseDraft" d JOIN "Supplier" s ON s.id=d."supplierId" WHERE d.id=(p->>'id')::uuid AND d."storeId"=p_store;
  IF NOT FOUND THEN RAISE EXCEPTION 'Черновик закупки не найден' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Неизвестный раздел закупок';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_procurement_fulfil(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text; ord "PurchaseDraft";
 id_to_use uuid; doc uuid; details jsonb; next_state text; result jsonb; label text;
BEGIN
 PERFORM wf_purchase_access(p_store,false);
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 fingerprint:=wf_digest(p);
 PERFORM 1 FROM "Store" WHERE id=p_store FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>('fulfil_'||p_action) OR prior.digest<>fingerprint THEN
   RAISE EXCEPTION 'Ключ занят другой операцией';
  END IF;
  RETURN prior.result;
 END IF;
 PERFORM wf_purchase_access(p_store,true);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 id_to_use:=(p->>'id')::uuid;
 SELECT * INTO ord FROM "PurchaseDraft" WHERE id=id_to_use AND "storeId"=p_store FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Заказ поставщику не найден' USING ERRCODE='42501'; END IF;
 CASE p_action
 WHEN 'place' THEN
  IF ord.state<>'DRAFT' THEN RAISE EXCEPTION 'Подтвердить можно только черновик'; END IF;
  IF NOT EXISTS(SELECT FROM "Supplier" WHERE id=ord."supplierId" AND active) THEN RAISE EXCEPTION 'Поставщик неактивен'; END IF;
  label:=nullif(btrim(p->>'reference'),'');
  IF length(label)>120 THEN RAISE EXCEPTION 'Номер заказа должен быть не длиннее 120 символов'; END IF;
  UPDATE "PurchaseDraft" SET state='ORDERED',"orderedAt"=now(),"supplierReference"=label WHERE id=ord.id;
  next_state:='ORDERED';
 WHEN 'receive' THEN
  IF ord.state NOT IN ('ORDERED','PARTIAL') THEN RAISE EXCEPTION 'Приёмка доступна только для открытого заказа'; END IF;
  IF jsonb_typeof(p->'receipt') IS DISTINCT FROM 'object' OR jsonb_typeof(p->'receipt'->'lines') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Добавьте товары в приёмку';
  END IF;
  IF jsonb_array_length(p->'receipt'->'lines') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Допустимо от 1 до 200 строк в одной поставке'; END IF;
  -- Process real inventory changes through the existing receiving pipeline. The enclosing
  -- transaction rolls them back if the posted quantities do not fit the purchase order.
  details:=public.icase_workspace_command(p_store,'receive',
    (p->'receipt')||jsonb_build_object('supplierId',ord."supplierId",'destination','SHOWROOM'),gen_random_uuid());
  doc:=(details->>'documentId')::uuid;
  IF doc IS NULL THEN RAISE EXCEPTION 'Не удалось провести приёмку заказа'; END IF;
  IF EXISTS(
   SELECT 1 FROM (
     SELECT m."variantId",sum(m.quantity) incoming FROM "StockMovement" m JOIN "StockDocument" s
     ON s.id=m."documentId" AND s."toId"=m."warehouseId"
     WHERE s.id=doc AND m.quantity>0 GROUP BY m."variantId"
   ) fresh LEFT JOIN "PurchaseDraftLine" l ON l."draftId"=ord.id AND l."variantId"=fresh."variantId"
   LEFT JOIN wf_purchase_delivered(ord.id) r ON r."variantId"=fresh."variantId"
   WHERE l."variantId" IS NULL OR fresh.incoming+coalesce(r.received,0)>l.quantity
  ) THEN RAISE EXCEPTION 'В партии есть товар вне заказа или больше заказанного. Проверьте остаток заказа'; END IF;
  INSERT INTO "PurchaseReceipt" VALUES(doc,ord.id);
  next_state:=CASE WHEN EXISTS(SELECT FROM "PurchaseDraftLine" l LEFT JOIN wf_purchase_delivered(ord.id) r
    ON r."variantId"=l."variantId" WHERE l."draftId"=ord.id AND coalesce(r.received,0)<l.quantity) THEN 'PARTIAL' ELSE 'RECEIVED' END;
  UPDATE "PurchaseDraft" SET state=next_state,"closedAt"=CASE WHEN next_state='RECEIVED' THEN now() END WHERE id=ord.id;
 WHEN 'close_short' THEN
  IF ord.state NOT IN ('ORDERED','PARTIAL') THEN RAISE EXCEPTION 'Закрыть недопоставку можно только у открытого заказа'; END IF;
  label:=nullif(btrim(p->>'reason'),'');
  IF label IS NULL OR length(label)>500 THEN RAISE EXCEPTION 'Укажите причину недопоставки (до 500 символов)'; END IF;
  next_state:='CLOSED_SHORT';
  UPDATE "PurchaseDraft" SET state=next_state,"closedAt"=now(),"closeReason"=label WHERE id=ord.id;
 ELSE RAISE EXCEPTION 'Неизвестная операция поставки';
 END CASE;
 result:=coalesce(details,'{}')||jsonb_build_object('id',ord.id,'state',next_state);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'fulfil_'||p_action,fingerprint,result);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 PERFORM wf_audit(p_store,'PurchaseDraft',ord.id,upper('purchase_'||p_action),label,jsonb_build_object('state',ord.state),result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.icase_procurement_fulfil(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_procurement_fulfil(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

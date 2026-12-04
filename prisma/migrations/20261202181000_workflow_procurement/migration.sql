BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "PurchaseTarget" (
  "storeId" uuid NOT NULL REFERENCES "Store",
  "variantId" uuid NOT NULL REFERENCES "ModelVariant",
  minimum numeric(14,3) NOT NULL CHECK(minimum BETWEEN 0 AND 1000000),
  PRIMARY KEY("storeId","variantId")
);
CREATE TABLE "SupplierPrice" (
  "storeId" uuid NOT NULL REFERENCES "Store",
  "supplierId" uuid NOT NULL REFERENCES "Supplier",
  "variantId" uuid NOT NULL REFERENCES "ModelVariant",
  "unitRub" numeric(12,2) NOT NULL CHECK("unitRub" BETWEEN 0.01 AND 1000000),
  available numeric(14,3) NOT NULL CHECK(available BETWEEN 0 AND 1000000),
  "validThrough" date NOT NULL,
  PRIMARY KEY("storeId","supplierId","variantId")
);
CREATE INDEX supplier_price_variant ON "SupplierPrice"("storeId","variantId","unitRub");
CREATE TABLE "PurchaseDraft" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "storeId" uuid NOT NULL REFERENCES "Store",
  "supplierId" uuid NOT NULL REFERENCES "Supplier",
  "createdBy" uuid NOT NULL REFERENCES "User",
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "closedAt" timestamptz,
  state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','CANCELLED'))
);
CREATE INDEX purchase_draft_store ON "PurchaseDraft"("storeId","createdAt" DESC,id);
CREATE TABLE "PurchaseDraftLine" (
  "draftId" uuid NOT NULL REFERENCES "PurchaseDraft",
  "variantId" uuid NOT NULL REFERENCES "ModelVariant",
  quantity numeric(14,3) NOT NULL CHECK(quantity>0),
  "unitRub" numeric(12,2) NOT NULL CHECK("unitRub">0),
  PRIMARY KEY("draftId","variantId")
);
REVOKE ALL ON "PurchaseTarget","SupplierPrice","PurchaseDraft","PurchaseDraftLine" FROM PUBLIC;

CREATE FUNCTION wf_purchase_access(s uuid, writing boolean) RETURNS "Store"
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE st "Store";
BEGIN
 SELECT ps.* INTO st FROM "Store" ps WHERE ps.id=s AND ps.active AND EXISTS(
  SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
  WHERE sr."storeId"=s AND u.id=wf_actor() AND sr.role IN ('OWNER','MANAGER','STOREKEEPER'));
 IF NOT FOUND THEN RAISE EXCEPTION 'Нет доступа к закупкам точки' USING ERRCODE='42501'; END IF;
 IF writing AND NOT (st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Запись на точке отключена'; END IF;
 RETURN st;
END $$;

CREATE FUNCTION wf_purchase_needs(s uuid,q text,only_ids uuid[] DEFAULT NULL)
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
  SELECT l."variantId",sum(l.quantity) quantity FROM "PurchaseDraft" d JOIN "PurchaseDraftLine" l ON l."draftId"=d.id
  WHERE d."storeId"=s AND d.state='DRAFT' GROUP BY l."variantId"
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

CREATE FUNCTION wf_purchase_quotes(s uuid,v uuid,qty numeric,as_of date)
RETURNS TABLE("supplierId" uuid,supplier text,"unitRub" numeric,available numeric,"validThrough" date)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT p."supplierId",vendor.name,p."unitRub",p.available,p."validThrough"
 FROM "SupplierPrice" p JOIN "Supplier" vendor ON vendor.id=p."supplierId" AND vendor.active
 WHERE p."storeId"=s AND p."variantId"=v AND p.available>=qty AND p."validThrough">=as_of
 ORDER BY p."unitRub",vendor.name,p."supplierId"
$$;

CREATE FUNCTION public.icase_procurement(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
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
   SELECT d.id,d.state,d."createdAt",s.name supplier,sum(l.quantity*l."unitRub") total,count(*) positions
   FROM "PurchaseDraft" d JOIN "Supplier" s ON s.id=d."supplierId" JOIN "PurchaseDraftLine" l ON l."draftId"=d.id
   WHERE d."storeId"=p_store GROUP BY d.id,s.name ORDER BY d."createdAt" DESC,d.id LIMIT 51 OFFSET lim)d;
 ELSIF p_view='purchaseDraft' THEN
  SELECT jsonb_build_object('id',d.id,'state',d.state,'supplier',s.name,'lines',
   (SELECT jsonb_agg(jsonb_build_object('name',v.name,'sku',v.sku,'quantity',l.quantity,'unitRub',l."unitRub") ORDER BY v.name,v.id)
     FROM "PurchaseDraftLine" l JOIN "ModelVariant" v ON v.id=l."variantId" WHERE l."draftId"=d.id))
  INTO result FROM "PurchaseDraft" d JOIN "Supplier" s ON s.id=d."supplierId" WHERE d.id=(p->>'id')::uuid AND d."storeId"=p_store;
  IF NOT FOUND THEN RAISE EXCEPTION 'Черновик закупки не найден' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Неизвестный раздел закупок';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_procurement_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE st "Store"; actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text;
 vendor uuid; variant uuid; matches uuid[]; seen uuid[]:='{}'; ids uuid[]; today date; until_date date;
 row_data jsonb; price numeric; qty numeric; code text; r integer:=0; purchase_id uuid; result jsonb; need record; offer record;
 chosen jsonb:='[]'; grouped record;
BEGIN
 PERFORM wf_purchase_access(p_store,false);
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 fingerprint:=wf_digest(p);
 -- Same point lock as pilot cutover and checkout. Different draft requests cannot claim the same shortage.
 PERFORM 1 FROM "Store" WHERE id=p_store FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>('purchase_'||p_action) OR prior.digest<>fingerprint THEN
   RAISE EXCEPTION 'Ключ занят другой операцией';
  END IF;
  RETURN prior.result;
 END IF;
 st:=wf_purchase_access(p_store,true);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 today:=(now() AT TIME ZONE st."timeZone")::date;
 CASE p_action
 WHEN 'import' THEN
  vendor:=(p->>'supplierId')::uuid;
  until_date:=(p->>'validThrough')::date;
  IF NOT EXISTS(SELECT FROM "Supplier" WHERE id=vendor AND active) THEN RAISE EXCEPTION 'Выберите активного поставщика'; END IF;
  IF until_date IS NULL OR until_date<today OR until_date>today+365 THEN RAISE EXCEPTION 'Срок действия прайса должен быть от сегодня до одного года'; END IF;
  IF jsonb_typeof(p->'rows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Нет строк прайса'; END IF;
  IF jsonb_array_length(p->'rows') NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'В одном файле должно быть от 1 до 300 строк'; END IF;
  FOR row_data IN SELECT value FROM jsonb_array_elements(p->'rows') LOOP
   r:=r+1;
   code:=btrim(row_data->>'code');
   IF code IS NULL OR length(code) NOT BETWEEN 1 AND 100
    OR coalesce(row_data->>'price','') !~ '^[0-9]{1,7}(\.[0-9]{1,2})?$'
    OR coalesce(row_data->>'quantity','') !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' THEN
    RAISE EXCEPTION 'Строка %: проверьте код, цену и наличие',r;
   END IF;
   price:=(row_data->>'price')::numeric; qty:=(row_data->>'quantity')::numeric;
   IF price NOT BETWEEN 0.01 AND 1000000 OR qty NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'Строка %: цена или количество вне допустимого диапазона',r;
   END IF;
   SELECT array_agg(v.id) INTO matches FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
    WHERE v.active AND NOT v."awaitingApproval" AND m.tracking<>'SERVICE' AND (v.barcode=code OR lower(v.sku)=lower(code));
   IF coalesce(cardinality(matches),0)<>1 THEN RAISE EXCEPTION 'Строка %: код % не найден или соответствует нескольким товарам',r,code; END IF;
   variant:=matches[1];
   IF variant=ANY(seen) THEN RAISE EXCEPTION 'Строка %: товар повторяется в этом файле',r; END IF;
   seen:=array_append(seen,variant);
   IF qty<>trunc(qty) AND EXISTS(SELECT FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
     WHERE v.id=variant AND m.tracking IN ('SERIALIZED','BATCH_FIFO')) THEN RAISE EXCEPTION 'Строка %: у штучного товара количество должно быть целым',r; END IF;
   INSERT INTO "SupplierPrice" VALUES(p_store,vendor,variant,price,qty,until_date)
   ON CONFLICT("storeId","supplierId","variantId") DO UPDATE
    SET "unitRub"=excluded."unitRub",available=excluded.available,"validThrough"=excluded."validThrough";
  END LOOP;
  result:=jsonb_build_object('count',r,'supplierId',vendor);
 WHEN 'minimum' THEN
  variant:=(p->>'id')::uuid;
  IF coalesce(p->>'minimum','') !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' THEN RAISE EXCEPTION 'Введите неотрицательный минимальный остаток'; END IF;
  qty:=(p->>'minimum')::numeric;
  IF NOT EXISTS(SELECT FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
     WHERE v.id=variant AND v.active AND NOT v."awaitingApproval" AND m.tracking<>'SERVICE'
       AND (qty=trunc(qty) OR m.tracking='CONSUMABLE_SHEET')) OR qty>1000000 THEN RAISE EXCEPTION 'Проверьте товар и минимальный остаток'; END IF;
  INSERT INTO "PurchaseTarget" VALUES(p_store,variant,qty)
   ON CONFLICT("storeId","variantId") DO UPDATE SET minimum=excluded.minimum;
  result:=jsonb_build_object('id',variant,'minimum',qty);
 WHEN 'draft' THEN
  IF jsonb_typeof(p->'ids') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Выберите товары'; END IF;
  IF jsonb_array_length(p->'ids') NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Выберите от 1 до 50 товаров'; END IF;
  SELECT array_agg(DISTINCT value::uuid) INTO ids FROM jsonb_array_elements_text(p->'ids');
  FOR need IN SELECT * FROM wf_purchase_needs(p_store,'',ids) WHERE needed>0 ORDER BY id LOOP
   SELECT * INTO offer FROM wf_purchase_quotes(p_store,need.id,need.needed,today) LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'Для «%» нет актуального предложения на весь объём',need.name; END IF;
   IF jsonb_build_object('supplier',offer."supplierId",'price',offer."unitRub",'quantity',need.needed)
      IS DISTINCT FROM (p->'expected'->need.id::text) THEN RAISE EXCEPTION 'Цена или потребность изменилась. Обновите список закупок'; END IF;
   chosen:=chosen||jsonb_build_array(jsonb_build_object('variant',need.id,'vendor',offer."supplierId",'price',offer."unitRub",'qty',need.needed));
  END LOOP;
  IF jsonb_array_length(chosen)<>cardinality(ids) THEN RAISE EXCEPTION 'Потребность изменилась. Обновите список закупок'; END IF;
  FOR grouped IN SELECT DISTINCT value->>'vendor' vendor FROM jsonb_array_elements(chosen) ORDER BY vendor LOOP
   INSERT INTO "PurchaseDraft"("storeId","supplierId","createdBy") VALUES(p_store,grouped.vendor::uuid,actor) RETURNING id INTO purchase_id;
   INSERT INTO "PurchaseDraftLine"
    SELECT purchase_id,(value->>'variant')::uuid,(value->>'qty')::numeric,(value->>'price')::numeric
    FROM jsonb_array_elements(chosen) WHERE value->>'vendor'=grouped.vendor;
   r:=r+1;
  END LOOP;
  result:=jsonb_build_object('count',r,'positions',cardinality(ids));
 WHEN 'cancel' THEN
  UPDATE "PurchaseDraft" SET state='CANCELLED',"closedAt"=now()
   WHERE id=(p->>'id')::uuid AND "storeId"=p_store AND state='DRAFT' RETURNING id INTO purchase_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Активный черновик не найден'; END IF;
  result:=jsonb_build_object('id',purchase_id,'state','CANCELLED');
 ELSE RAISE EXCEPTION 'Неизвестная операция закупок';
 END CASE;
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'purchase_'||p_action,fingerprint,result);
 PERFORM wf_audit(p_store,'WorkflowRequest',p_request,upper('purchase_'||p_action),null,null,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION wf_purchase_access(uuid,boolean),wf_purchase_needs(uuid,text,uuid[]),wf_purchase_quotes(uuid,uuid,numeric,date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.icase_procurement(uuid,text,jsonb),public.icase_procurement_command(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_procurement(uuid,text,jsonb),public.icase_procurement_command(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
COMMIT;

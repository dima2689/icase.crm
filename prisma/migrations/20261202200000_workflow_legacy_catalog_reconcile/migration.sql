BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
-- The legacy MoySklad loader already normalizes products and warehouses in public.
-- This bridge deliberately has no write path to public or to inventory movements.
CREATE FUNCTION wf_legacy_inventory_present() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT to_regclass('public.products') IS NOT NULL AND to_regclass('public.categories') IS NOT NULL
  AND to_regclass('public.stock') IS NOT NULL AND to_regclass('public.units') IS NOT NULL
  AND to_regclass('public.warehouses') IS NOT NULL AND to_regclass('public.points') IS NOT NULL AND to_regclass('public.staff') IS NOT NULL
$$;
CREATE FUNCTION wf_legacy_catalog_owner(s uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE allowed boolean;
BEGIN
 IF NOT wf_service_role(s,ARRAY['OWNER']::"Role"[]) OR NOT wf_legacy_inventory_present() THEN RETURN false; END IF;
 SELECT EXISTS(SELECT FROM public.staff st WHERE st.id=wf_actor() AND st.is_active AND st.role::text='owner' AND st.point_id IS NULL)
  INTO allowed;
 RETURN allowed;
END $$;
REVOKE ALL ON FUNCTION wf_legacy_inventory_present(),wf_legacy_catalog_owner(uuid) FROM PUBLIC;

CREATE FUNCTION wf_legacy_catalog_rows() RETURNS TABLE(id uuid,name text,sku text,barcode text,state text,issue text,payload jsonb)
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 RETURN QUERY
 WITH RECURSIVE paths AS (
  SELECT c.id,c.name::text path,ARRAY[c.id] ancestors FROM public.categories c WHERE c.parent_id IS NULL
  UNION ALL SELECT c.id,parent.path||'/'||c.name,parent.ancestors||c.id
   FROM public.categories c JOIN paths parent ON parent.id=c.parent_id
   WHERE NOT c.id=ANY(parent.ancestors) AND cardinality(parent.ancestors)<50
 ), source AS (
  SELECT p.id,p.name,nullif(btrim(p.sku),'') sku,nullif(btrim(p.barcode),'') barcode,p.brand,p.price,p.min_qty,p.memory,p.color,
   p.is_archived,p.ownership,p.category_id,pm.path,p.warranty_months,p.description,
   CASE WHEN p.track_serial THEN 'SERIALIZED' ELSE 'BATCH_FIFO' END::"Tracking" track,
   CASE WHEN jsonb_typeof(p.attrs)='object' THEN p.attrs ELSE '{}'::jsonb END values_json
  FROM public.products p LEFT JOIN paths pm ON pm.id=p.category_id
 ), unique_codes AS (
  SELECT x.*,count(*) OVER(PARTITION BY lower(x.sku)) skus,count(*) OVER(PARTITION BY x.barcode) barcodes FROM source x
 ), categorized AS (
  SELECT z.*,v.id existing_id,
   CASE WHEN nullif(btrim(z.name),'') IS NULL OR z.price<0 OR z.min_qty<0 THEN 'invalidProduct'
    WHEN z.ownership IS DISTINCT FROM 'own' THEN 'commissionNeedsReview'
    WHEN v.id IS NOT NULL AND m.tracking IS DISTINCT FROM z.track THEN 'trackingMismatch'
    WHEN v.id IS NOT NULL THEN NULL
    WHEN z.category_id IS NOT NULL AND z.path IS NULL THEN 'categoryWithoutPath'
    WHEN EXISTS(SELECT FROM "ProductModel" other WHERE other.id=z.id) THEN 'occupiedModelId'
    WHEN (z.sku IS NOT NULL AND z.skus>1) OR (z.barcode IS NOT NULL AND z.barcodes>1) THEN 'duplicateSourceCode'
    WHEN EXISTS(SELECT FROM "ModelVariant" vv WHERE (z.sku IS NOT NULL AND lower(btrim(vv.sku))=lower(z.sku))
       OR (z.barcode IS NOT NULL AND btrim(vv.barcode)=z.barcode)) THEN 'codeAlreadyUsed'
    ELSE NULL END reason,
   v.id IS NOT NULL AND (ROW(v.name,v.sku,v.barcode,v."retailPrice",v.active,m.category)
     IS DISTINCT FROM ROW(z.name,z.sku,z.barcode,z.price,NOT z.is_archived,z.path)) existing_edits
  FROM unique_codes z LEFT JOIN "ModelVariant" v ON v.id=z.id LEFT JOIN "ProductModel" m ON m.id=v."modelId"
 )
 SELECT x.id,x.name,x.sku,x.barcode,
  CASE WHEN x.reason IS NOT NULL THEN 'review' WHEN x.existing_id IS NULL THEN 'ready'
       WHEN x.existing_edits THEN 'kept' ELSE 'same' END,
  x.reason,jsonb_build_object('name',x.name,'brand',x.brand,'category',x.path,'tracking',x.track,
   'sku',x.sku,'barcode',x.barcode,'price',x.price,'minimum',x.min_qty,'memory',x.memory,'color',x.color,'active',NOT x.is_archived,
   'attributes',x.values_json||jsonb_strip_nulls(jsonb_build_object(
    'legacyDescription',x.description,'legacyWarrantyMonths',x.warranty_months)))
 FROM categorized x;
END $$;

CREATE FUNCTION wf_legacy_stock_rows(s uuid)
RETURNS TABLE(area text,id uuid,name text,source_qty numeric,target_qty numeric,source_only_codes bigint,target_only_codes bigint,missing_codes bigint)
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 RETURN QUERY
 WITH mapping AS MATERIALIZED (
  SELECT x.area,x.wh,wf_wh(pt.id,x.area::"WarehouseKind") dest
   FROM public.points pt CROSS JOIN LATERAL (VALUES('SHOWROOM',pt.cash_wh),('SERVICE_PARTS',pt.service_wh)) x(area,wh)
   JOIN public.warehouses w ON w.id=x.wh AND w.is_active AND w.point_id=pt.id WHERE pt.id=s AND pt.is_active AND pt.cash_wh IS DISTINCT FROM pt.service_wh
 ), source AS (
  SELECT m.area,st.product_id id,sum(st.qty) qty FROM mapping m JOIN public.stock st ON st.warehouse_id=m.wh
   WHERE st.qty<>0 GROUP BY m.area,st.product_id
 ), target_lines AS (
  SELECT m.area,b."variantId" id,sum(b.remaining) qty FROM mapping m JOIN "BatchStock" b ON b."warehouseId"=m.dest
   WHERE b.remaining>0 GROUP BY m.area,b."variantId"
  UNION ALL SELECT m.area,u."variantId",count(*) FROM mapping m JOIN "ProductSerialItem" u ON u."warehouseId"=m.dest GROUP BY m.area,u."variantId"
 ), target AS (SELECT a.area,a.id,sum(a.qty) qty FROM target_lines a GROUP BY a.area,a.id),
 source_units AS (
  SELECT m.area,u.id unit,u.product_id id,nullif(upper(btrim(u.imei)),'') imei,nullif(upper(btrim(u.imei2)),'') imei2,
    nullif(upper(btrim(u.serial_no)),'') serial_no FROM mapping m JOIN public.units u ON u.warehouse_id=m.wh
   WHERE u.status::text IN ('in_stock','reserved','in_repair')
 ), src_codes AS (
  SELECT a.area,a.id,y.code,count(*) qty FROM source_units a
  CROSS JOIN LATERAL (VALUES (a.imei),(a.imei2),(a.serial_no)) y(code) WHERE y.code IS NOT NULL GROUP BY a.area,a.id,y.code
 ), tgt_codes AS (
  SELECT m.area,u."variantId" id,k.value code,count(*) qty FROM mapping m JOIN "ProductSerialItem" u ON u."warehouseId"=m.dest
   JOIN "SerialIdentifier" k ON k."serialId"=u.id GROUP BY m.area,u."variantId",k.value
 ), code_diff AS (
  SELECT a.area,a.id,sum(greatest(a.src-a.tgt,0)) src,sum(greatest(a.tgt-a.src,0)) tgt FROM (
   SELECT coalesce(x.area,y.area) area,coalesce(x.id,y.id) id,coalesce(x.qty,0) src,coalesce(y.qty,0) tgt
   FROM src_codes x FULL JOIN tgt_codes y USING(area,id,code)
  )a GROUP BY a.area,a.id
 ), missing AS (
  SELECT su.area,su.id,count(*) qty FROM source_units su WHERE num_nonnulls(su.imei,su.imei2,su.serial_no)=0 GROUP BY su.area,su.id
 ), keys AS (SELECT a.area,a.id FROM source a UNION SELECT b.area,b.id FROM target b UNION SELECT c.area,c.id FROM code_diff c UNION SELECT d.area,d.id FROM missing d)
 SELECT k.area,k.id,coalesce(p.name,v.name,k.id::text),coalesce(x.qty,0)::numeric,coalesce(y.qty,0)::numeric,
   coalesce(cd.src,0)::bigint,coalesce(cd.tgt,0)::bigint,coalesce(m.qty,0)::bigint
 FROM keys k LEFT JOIN source x ON x.area=k.area AND x.id=k.id LEFT JOIN target y ON y.area=k.area AND y.id=k.id
  LEFT JOIN code_diff cd ON cd.area=k.area AND cd.id=k.id LEFT JOIN missing m ON m.area=k.area AND m.id=k.id
  LEFT JOIN public.products p ON p.id=k.id LEFT JOIN "ModelVariant" v ON v.id=k.id;
END $$;
REVOKE ALL ON FUNCTION wf_legacy_catalog_rows(),wf_legacy_stock_rows(uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_legacy_inventory(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE off integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0))); filt text:=coalesce(p->>'filter','');
  result jsonb;
BEGIN
 IF NOT wf_management_permission(p_store) OR NOT EXISTS(SELECT FROM "Store" WHERE id=p_store AND active)
  THEN RAISE EXCEPTION 'Сверка доступна владельцу и управляющему точки' USING ERRCODE='42501'; END IF;
 IF NOT wf_legacy_inventory_present() THEN RETURN jsonb_build_object('sourceReady',false,'rows','[]'::jsonb); END IF;
 IF p_view='legacyCatalog' THEN
  IF NOT wf_legacy_catalog_owner(p_store) THEN RETURN jsonb_build_object('sourceReady',true,'ownerRequired',true,'rows','[]'::jsonb); END IF;
  WITH source AS MATERIALIZED (SELECT * FROM wf_legacy_catalog_rows()),
  chunk AS (SELECT x.id,x.name,x.sku,x.barcode,x.state,x.issue FROM source x WHERE filt='' OR x.state=filt ORDER BY x.name,x.id LIMIT 51 OFFSET off)
  SELECT jsonb_build_object('sourceReady',true,'total',count(*),'ready',count(*) FILTER (WHERE x.state='ready'),
    'review',count(*) FILTER (WHERE x.state='review'),'matched',count(*) FILTER (WHERE x.state IN ('kept','same')),
    'fingerprint',wf_digest(coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]')),
    'rows',coalesce((SELECT jsonb_agg(y ORDER BY y.name,y.id) FROM chunk y),'[]')) INTO result
   FROM source x;
 ELSIF p_view='legacyBalances' THEN
  WITH diffs AS MATERIALIZED (SELECT x.*,x.source_qty<>x.target_qty OR x.source_only_codes>0 OR x.target_only_codes>0 OR x.missing_codes>0 differs
   FROM wf_legacy_stock_rows(p_store)x),
  page AS (SELECT * FROM diffs x WHERE filt<>'different' OR x.differs ORDER BY x.differs DESC,x.area,x.name,x.id LIMIT 51 OFFSET off),
  areas AS (SELECT d.area,count(*) positions,sum(d.source_qty) source,sum(d.target_qty) target,count(*) FILTER(WHERE d.differs) discrepancies FROM diffs d GROUP BY d.area),
  unmapped AS (
   SELECT w.id,w.name,w.point_id IS NULL shared,sum(st.qty) quantity FROM public.warehouses w JOIN public.stock st ON st.warehouse_id=w.id AND st.qty>0
   LEFT JOIN public.points pt ON pt.id=p_store
   WHERE (w.point_id=p_store AND (w.id IS DISTINCT FROM pt.cash_wh AND w.id IS DISTINCT FROM pt.service_wh OR NOT w.is_active OR pt.cash_wh=pt.service_wh))
     OR (w.point_id IS NULL AND wf_legacy_catalog_owner(p_store))
   GROUP BY w.id
  )
  SELECT jsonb_build_object('sourceReady',true,'rows',coalesce((SELECT jsonb_agg(x ORDER BY x.differs DESC,x.area,x.name,x.id) FROM page x),'[]'),
    'areas',coalesce((SELECT jsonb_agg(x ORDER BY x.area) FROM areas x),'[]'),
    'unmapped',coalesce((SELECT jsonb_agg(x ORDER BY x.shared,x.name,x.id) FROM unmapped x),'[]'),
    'mappingValid',EXISTS(SELECT FROM public.points pt JOIN public.warehouses w ON w.id=pt.cash_wh AND w.point_id=pt.id AND w.is_active
     WHERE pt.id=p_store AND pt.is_active AND pt.cash_wh IS DISTINCT FROM pt.service_wh
      AND (pt.service_wh IS NULL OR EXISTS(SELECT FROM public.warehouses v WHERE v.id=pt.service_wh AND v.point_id=pt.id AND v.is_active)))) INTO result;
 ELSE RAISE EXCEPTION 'Неизвестный раздел сверки';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_legacy_catalog_import(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; request_digest text; source_digest text; rows jsonb; item record;
 n integer:=0; result jsonb;
BEGIN
 IF NOT wf_legacy_catalog_owner(p_store) THEN RAISE EXCEPTION 'Перенос справочника доступен владельцу компании' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 request_digest:=wf_digest(p);
 PERFORM 1 FROM "Store" WHERE id=p_store AND active AND ("workflowUiEnabled" OR "isTest") FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Точка не подключена к новому учёту'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'legacy_catalog_import' OR prior.digest<>request_digest
  THEN RAISE EXCEPTION 'Ключ запроса используется другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 BEGIN
  LOCK TABLE public.products,public.categories IN SHARE MODE NOWAIT;
  LOCK TABLE "ProductModel","ModelVariant" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'Каталог сейчас редактируется. Повторите через несколько секунд'; END;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]') INTO rows FROM wf_legacy_catalog_rows()x;
 source_digest:=wf_digest(rows);
 IF source_digest IS DISTINCT FROM p->>'fingerprint' THEN RAISE EXCEPTION 'Данные изменились после просмотра. Обновите сверку'; END IF;
 FOR item IN SELECT * FROM jsonb_to_recordset(rows) AS t(id uuid,state text,payload jsonb) WHERE state='ready' ORDER BY id LOOP
  INSERT INTO "ProductModel"(id,name,brand,category,tracking)
   VALUES(item.id,item.payload->>'name',item.payload->>'brand',item.payload->>'category',(item.payload->>'tracking')::"Tracking");
  INSERT INTO "ModelVariant"(id,"modelId",name,sku,barcode,memory,color,attributes,"retailPrice","minStockThreshold",active)
   VALUES(item.id,item.id,item.payload->>'name',item.payload->>'sku',item.payload->>'barcode',item.payload->>'memory',item.payload->>'color',
    item.payload->'attributes',(item.payload->>'price')::numeric,(item.payload->>'minimum')::numeric,(item.payload->>'active')::boolean);
  n:=n+1;
 END LOOP;
 result:=jsonb_build_object('created',n,'stockChanged',false);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'legacy_catalog_import',request_digest,result);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 PERFORM wf_audit(p_store,'ModelVariant',p_request,'LEGACY_CATALOG_IMPORT',null,null,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_legacy_inventory(uuid,text,jsonb),public.icase_legacy_catalog_import(uuid,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_legacy_inventory(uuid,text,jsonb),public.icase_legacy_catalog_import(uuid,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

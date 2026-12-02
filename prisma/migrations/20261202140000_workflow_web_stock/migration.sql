BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE FUNCTION wf_web_stock(p_store uuid,p_requested jsonb,p_published jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 WITH point AS (
  SELECT w.id FROM "Store" s JOIN "SubWarehouse" w ON w."storeId"=s.id
   WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest" AND w.kind='SHOWROOM'
 ), products AS (
  SELECT DISTINCT q.sku FROM jsonb_array_elements_text(p_requested) q(sku) WHERE p_published ? q.sku
 ), variants AS (
  SELECT v.id,v.sku,m.tracking,v."retailPrice"
   FROM products x JOIN "ModelVariant" v ON v.sku=x.sku
   JOIN "ProductModel" m ON m.id=v."modelId"
   WHERE v.active AND NOT v."awaitingApproval" AND NOT m."isTest"
     AND v.name !~* '^QA-' AND m.name !~* '^QA-'
     AND m.tracking IN ('SERIALIZED','BATCH_FIFO')
     AND (SELECT count(*) FROM "ModelVariant" other WHERE other.sku=v.sku AND other.active)=1
 ), quantities AS (
  SELECT v.sku,least(2147483647,greatest(0,floor(
   CASE v.tracking WHEN 'BATCH_FIFO' THEN
     (SELECT coalesce(sum(b.remaining),0) FROM "BatchStock" b WHERE b."warehouseId"=p.id AND b."variantId"=v.id AND b.remaining>0)
     -(SELECT coalesce(sum(h.quantity),0) FROM "OrderBatchHold" h WHERE h."warehouseId"=p.id AND h."variantId"=v.id AND h."expiresAt">statement_timestamp())
   ELSE
     (SELECT count(*) FROM "ProductSerialItem" u WHERE u."warehouseId"=p.id AND u."variantId"=v.id
      AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX')
      AND coalesce(u."retailPriceRub",v."retailPrice")=v."retailPrice"
      AND EXISTS(SELECT FROM "SerialIdentifier" si WHERE si."serialId"=u.id)
      AND NOT EXISTS(SELECT FROM "SerialReservation" sr WHERE sr."serialId"=u.id))
   END)))::integer AS available
  FROM variants v CROSS JOIN point p
 )
 SELECT CASE WHEN EXISTS(SELECT FROM point)
 THEN jsonb_build_object('asOf',statement_timestamp(),'items',
  coalesce((SELECT jsonb_agg(jsonb_build_object('sku',sku,'available',available) ORDER BY sku) FROM quantities),'[]'::jsonb))
 ELSE NULL END
$$;
REVOKE ALL ON FUNCTION wf_web_stock(uuid,jsonb,jsonb) FROM PUBLIC;
CREATE FUNCTION public.workflow_web_stock_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN '{}'::jsonb; END IF;
 EXECUTE $q$SELECT coalesce(jsonb_object_agg(name,decrypted_secret),'{}'::jsonb) FROM vault.decrypted_secrets
 WHERE name IN ('icase_workflow_web_stock_secret','icase_workflow_woo_store','icase_workflow_web_stock_skus')$q$ INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.workflow_web_stock(p_skus jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE c jsonb:=public.workflow_web_stock_config(); published jsonb;
BEGIN
 IF coalesce(length(c->>'icase_workflow_web_stock_secret'),0)<32 OR c->>'icase_workflow_woo_store' IS NULL
    OR c->>'icase_workflow_web_stock_skus' IS NULL THEN RETURN NULL; END IF;
 IF jsonb_typeof(p_skus) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF jsonb_array_length(p_skus) NOT BETWEEN 1 AND 50 THEN RETURN NULL; END IF;
 published:=(c->>'icase_workflow_web_stock_skus')::jsonb;
 IF jsonb_typeof(published) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 RETURN wf_web_stock((c->>'icase_workflow_woo_store')::uuid,p_skus,published);
END $$;
REVOKE ALL ON FUNCTION public.workflow_web_stock_config(),public.workflow_web_stock(jsonb) FROM PUBLIC;
DO $access$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN
   EXECUTE 'REVOKE ALL ON FUNCTION public.workflow_web_stock_config(),public.workflow_web_stock(jsonb) FROM '||quote_ident(r);
  END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN
  GRANT EXECUTE ON FUNCTION public.workflow_web_stock_config(),public.workflow_web_stock(jsonb) TO service_role;
 END IF;
END $access$;
COMMIT;

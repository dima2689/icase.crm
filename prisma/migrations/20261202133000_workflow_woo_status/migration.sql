BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
CREATE FUNCTION wf_woo_status(p_store uuid,p_external text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',w."externalId",'fulfillment',
  CASE WHEN o.state='COMPLETED' THEN 'collected'
       WHEN o.state='CANCELLED' THEN 'cancelled'
       WHEN o.state IN ('READY','RESERVED') AND EXISTS(SELECT FROM "OrderLine" WHERE "orderId"=o.id)
        AND NOT EXISTS(SELECT FROM "OrderLine" l WHERE l."orderId"=o.id
         AND NOT (EXISTS(SELECT FROM "SerialReservation" sr WHERE sr."orderId"=o.id AND sr."storeId"=p_store AND sr."serialId"=l."serialId" AND sr."expiresAt">statement_timestamp())
           OR EXISTS(SELECT FROM "OrderBatchHold" h WHERE h."orderLineId"=l.id AND h."warehouseId"=wf_wh(p_store,'SHOWROOM') AND h.quantity=l.quantity AND h."expiresAt">statement_timestamp())))
        THEN CASE WHEN o.state='READY' THEN 'ready' ELSE 'reserved' END
       ELSE 'awaiting_confirmation' END)
 FROM "WooOrderLink" w JOIN "CustomerOrder" o ON o.id=w."orderId"
 JOIN "Store" s ON s.id=o."storeId" AND s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest"
 WHERE w."externalId"=p_external AND o.kind='WEB'
$$;
REVOKE ALL ON FUNCTION wf_woo_status(uuid,text) FROM PUBLIC;
CREATE FUNCTION public.workflow_woo_status_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN '{}'::jsonb; END IF;
 EXECUTE $q$SELECT coalesce(jsonb_object_agg(name,decrypted_secret),'{}'::jsonb) FROM vault.decrypted_secrets
 WHERE name IN ('icase_workflow_woo_status_secret','icase_workflow_woo_store')$q$ INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.workflow_woo_status(p_external_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE c jsonb:=public.workflow_woo_status_config();
BEGIN
 IF coalesce(length(c->>'icase_workflow_woo_status_secret'),0)<32 OR c->>'icase_workflow_woo_store' IS NULL
 THEN RETURN NULL; END IF;
 IF p_external_id IS NULL OR p_external_id !~ '^[1-9][0-9]{0,15}$' THEN RETURN NULL; END IF;
 RETURN wf_woo_status((c->>'icase_workflow_woo_store')::uuid,p_external_id);
END $$;
REVOKE ALL ON FUNCTION public.workflow_woo_status_config(),public.workflow_woo_status(text) FROM PUBLIC;
DO $access$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN
   EXECUTE 'REVOKE ALL ON FUNCTION public.workflow_woo_status_config(),public.workflow_woo_status(text) FROM '||quote_ident(r);
  END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN
  GRANT EXECUTE ON FUNCTION public.workflow_woo_status_config(),public.workflow_woo_status(text) TO service_role;
 END IF;
END $access$;
COMMIT;

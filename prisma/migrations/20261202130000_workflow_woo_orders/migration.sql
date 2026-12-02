BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "WooOrderLink" (
 "externalId" text PRIMARY KEY, "orderId" uuid UNIQUE REFERENCES "CustomerOrder",
 digest text, cancelled boolean NOT NULL DEFAULT false,
 CHECK (cancelled OR ("orderId" IS NOT NULL AND digest IS NOT NULL))
);

CREATE FUNCTION wf_woo_intake(p_store uuid,p_actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE external_id text:=p->>'externalId'; prior "WooOrderLink"; order_id uuid; customer uuid; state "OrderState";
 item jsonb; v "ModelVariant"; track "Tracking"; qty integer; unit_price numeric; line_id uuid; instance uuid; code text;
 previous "SerialState"; deadline timestamptz; payload_hash text; old_claims text:=current_setting('request.jwt.claims',true);
BEGIN
 IF external_id IS NULL OR external_id !~ '^[1-9][0-9]{0,18}$'
  OR p->>'operation' IS NULL OR p->>'operation' NOT IN ('reserve','cancel') THEN RAISE EXCEPTION 'Invalid WooCommerce order'; END IF;
 IF NOT EXISTS(SELECT FROM "Store" s JOIN "StoreRole" r ON r."storeId"=s.id AND r."userId"=p_actor
   JOIN "User" u ON u.id=r."userId" AND u.active JOIN "RolePermission" perm ON perm.role=r.role AND perm.permission='reserve'
   WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest" AND s.name !~* '^QA-')
 THEN RAISE EXCEPTION 'Store or integration account unavailable' USING ERRCODE='42501'; END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('woo-order:'||external_id,0));
 SELECT * INTO prior FROM "WooOrderLink" WHERE "externalId"=external_id;
 IF prior."orderId" IS NOT NULL THEN
   SELECT o.id,o.state INTO order_id,state FROM "CustomerOrder" o WHERE o.id=prior."orderId" AND o."storeId"=p_store FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Order belongs to another store' USING ERRCODE='42501'; END IF;
 END IF;
 IF prior.cancelled THEN RETURN jsonb_build_object('orderId',order_id,'state','CANCELLED','replayed',true); END IF;

 PERFORM set_config('request.jwt.claims',(coalesce(nullif(old_claims,''),'{}')::jsonb||jsonb_build_object('sub',p_actor))::text,true);
 IF p->>'operation'='cancel' THEN
   IF state='COMPLETED' THEN RAISE EXCEPTION 'Completed order requires a return' USING ERRCODE='23514'; END IF;
   IF EXISTS(SELECT FROM "Advance" WHERE "orderId"=order_id) THEN RAISE EXCEPTION 'Order has a recorded payment' USING ERRCODE='23514'; END IF;
   IF order_id IS NOT NULL THEN
     FOR instance IN SELECT "serialId" FROM "SerialReservation" WHERE "orderId"=order_id ORDER BY "serialId" LOOP
       PERFORM 1 FROM "ProductSerialItem" WHERE id=instance FOR UPDATE;
       DELETE FROM "SerialReservation" WHERE "serialId"=instance AND "orderId"=order_id RETURNING "previousState" INTO previous;
       IF FOUND THEN PERFORM wf_move_serial(p_store,instance,previous,wf_wh(p_store,'SHOWROOM'),'Отмена заказа WooCommerce'); END IF;
     END LOOP;
     DELETE FROM "OrderBatchHold" h USING "OrderLine" l WHERE h."orderLineId"=l.id AND l."orderId"=order_id;
     UPDATE "CustomerOrder" SET state='CANCELLED' WHERE id=order_id;
     PERFORM wf_audit(p_store,'CustomerOrder',order_id,'WOO_CANCEL',null,to_jsonb(state),null);
   END IF;
   INSERT INTO "WooOrderLink"("externalId",cancelled) VALUES(external_id,true)
   ON CONFLICT ("externalId") DO UPDATE SET cancelled=true;
   PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
   RETURN jsonb_build_object('orderId',order_id,'state','CANCELLED','replayed',false);
 END IF;

 payload_hash:=wf_digest(p);
 IF prior."orderId" IS NOT NULL THEN
   IF prior.digest IS DISTINCT FROM payload_hash THEN
     RAISE EXCEPTION 'Existing order changed, manual review required' USING ERRCODE='23514';
   END IF;
   SELECT min(t) INTO deadline FROM (
     SELECT "expiresAt" AS t FROM "SerialReservation" WHERE "orderId"=order_id
     UNION ALL
     SELECT h."expiresAt" FROM "OrderBatchHold" h JOIN "OrderLine" l ON l.id=h."orderLineId" WHERE l."orderId"=order_id
   ) holds;
   PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
   RETURN jsonb_build_object('orderId',order_id,'state',state,'expiresAt',deadline,'replayed',true);
 END IF;
 IF coalesce(p->>'phone','') !~ '^\+7[0-9]{10}$' OR nullif(btrim(p->>'name'),'') IS NULL
    OR jsonb_typeof(p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 50
 THEN RAISE EXCEPTION 'Invalid customer or order items' USING ERRCODE='23514'; END IF;

 INSERT INTO "Customer"(name,phone) VALUES(left(p->>'name',160),p->>'phone') ON CONFLICT(phone) DO NOTHING;
 SELECT id INTO STRICT customer FROM "Customer" WHERE phone=p->>'phone';
 INSERT INTO "CustomerOrder"(number,"storeId","customerId",kind,state)
 VALUES('С-'||external_id,p_store,customer,'WEB','WAITING') RETURNING id INTO order_id;

 deadline:=clock_timestamp()+interval '15 minutes';
 -- All lines and holds are in the same transaction. A shortage on any line rolls back the order.
 FOR item IN SELECT value FROM jsonb_array_elements(p->'items') ORDER BY value->>'sku' LOOP
   SELECT mv.* INTO v FROM "ModelVariant" mv JOIN "ProductModel" pm ON pm.id=mv."modelId"
   WHERE mv.sku=item->>'sku' AND mv.active AND NOT mv."awaitingApproval" AND NOT pm."isTest"
     AND mv.name !~* '^QA-' AND pm.name !~* '^QA-';
   IF NOT FOUND OR (SELECT count(*) FROM "ModelVariant" WHERE sku=item->>'sku' AND active)<>1
   THEN RAISE EXCEPTION 'Unknown or ambiguous SKU' USING ERRCODE='23514'; END IF;
   SELECT tracking INTO track FROM "ProductModel" WHERE id=v."modelId";
   qty:=(item->>'quantity')::int;
   unit_price:=(item->>'unitPriceRub')::numeric;
   IF qty IS NULL OR qty NOT BETWEEN 1 AND 50 OR unit_price IS NULL OR unit_price<0 OR unit_price<>round(unit_price,2)
     OR unit_price::text IN ('NaN','Infinity','-Infinity') OR track NOT IN ('SERIALIZED','BATCH_FIFO')
   THEN RAISE EXCEPTION 'Unsupported order line' USING ERRCODE='23514'; END IF;
   IF track='SERIALIZED' THEN
     FOR n IN 1..qty LOOP
       SELECT u.id,c.value INTO instance,code FROM "ProductSerialItem" u
       JOIN LATERAL (SELECT value FROM "SerialIdentifier" WHERE "serialId"=u.id ORDER BY kind LIMIT 1) c ON true
       WHERE u."variantId"=v.id AND u."warehouseId"=wf_wh(p_store,'SHOWROOM')
        AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX')
        AND coalesce(u."retailPriceRub",v."retailPrice")=unit_price
       ORDER BY u."receivedAt",u.id LIMIT 1 FOR UPDATE OF u SKIP LOCKED;
       IF NOT FOUND THEN RAISE EXCEPTION 'No matching serial item in stock' USING ERRCODE='23514'; END IF;
       INSERT INTO "OrderLine"("orderId","variantId","serialId",quantity,"priceRub") VALUES(order_id,v.id,instance,1,unit_price);
       PERFORM wf_reserve(p_store,jsonb_build_object('orderId',order_id,'code',code));
     END LOOP;
   ELSE
     IF unit_price<>v."retailPrice" THEN RAISE EXCEPTION 'Website price is out of date' USING ERRCODE='23514'; END IF;
     INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub") VALUES(order_id,v.id,qty,unit_price) RETURNING id INTO line_id;
     PERFORM wf_reserve_quantity(p_store,jsonb_build_object('orderId',order_id,'orderLineId',line_id));
   END IF;
 END LOOP;
 UPDATE "SerialReservation" SET "expiresAt"=deadline WHERE "orderId"=order_id;
 UPDATE "OrderBatchHold" h SET "expiresAt"=deadline FROM "OrderLine" l WHERE h."orderLineId"=l.id AND l."orderId"=order_id;
 INSERT INTO "WooOrderLink" VALUES(external_id,order_id,payload_hash,false);
 PERFORM wf_audit(p_store,'CustomerOrder',order_id,'WOO_RESERVE',null,null,jsonb_build_object('externalId',external_id));
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 RETURN jsonb_build_object('orderId',order_id,'state','RESERVED','expiresAt',deadline,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION wf_woo_intake(uuid,uuid,jsonb) FROM PUBLIC;

CREATE FUNCTION public.workflow_woo_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN '{}'::jsonb; END IF;
 EXECUTE $q$SELECT coalesce(jsonb_object_agg(name,decrypted_secret),'{}'::jsonb) FROM vault.decrypted_secrets
 WHERE name IN ('icase_workflow_woo_secret','icase_workflow_woo_store','icase_workflow_woo_actor')$q$ INTO result;
 RETURN result;
END $$;

CREATE FUNCTION public.workflow_woo_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE c jsonb:=public.workflow_woo_config();
BEGIN
 IF coalesce(length(c->>'icase_workflow_woo_secret'),0)<32 OR c->>'icase_workflow_woo_store' IS NULL OR c->>'icase_workflow_woo_actor' IS NULL
 THEN RAISE EXCEPTION 'Webhook disabled' USING ERRCODE='42501'; END IF;
 RETURN wf_woo_intake((c->>'icase_workflow_woo_store')::uuid,(c->>'icase_workflow_woo_actor')::uuid,p);
END $$;

REVOKE ALL ON FUNCTION public.workflow_woo_config(),public.workflow_woo_ingest(jsonb) FROM PUBLIC;
DO $access$
DECLARE role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
   EXECUTE 'REVOKE ALL ON FUNCTION public.workflow_woo_config(),public.workflow_woo_ingest(jsonb) FROM '||quote_ident(role_name);
  END IF;
 END LOOP;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
  GRANT EXECUTE ON FUNCTION public.workflow_woo_config(),public.workflow_woo_ingest(jsonb) TO service_role;
 END IF;
END $access$;
COMMIT;

BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE s uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid();
 b uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); serial uuid; o uuid; client uuid; serial_line uuid; wallet uuid; result jsonb; saved jsonb; payload jsonb;
BEGIN
 INSERT INTO "Store"(id,name,"workflowUiEnabled") VALUES(s,'Витрина теста WooCommerce',true);
 INSERT INTO "User"(id,name) VALUES(actor,'Учётная запись интеграции');
 INSERT INTO "StoreRole" VALUES(actor,s,'MANAGER');
 INSERT INTO "ProductModel"(id,name,tracking) VALUES(m1,'Аксессуар теста','BATCH_FIFO'),(m2,'Устройство теста','SERIALIZED');
 INSERT INTO "ModelVariant"(id,"modelId",name,sku,"retailPrice") VALUES
   (b,m1,'Аксессуар теста','ZZ-WEB-BATCH',100),(v,m2,'Устройство теста','ZZ-WEB-SERIAL',200);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 PERFORM wf_receive(s,jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',b,'qty',5,'unitAmount',30,'currency','RUB','rate',1),
   jsonb_build_object('variantId',v,'qty',1,'unitAmount',50,'currency','RUB','rate',1,'code','WOO-TEST-SN','condition','NEW'))));
 SELECT "serialId" INTO STRICT serial FROM "SerialIdentifier" WHERE value='WOO-TEST-SN';
 payload:='{"externalId":"879231","operation":"reserve","phone":"+79000001402","name":"Покупатель теста","items":[
  {"sku":"ZZ-WEB-BATCH","quantity":2,"unitPriceRub":"100.00"},{"sku":"ZZ-WEB-SERIAL","quantity":1,"unitPriceRub":"200.00"}]}';
 saved:=wf_woo_intake(s,actor,payload);
 o:=(saved->>'orderId')::uuid;
 ASSERT o IS NOT NULL AND saved->>'state'='RESERVED' AND (saved->>'expiresAt')::timestamptz>clock_timestamp();
 ASSERT (SELECT kind='WEB' AND state='RESERVED' FROM "CustomerOrder" WHERE id=o);
 ASSERT (SELECT count(*)=2 FROM "OrderLine" WHERE "orderId"=o);
 ASSERT (SELECT count(*)=1 FROM "SerialReservation" WHERE "orderId"=o AND "serialId"=serial);
 ASSERT (SELECT sum(h.quantity)=2 FROM "OrderBatchHold" h JOIN "OrderLine" l ON l.id=h."orderLineId" WHERE l."orderId"=o);
 result:=wf_woo_intake(s,actor,payload);
 ASSERT result=(saved||'{"replayed":true}'::jsonb);
 BEGIN
  PERFORM wf_woo_intake(s,actor,jsonb_set(payload,'{items,0,quantity}','1'));
  RAISE EXCEPTION 'Edited payload was accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  -- First the batch line can be held, then the unavailable serial line fails.
  PERFORM wf_woo_intake(s,actor,payload||'{"externalId":"879232","phone":"+79000001403"}'::jsonb);
  RAISE EXCEPTION 'Shortage was accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 ASSERT NOT EXISTS(SELECT FROM "CustomerOrder" WHERE number='С-879232');
 ASSERT NOT EXISTS(SELECT FROM "Customer" WHERE phone='+79000001403');
 ASSERT (SELECT sum(quantity)=2 FROM "OrderBatchHold" WHERE "variantId"=b);
 result:=wf_woo_intake(s,actor,'{"externalId":"879231","operation":"cancel"}');
 ASSERT (result->>'orderId')::uuid=o AND result->>'state'='CANCELLED';
 ASSERT (SELECT state='CANCELLED' FROM "CustomerOrder" WHERE id=o);
 ASSERT (SELECT state='IN_STOCK_NEW' AND "warehouseId"=wf_wh(s,'SHOWROOM') FROM "ProductSerialItem" WHERE id=serial);
 ASSERT NOT EXISTS(SELECT FROM "SerialReservation" WHERE "orderId"=o);
 ASSERT NOT EXISTS(SELECT FROM "OrderBatchHold" WHERE "variantId"=b);
 ASSERT (SELECT sum(remaining)=5 FROM "BatchStock" WHERE "variantId"=b);
 ASSERT wf_woo_intake(s,actor,payload)->>'replayed'='true';
 PERFORM wf_woo_intake(s,actor,'{"externalId":"879233","operation":"cancel"}');
 result:=wf_woo_intake(s,actor,payload||'{"externalId":"879233"}'::jsonb);
 ASSERT result->>'state'='CANCELLED' AND result->>'orderId' IS NULL;
 ASSERT NOT EXISTS(SELECT FROM "CustomerOrder" WHERE number='С-879233');
 ASSERT NOT EXISTS(SELECT FROM "Receipt" WHERE "storeId"=s);
 -- Cashier lookup and actual mixed-order checkout against the imported order.
 result:=wf_woo_intake(s,actor,payload||'{"externalId":"879234"}'::jsonb);
 o:=(result->>'orderId')::uuid;
 SELECT "customerId" INTO STRICT client FROM "CustomerOrder" WHERE id=o;
 SELECT id INTO STRICT serial_line FROM "OrderLine" WHERE "orderId"=o AND "serialId"=serial;
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,actor);
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Касса теста','KKT_CASH',0) RETURNING id INTO wallet;
 result:=public.icase_workflow(s,'lookup','{"query":"С-879234"}',gen_random_uuid());
 ASSERT (result#>>'{result,dueRub}')::numeric=400;
 result:=public.icase_workflow(s,'checkout',jsonb_build_object('customerId',client,
  'lines',jsonb_build_array(jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',o,'scans',jsonb_build_object(serial_line,'WOO-TEST-SN'))),
  'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',wallet,'amount',400))),gen_random_uuid());
 ASSERT (result->>'totalRub')::numeric=400;
 ASSERT (SELECT state='COMPLETED' FROM "CustomerOrder" WHERE id=o);
 ASSERT (SELECT state='SOLD' FROM "ProductSerialItem" WHERE id=serial);
 ASSERT (SELECT sum(remaining)=3 FROM "BatchStock" WHERE "variantId"=b);
 BEGIN
  PERFORM wf_woo_intake(s,actor,'{"externalId":"879234","operation":"cancel"}');
  RAISE EXCEPTION 'Completed order accepted for cancellation';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 ASSERT NOT has_function_privilege('anon','public.workflow_woo_config()','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.workflow_woo_ingest(jsonb)','EXECUTE');
END $test$;
ROLLBACK;

BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE src uuid; dst uuid; external uuid; inactive uuid; src_hall uuid; dst_hall uuid; transit uuid; worker uuid:=gen_random_uuid();
 recipient uuid:=gen_random_uuid(); variant uuid; serial_variant uuid; model uuid; unit_id uuid; order_id uuid; order_line uuid;
 dispatch uuid; ack uuid; key_id uuid; body jsonb; payload jsonb; result jsonb; count_doc uuid; count_info jsonb;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Склад-источник',true) RETURNING id INTO src;
 INSERT INTO "Store"(name,"isTest") VALUES('Склад-получатель',true) RETURNING id INTO dst;
 INSERT INTO "Store"(name,"isTest","workflowUiEnabled") VALUES('Другая среда',false,true) RETURNING id INTO external;
 INSERT INTO "Store"(name) VALUES('Классическая точка') RETURNING id INTO inactive;
 src_hall:=wf_wh(src,'SHOWROOM');dst_hall:=wf_wh(dst,'SHOWROOM');transit:=wf_wh(dst,'IN_TRANSIT');
 INSERT INTO "User"(id,name) VALUES(worker,'Сотрудник склада 1'),(recipient,'Сотрудник склада 2');
 INSERT INTO "StoreRole" VALUES(worker,src,'STOREKEEPER'),(recipient,dst,'STOREKEEPER'),(worker,external,'STOREKEEPER');
 PERFORM set_config('request.jwt.claim.sub',worker::text,true);
 IF public.icase_inventory_ops(src,'inventoryDestinations')->0->>'id' IS DISTINCT FROM dst::text
 OR jsonb_array_length(public.icase_inventory_ops(src,'inventoryDestinations'))<>1 THEN RAISE EXCEPTION 'Destinations not isolated'; END IF;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Товар партиями','BATCH_FIFO') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Кабель',200) RETURNING id INTO variant;
 PERFORM public.icase_workspace_command(src,'receive',jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',variant,'qty',2,'unitAmount',100.005,'rate',1,'currency','RUB'),
   jsonb_build_object('variantId',variant,'qty',3,'unitAmount',200.02,'rate',1,'currency','RUB'))),gen_random_uuid());
 INSERT INTO "CustomerOrder"(number,"storeId",kind,state) VALUES('ПЗ-СКЛАД-ТЕСТ',src,'PREORDER','WAITING') RETURNING id INTO order_id;
 INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub") VALUES(order_id,variant,1,200) RETURNING id INTO order_line;
 INSERT INTO "OrderBatchHold" VALUES(order_line,src_hall,variant,1,now()+interval '1 day');
 body:=jsonb_build_object('targetStoreId',dst,'tracking','BATCH_FIFO','quantity',3,'variantId',variant);
 BEGIN
  PERFORM public.icase_inventory_move(src,'dispatch',body||jsonb_build_object('targetStoreId',inactive),gen_random_uuid());
  RAISE EXCEPTION 'Classic store accepted transfer' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_inventory_move(src,'dispatch',body||jsonb_build_object('targetStoreId',external),gen_random_uuid());
  RAISE EXCEPTION 'Cross-environment transfer accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_inventory_move(src,'dispatch',body||'{"quantity":5}',gen_random_uuid());
  RAISE EXCEPTION 'Reserved stock was dispatched' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 key_id:=gen_random_uuid();
 result:=public.icase_inventory_move(src,'dispatch',body,key_id);
 dispatch:=(result->>'id')::uuid;
 IF dispatch IS NULL OR result<>public.icase_inventory_move(src,'dispatch',body,key_id) THEN RAISE EXCEPTION 'Dispatch retry mismatch'; END IF;
 IF (SELECT sum(remaining) FROM "BatchStock" WHERE "warehouseId"=src_hall)<>2
  OR (SELECT sum(remaining) FROM "BatchStock" WHERE "warehouseId"=transit) IS DISTINCT FROM 3::numeric
  OR EXISTS(SELECT FROM "BatchStock" WHERE "warehouseId"=dst_hall AND remaining<>0) THEN RAISE EXCEPTION 'Wrong in-transit balances'; END IF;
 IF (SELECT sum("lotCostRub") FROM "BatchStock" WHERE "warehouseId"=transit) IS DISTINCT FROM 400.03::numeric
  OR (SELECT count(*) FROM "BatchStock" WHERE "warehouseId"=transit)<>2 THEN RAISE EXCEPTION 'FIFO lots/cost not preserved'; END IF;
 IF public.icase_inventory_ops(external,'inventoryTransfers')<>'[]' THEN RAISE EXCEPTION 'Another store read transfer'; END IF;
 payload:=jsonb_build_object('id',dispatch,'counted',3);
 BEGIN
  PERFORM public.icase_inventory_move(dst,'receive',payload,gen_random_uuid());
  RAISE EXCEPTION 'Unauthorized actor accepted transfer';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',recipient::text,true);
 IF public.icase_inventory_ops(dst,'inventoryTransfers')->0->>'incoming' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Inbox missing'; END IF;
 BEGIN
  PERFORM public.icase_inventory_move(dst,'receive',payload||'{"counted":2}',gen_random_uuid());
  RAISE EXCEPTION 'Quantity mismatch accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 key_id:=gen_random_uuid();
 result:=public.icase_inventory_move(dst,'receive',payload,key_id);
 ack:=(result->>'receiptId')::uuid;
 IF ack IS NULL OR result<>public.icase_inventory_move(dst,'receive',payload,key_id) THEN RAISE EXCEPTION 'Receive retry mismatch'; END IF;
 BEGIN
  PERFORM public.icase_inventory_move(dst,'receive',payload,gen_random_uuid());
  RAISE EXCEPTION 'Re-receive with new key succeeded' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF (SELECT sum(remaining) FROM "BatchStock" WHERE "warehouseId"=dst_hall) IS DISTINCT FROM 3::numeric
  OR (SELECT sum("lotCostRub") FROM "BatchStock" WHERE "warehouseId"=dst_hall) IS DISTINCT FROM 400.03::numeric
  OR EXISTS(SELECT FROM "BatchStock" WHERE "warehouseId"=transit AND remaining<>0)
  OR EXISTS(SELECT FROM "FinancialTransaction" WHERE "documentId" IN (dispatch,ack)) THEN RAISE EXCEPTION 'Receipt changed value, in-transit balance, or profit'; END IF;

 count_doc:=(public.icase_workspace_command(dst,'stocktake',jsonb_build_object('variantId',variant,'quantity',2,'expected',3,'reason','Фактический пересчёт'),gen_random_uuid())->>'documentId')::uuid;
 count_info:=public.icase_inventory_ops(dst,'inventoryCount',jsonb_build_object('id',count_doc));
 IF count_info->'lines'->0->>'name' IS DISTINCT FROM 'Кабель' OR (count_info->'lines'->0->>'difference')::numeric IS DISTINCT FROM -1::numeric
 OR public.icase_inventory_ops(dst,'inventoryJournal','{"kind":"STOCKTAKE"}')->0->>'id' IS DISTINCT FROM count_doc::text
 THEN RAISE EXCEPTION 'Stocktake reconciliation missing'; END IF;
 BEGIN
  PERFORM public.icase_inventory_ops(src,'inventoryCount',jsonb_build_object('id',count_doc));
  RAISE EXCEPTION 'Cross-point count read succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 PERFORM set_config('request.jwt.claim.sub',worker::text,true);
 INSERT INTO "ProductModel"(name,tracking) VALUES('Серийный товар','SERIALIZED') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Телефон',500) RETURNING id INTO serial_variant;
 PERFORM public.icase_workspace_command(src,'receive',jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',serial_variant,'qty',1,'unitAmount',175,'rate',1,'currency','RUB','code','SERIAL-MOVE-A','condition','OPEN_BOX'))),gen_random_uuid());
 SELECT id INTO unit_id FROM "ProductSerialItem" WHERE "variantId"=serial_variant;
 dispatch:=(public.icase_inventory_move(src,'dispatch',jsonb_build_object('targetStoreId',dst,'tracking','SERIALIZED','code','serial-move-a'),gen_random_uuid())->>'id')::uuid;
 IF NOT EXISTS(SELECT FROM "ProductSerialItem" WHERE id=unit_id AND "warehouseId"=transit AND state='IN_TRANSIT') THEN RAISE EXCEPTION 'Serial never moved to transit'; END IF;
 PERFORM set_config('request.jwt.claim.sub',recipient::text,true);
 BEGIN
  PERFORM public.icase_inventory_move(dst,'receive',jsonb_build_object('id',dispatch,'code','OTHER'),gen_random_uuid());
  RAISE EXCEPTION 'Wrong serial accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_inventory_move(dst,'receive',jsonb_build_object('id',dispatch,'code','SERIAL-MOVE-A'),gen_random_uuid());
 IF NOT EXISTS(SELECT FROM "ProductSerialItem" WHERE id=unit_id AND "warehouseId"=dst_hall AND state='OPEN_BOX' AND "purchasePriceRub"=175)
 THEN RAISE EXCEPTION 'Serial lost prior condition or value'; END IF;
END $$;
ROLLBACK;

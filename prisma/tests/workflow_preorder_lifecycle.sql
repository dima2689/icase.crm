BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; other uuid; actor uuid:=gen_random_uuid(); client uuid; wallet uuid; m uuid; v uuid; serial_variant uuid;
 order_id uuid; serial_order uuid; order_line uuid; advance_receipt uuid; issued uuid; key_id uuid; code text;
 req jsonb; r jsonb; state_result jsonb; pz jsonb; serials jsonb; checkout jsonb; need numeric;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Этапы предзаказа',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Чужой предзаказ',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(actor,'Кассир теста');
 INSERT INTO "StoreRole" VALUES(actor,s,'OWNER'),(actor,other,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO "Customer"(name,phone) VALUES('Клиент теста','+79001238888') RETURNING id INTO client;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Наличные теста','KKT_CASH',0) RETURNING id INTO wallet;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Кабель',990) RETURNING id INTO v;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Устройство','SERIALIZED') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Телефон',1500) RETURNING id INTO serial_variant;
 pz:=jsonb_build_object('customerId',client,'variantId',v,'expectedPrice',990,'quantity',2);
 order_id:=(public.icase_preorder_create(s,pz,gen_random_uuid())->>'id')::uuid;
 SELECT id INTO order_line FROM "OrderLine" WHERE "orderId"=order_id;
 req:=jsonb_build_object('id',order_id,'payment',jsonb_build_object('method','CASH','walletId',wallet,'amount',600));
 BEGIN
  PERFORM public.icase_preorder_lifecycle(s,'advance',req,gen_random_uuid());
  RAISE EXCEPTION 'Advance accepted before shift' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',order_id),gen_random_uuid());
  RAISE EXCEPTION 'Reserve posted without stock' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_workspace_command(s,'shift_open','{"openingCash":0}',gen_random_uuid());
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',v,'qty',4,'unitAmount',150,'rate',1,'currency','RUB'),
   jsonb_build_object('variantId',serial_variant,'qty',1,'unitAmount',800,'rate',1,'currency','RUB','code','PZ-A01','condition','NEW'),
   jsonb_build_object('variantId',serial_variant,'qty',1,'unitAmount',800,'rate',1,'currency','RUB','code','PZ-B02','condition','NEW'))),gen_random_uuid());
 BEGIN
   PERFORM public.icase_preorder_lifecycle(other,'advance',req,gen_random_uuid());
   RAISE EXCEPTION 'Cross-store advance succeeded' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception OR insufficient_privilege THEN NULL; END;
 key_id:=gen_random_uuid();r:=public.icase_preorder_lifecycle(s,'advance',req,key_id);advance_receipt:=(r->>'receiptId')::uuid;
 IF advance_receipt IS NULL OR r<>public.icase_preorder_lifecycle(s,'advance',req,key_id)
  OR (SELECT count(*) FROM "Advance" WHERE "orderId"=order_id)<>1
  OR (SELECT sum("amountRub") FROM "LedgerEntry" WHERE "walletId"=wallet) IS DISTINCT FROM 600::numeric
 THEN RAISE EXCEPTION 'Wrong advance amount or duplicate'; END IF;
 state_result:=public.icase_preorder_status(s,order_id);
 IF (state_result->>'due')::numeric IS DISTINCT FROM 1380::numeric OR state_result->'held'->>'ready' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'Advance or reserve state incorrect'; END IF;
 BEGIN
  PERFORM public.icase_preorder_lifecycle(s,'advance',jsonb_set(req,'{payment,amount}','1381'),gen_random_uuid());
  RAISE EXCEPTION 'Overpayment accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;

 PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',order_id),gen_random_uuid());
 IF NOT EXISTS(SELECT FROM "OrderBatchHold" WHERE "orderLineId"=order_line AND quantity=2 AND "expiresAt">clock_timestamp()+interval '1 hour')
  OR public.icase_preorder_status(s,order_id)->'held'->>'ready' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Paid order was not reserved'; END IF;
 PERFORM public.icase_preorder_lifecycle(s,'release',jsonb_build_object('id',order_id),gen_random_uuid());
 IF EXISTS(SELECT FROM "OrderBatchHold" WHERE "orderLineId"=order_line)
  OR (public.icase_preorder_status(s,order_id)->>'paid')::numeric IS DISTINCT FROM 600::numeric THEN RAISE EXCEPTION 'Release changed advance or left reservation'; END IF;
 PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',order_id),gen_random_uuid());

 UPDATE "OrderBatchHold" SET "expiresAt"=now()-interval '1 second' WHERE "orderLineId"=order_line;
 IF public.icase_preorder_status(s,order_id)->'held'->>'ready' IS DISTINCT FROM 'false'
  OR public.icase_workspace(s,'ready')->0 IS NOT NULL
  OR public.icase_customer_desk(s,'clientPreorders')->0->>'state' IS DISTINCT FROM 'WAITING'
  OR (SELECT preorders FROM wf_purchase_needs(s,'',ARRAY[v])) IS DISTINCT FROM 2::numeric
 THEN RAISE EXCEPTION 'Expired order not removed from ready queue or not returned to procurement'; END IF;
 checkout:=jsonb_build_object('customerId',client,
  'lines',jsonb_build_array(jsonb_build_object('kind','PREORDER_COMPLETE','orderId',order_id),jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',1,'expectedPriceRub',990)),
  'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',wallet,'amount',2370)));
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',checkout,gen_random_uuid());
  RAISE EXCEPTION 'Checkout accepted expired quantity hold' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF (SELECT sum(remaining) FROM "BatchStock" WHERE "variantId"=v)<>4 OR EXISTS(SELECT FROM "Advance" WHERE "orderId"=order_id AND "usedBy" IS NOT NULL)
  THEN RAISE EXCEPTION 'Failed checkout changed stock or consumed advance'; END IF;
 PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',order_id),gen_random_uuid());
 r:=public.icase_workflow(s,'checkout',checkout,gen_random_uuid());issued:=(r->>'receiptId')::uuid;
 IF (r->>'totalRub')::numeric IS DISTINCT FROM 2370::numeric OR (r->>'grossRub')::numeric IS DISTINCT FROM 2970::numeric
  OR NOT EXISTS(SELECT FROM "Advance" WHERE "orderId"=order_id AND "usedBy"=issued)
  OR (SELECT state FROM "CustomerOrder" WHERE id=order_id)<>'COMPLETED'
  OR (SELECT sum("amountRub") FROM "LedgerEntry" WHERE "walletId"=wallet) IS DISTINCT FROM 2970::numeric
  OR (SELECT sum(remaining) FROM "BatchStock" WHERE "variantId"=v)<>1
  THEN RAISE EXCEPTION 'Mixed receipt charged or posted the wrong total: %',r; END IF;
 IF public.icase_preorder_lifecycle(s,'advance',req,key_id)->>'receiptId' IS DISTINCT FROM advance_receipt::text THEN
  RAISE EXCEPTION 'Cannot replay saved advance after checkout'; END IF;

 serial_order:=(public.icase_preorder_create(s,pz||jsonb_build_object('variantId',serial_variant,'expectedPrice',1500),gen_random_uuid())->>'id')::uuid;
 IF (SELECT count(*) FROM "OrderLine" WHERE "orderId"=serial_order AND quantity=1)<>2
  THEN RAISE EXCEPTION 'Serial quantity not split into physical units'; END IF;
 SELECT jsonb_object_agg(x.id,x.code) INTO serials FROM (
  SELECT id,CASE WHEN row_number() OVER(ORDER BY id)=1 THEN 'PZ-A01' ELSE 'PZ-B02' END code FROM "OrderLine" WHERE "orderId"=serial_order
 )x;
 BEGIN
  PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',serial_order,'scans',
   (SELECT jsonb_object_agg(id,'PZ-A01') FROM "OrderLine" WHERE "orderId"=serial_order)),gen_random_uuid());
  RAISE EXCEPTION 'Duplicate serial accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF EXISTS(SELECT FROM "SerialReservation" WHERE "orderId"=serial_order) THEN RAISE EXCEPTION 'Failed reservation left stock held'; END IF;
 PERFORM public.icase_preorder_lifecycle(s,'advance',jsonb_build_object('id',serial_order,'payment',jsonb_build_object('method','CASH','walletId',wallet,'amount',3000)),gen_random_uuid());
 PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',serial_order,'scans',serials),gen_random_uuid());
 checkout:=jsonb_build_object('customerId',client,
  'lines',jsonb_build_array(jsonb_build_object('kind','PREORDER_COMPLETE','orderId',serial_order,'scans',serials)),'payments','[]'::jsonb);
 r:=public.icase_workflow(s,'checkout',checkout,gen_random_uuid());
 IF (r->>'totalRub')::numeric IS DISTINCT FROM 0::numeric OR (r->>'grossRub')::numeric IS DISTINCT FROM 3000::numeric
  OR (SELECT count(*) FROM "ProductSerialItem" WHERE "variantId"=serial_variant AND state='SOLD')<>2
  THEN RAISE EXCEPTION 'Zero-balance serial checkout failed: %',r; END IF;
END $$;
ROLLBACK;

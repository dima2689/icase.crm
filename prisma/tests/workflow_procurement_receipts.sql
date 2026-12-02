BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $case$
DECLARE point uuid; other uuid; actor uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); vendor uuid; product uuid; missing uuid; serial uuid;
 model uuid; draft uuid; full_draft uuid; request_key uuid; payload jsonb; result jsonb; current_order jsonb; receive_doc uuid;
 need numeric; stock_before integer;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Приёмка закупки',true) RETURNING id INTO point;
 INSERT INTO "Store"(name,"isTest") VALUES('Другая закупка',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(actor,'Товаровед'),(seller,'Продавец');
 INSERT INTO "StoreRole" VALUES(actor,point,'STOREKEEPER'),(actor,other,'STOREKEEPER'),(seller,point,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO "Supplier"(name) VALUES('Поставщик заказа') RETURNING id INTO vendor;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Кабели','BATCH_FIFO') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Кабель из заказа',200) RETURNING id INTO product;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Товар вне заказа',200) RETURNING id INTO missing;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Устройства','SERIALIZED') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Серийный товар',3000) RETURNING id INTO serial;
 INSERT INTO "PurchaseDraft"("storeId","supplierId","createdBy") VALUES(point,vendor,actor) RETURNING id INTO draft;
 INSERT INTO "PurchaseDraftLine" VALUES(draft,product,5,120);
 INSERT INTO "PurchaseTarget" VALUES(point,product,5);
 INSERT INTO "PurchaseDraft"("storeId","supplierId","createdBy") VALUES(point,vendor,actor) RETURNING id INTO full_draft;
 INSERT INTO "PurchaseDraftLine" VALUES(full_draft,serial,2,1200);

 payload:=jsonb_build_object('id',draft,'receipt',jsonb_build_object('invoice','Н-12','supplierId',gen_random_uuid(),'destination','SERVICE_PARTS',
  'lines',jsonb_build_array(jsonb_build_object('variantId',product,'qty',2,'unitAmount',125,'rate',1,'currency','RUB'))));
 BEGIN
  PERFORM public.icase_procurement_fulfil(point,'receive',payload,gen_random_uuid());
  RAISE EXCEPTION 'Unconfirmed draft accepted a delivery' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_procurement_fulfil(other,'place',jsonb_build_object('id',draft),gen_random_uuid());
  RAISE EXCEPTION 'Cross-point order modified';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 BEGIN
  PERFORM public.icase_procurement_fulfil(point,'place',jsonb_build_object('id',draft),gen_random_uuid());
  RAISE EXCEPTION 'Seller could change a purchase order';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 result:=public.icase_procurement_fulfil(point,'place',jsonb_build_object('id',draft,'reference','SUP-44'),gen_random_uuid());
 IF result->>'state' IS DISTINCT FROM 'ORDERED' THEN RAISE EXCEPTION 'Order not placed: %',result; END IF;

 request_key:=gen_random_uuid();
 result:=public.icase_procurement_fulfil(point,'receive',payload,request_key);
 IF result->>'state' IS DISTINCT FROM 'PARTIAL' OR result<>public.icase_procurement_fulfil(point,'receive',payload,request_key) THEN
   RAISE EXCEPTION 'Partial receipt or replay failed: %',result;
 END IF;
 receive_doc:=(result->>'documentId')::uuid;
 IF NOT EXISTS(SELECT FROM "StockDocument" WHERE id=receive_doc AND "supplierId"=vendor AND "toId"=wf_wh(point,'SHOWROOM') AND invoice='Н-12')
   THEN RAISE EXCEPTION 'Wrong receipt identity or supplier'; END IF;
 IF (SELECT count(*) FROM "PurchaseReceipt" WHERE "draftId"=draft)<>1 THEN RAISE EXCEPTION 'Duplicate receipt'; END IF;
 current_order:=public.icase_procurement(point,'purchaseDraft',jsonb_build_object('id',draft));
 IF current_order->>'reference' IS DISTINCT FROM 'SUP-44' OR (current_order->'lines'->0->>'received')::numeric IS DISTINCT FROM 2::numeric
  OR (current_order->'lines'->0->>'remaining')::numeric IS DISTINCT FROM 3::numeric OR current_order->'receipts'->0->>'id' IS DISTINCT FROM receive_doc::text
  THEN RAISE EXCEPTION 'Order details not reconciled: %',current_order; END IF;
 SELECT needed INTO need FROM wf_purchase_needs(point,'',ARRAY[product]);
 IF need IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'Incoming and on-hand counted incorrectly'; END IF;
 SELECT count(*) INTO stock_before FROM "StockDocument" WHERE "storeId"=point;
 BEGIN
  PERFORM public.icase_procurement_fulfil(point,'receive',jsonb_set(payload,'{receipt,lines,0,qty}','4'),gen_random_uuid());
  RAISE EXCEPTION 'Over-delivery accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_procurement_fulfil(point,'receive',jsonb_set(payload,'{receipt,lines,0,variantId}',to_jsonb(missing)),gen_random_uuid());
  RAISE EXCEPTION 'Unordered item accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF (SELECT count(*) FROM "StockDocument" WHERE "storeId"=point)<>stock_before
  OR EXISTS(SELECT FROM "BatchStock" WHERE "variantId"=missing)
  OR (SELECT sum(remaining) FROM "BatchStock" WHERE "variantId"=product)<>2 THEN RAISE EXCEPTION 'Invalid receipt touched inventory'; END IF;
 BEGIN
  PERFORM public.icase_procurement_fulfil(point,'close_short',jsonb_build_object('id',draft,'reason',' '),gen_random_uuid());
  RAISE EXCEPTION 'Missing reason accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_procurement_fulfil(point,'close_short',jsonb_build_object('id',draft,'reason','Поставщик не отгрузил остаток'),gen_random_uuid());
 SELECT needed INTO need FROM wf_purchase_needs(point,'',ARRAY[product]);
 IF need IS DISTINCT FROM 3::numeric THEN RAISE EXCEPTION 'Shortage did not re-enter demand'; END IF;
 BEGIN
  PERFORM public.icase_procurement_fulfil(point,'receive',payload,gen_random_uuid());
  RAISE EXCEPTION 'Closed order accepted another receipt' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF result<>public.icase_procurement_fulfil(point,'receive',payload,request_key) THEN RAISE EXCEPTION 'Historical replay failed after close'; END IF;

 PERFORM public.icase_procurement_fulfil(point,'place',jsonb_build_object('id',full_draft),gen_random_uuid());
 payload:=jsonb_build_object('id',full_draft,'receipt',jsonb_build_object('lines',
   jsonb_build_array(jsonb_build_object('variantId',serial,'qty',1,'unitAmount',1200,'rate',1,'currency','RUB','code','SERIAL-ORDER-1','condition','NEW'))));
 IF public.icase_procurement_fulfil(point,'receive',payload,gen_random_uuid())->>'state' IS DISTINCT FROM 'PARTIAL' THEN
  RAISE EXCEPTION 'First serial receipt did not leave order open'; END IF;
 payload:=jsonb_set(payload,'{receipt,lines,0,code}','"SERIAL-ORDER-2"');
 IF public.icase_procurement_fulfil(point,'receive',payload,gen_random_uuid())->>'state' IS DISTINCT FROM 'RECEIVED' THEN
  RAISE EXCEPTION 'Order not closed after full serial delivery'; END IF;
 IF (SELECT count(*) FROM "PurchaseReceipt" WHERE "draftId"=full_draft)<>2
 OR (SELECT count(*) FROM "ProductSerialItem" WHERE "variantId"=serial AND "supplierId"=vendor AND state='IN_STOCK_NEW')<>2 THEN
  RAISE EXCEPTION 'Serial items not received cleanly';
 END IF;
END
$case$;
ROLLBACK;

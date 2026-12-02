BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;

DO $$
DECLARE hall uuid; point uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid();
 model uuid; product uuid; second uuid; third uuid; vendor uuid; cheap uuid; request uuid; preorder uuid; selected uuid; receipt uuid;
 result jsonb; original jsonb; payload jsonb; last_valid date:=(now() AT TIME ZONE 'Europe/Moscow')::date+1;
BEGIN
 INSERT INTO "Store"(id,name,"isTest") VALUES(point,'Закупка · тест',true),(other,'Другая точка',false);
 hall:=wf_wh(point,'SHOWROOM');
 INSERT INTO "User"(id,name) VALUES(actor,'Товаровед'),(seller,'Продавец');
 INSERT INTO "StoreRole" VALUES(actor,point,'STOREKEEPER'),(actor,other,'STOREKEEPER'),(seller,point,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар','BATCH_FIFO') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,sku,barcode,"retailPrice") VALUES(model,'Кабель','Cable','00042',150) RETURNING id INTO product;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(model,'Блок','Brick',200) RETURNING id INTO second;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(model,'Третий','Third',200) RETURNING id INTO third;
 INSERT INTO "Supplier"(name) VALUES('Полный объём') RETURNING id INTO vendor;
 INSERT INTO "Supplier"(name) VALUES('Дешевле') RETURNING id INTO cheap;
 INSERT INTO "StockDocument"("storeId",number,kind,state,"toId","createdBy","postedAt")
  VALUES(point,'ПР-ТЕСТ-ЗАКУПКА','RECEIVE','POSTED',hall,actor,now()) RETURNING id INTO receipt;
 INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
  VALUES(product,hall,receipt,now(),2,2,30,'RUB',1,30,60);
 INSERT INTO "CustomerOrder"(number,"storeId",kind,state) VALUES('ПЗ-ТЕСТ-ЗАКУПКА',point,'PREORDER','WAITING') RETURNING id INTO preorder;
 INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub") VALUES(preorder,product,2,150);
 PERFORM public.icase_procurement_command(point,'minimum',jsonb_build_object('id',product,'minimum',5),gen_random_uuid());
 PERFORM public.icase_procurement_command(point,'minimum',jsonb_build_object('id',second,'minimum',2),gen_random_uuid());
 result:=public.icase_procurement(point,'purchaseNeeds',jsonb_build_object('q','00042'))->0;
 IF (result->>'needed')::numeric IS DISTINCT FROM 5::numeric OR (result->>'preorders')::numeric IS DISTINCT FROM 2::numeric THEN
  RAISE EXCEPTION 'Wrong purchase need: %',result;
 END IF;
 payload:=jsonb_build_object('supplierId',vendor,'validThrough',last_valid,'rows',
  '[{"code":"00042","price":"41.50","quantity":"10"},{"code":"Brick","price":"26","quantity":"4"}]'::jsonb);
 request:=gen_random_uuid();
 original:=public.icase_procurement_command(point,'import',payload,request);
 IF original<>public.icase_procurement_command(point,'import',payload,request) THEN RAISE EXCEPTION 'Import retry changed result'; END IF;
 BEGIN
  PERFORM public.icase_procurement_command(point,'import',payload||'{"rows":[{"code":"Third","price":"100","quantity":"5"},{"code":"bad","price":"50","quantity":"1"}]}'::jsonb,gen_random_uuid());
  RAISE EXCEPTION 'Nonmatching code accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF EXISTS(SELECT FROM "SupplierPrice" WHERE "variantId"=third) THEN RAISE EXCEPTION 'Partial import'; END IF;
 BEGIN
  PERFORM public.icase_procurement_command(point,'import',payload||'{"rows":[{"code":"Cable","price":"100","quantity":"5"},{"code":"00042","price":"50","quantity":"1"}]}'::jsonb,gen_random_uuid());
  RAISE EXCEPTION 'Duplicate product accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_procurement_command(point,'import',jsonb_build_object('supplierId',cheap,'validThrough',last_valid,'rows',
  '[{"code":"Cable","price":"35","quantity":"4"},{"code":"Brick","price":"20","quantity":"3"}]'::jsonb),gen_random_uuid());
 result:=public.icase_procurement(point,'purchaseNeeds',jsonb_build_object('q','00042'))->0;
 IF result->'best'->>'supplierId' IS DISTINCT FROM vendor::text THEN RAISE EXCEPTION 'Insufficient offer chosen: %',result; END IF;
 UPDATE "SupplierPrice" SET "validThrough"=last_valid-2 WHERE "supplierId"=cheap AND "variantId"=second;
 result:=public.icase_procurement(point,'purchaseNeeds',jsonb_build_object('q','Brick'))->0;
 IF result->'best'->>'supplierId' IS DISTINCT FROM vendor::text THEN RAISE EXCEPTION 'Expired offer chosen'; END IF;
 UPDATE "SupplierPrice" SET "validThrough"=last_valid WHERE "supplierId"=cheap AND "variantId"=second;
 request:=gen_random_uuid();payload:=jsonb_build_object('ids',jsonb_build_array(product,second),'expected',jsonb_build_object(
  product::text,jsonb_build_object('supplier',vendor,'price',41.50,'quantity',5),
  second::text,jsonb_build_object('supplier',cheap,'price',20,'quantity',2)));
 BEGIN
  PERFORM public.icase_procurement_command(point,'draft',payload-'expected',gen_random_uuid());
  RAISE EXCEPTION 'Stale quotes accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 original:=public.icase_procurement_command(point,'draft',payload,request);
 IF original->>'count' IS DISTINCT FROM '2' OR original<>public.icase_procurement_command(point,'draft',payload,request) THEN
  RAISE EXCEPTION 'Draft grouping or replay failed: %',original;
 END IF;
 BEGIN
  PERFORM public.icase_procurement_command(point,'draft',payload,gen_random_uuid());
  RAISE EXCEPTION 'Duplicate draft accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF (SELECT remaining FROM "BatchStock" WHERE "warehouseId"=hall AND "variantId"=product)<>2 THEN RAISE EXCEPTION 'Draft mutated stock'; END IF;
 IF public.icase_procurement(other,'purchaseDrafts','{}')<>'[]' OR public.icase_procurement(other,'purchaseOffers',jsonb_build_object('id',product))<>'[]' THEN
  RAISE EXCEPTION 'Cross-store data leak';
 END IF;
 SELECT id INTO selected FROM "PurchaseDraft" WHERE "storeId"=point AND "supplierId"=vendor;
 IF public.icase_procurement(point,'purchaseDraft',jsonb_build_object('id',selected))->'lines'->0->>'name' IS DISTINCT FROM 'Кабель'
 THEN RAISE EXCEPTION 'Draft detail missing'; END IF;
 BEGIN
  PERFORM public.icase_procurement(other,'purchaseDraft',jsonb_build_object('id',selected));
  RAISE EXCEPTION 'Cross-store draft detail leaked';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.icase_procurement_command(other,'minimum',jsonb_build_object('id',product,'minimum',10),gen_random_uuid());
  RAISE EXCEPTION 'Disabled store accepted writes' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_procurement_command(point,'cancel',jsonb_build_object('id',selected),gen_random_uuid());
 result:=public.icase_procurement(point,'purchaseNeeds',jsonb_build_object('q','Cable'))->0;
 IF (result->>'needed')::numeric IS DISTINCT FROM 5::numeric THEN RAISE EXCEPTION 'Cancellation did not restore need: %',result; END IF;
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 BEGIN
  PERFORM public.icase_procurement(point,'purchaseDrafts','{}');
  RAISE EXCEPTION 'Seller should not see procurement';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.icase_procurement_command(point,'cancel',jsonb_build_object('id',selected),gen_random_uuid());
  RAISE EXCEPTION 'Seller should not change procurement';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;

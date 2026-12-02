BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; other uuid; skip uuid; u uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 model uuid; sm uuid; realmodel uuid; srv uuid; a uuid; b uuid; c uuid; d uuid; serial uuid; payload jsonb; result jsonb;
 before_moves bigint; before_ledger bigint;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Переоценка: QA',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Переоценка: другая точка',true) RETURNING id INTO other;
 INSERT INTO "Store"(name) VALUES('Переоценка: ещё не включена') RETURNING id INTO skip;
 INSERT INTO "User"(id,name) VALUES(u,'Управляющий'),(seller,'Кассир');
 INSERT INTO "StoreRole" VALUES (u,s,'MANAGER'),(u,other,'MANAGER'),(u,skip,'OWNER'),(seller,s,'SELLER');
 INSERT INTO "ProductModel"(name,tracking,"isTest") VALUES('Образец','BATCH_FIFO',true) RETURNING id INTO model;
 INSERT INTO "ProductModel"(name,tracking,"isTest") VALUES('Серийный образец','SERIALIZED',true) RETURNING id INTO sm;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Рабочий образец','BATCH_FIFO') RETURNING id INTO realmodel;
 INSERT INTO "ProductModel"(name,tracking,"isTest") VALUES('Услуга','SERVICE',true) RETURNING id INTO srv;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice",sku) VALUES(model,'Бампер',100,'REPRICE-A') RETURNING id INTO a;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice",sku) VALUES(sm,'Телефон',200,'REPRICE-B') RETURNING id INTO b;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice",sku) VALUES(realmodel,'Фонарь',300,'REPRICE-C') RETURNING id INTO c;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice",sku) VALUES(srv,'Сервис',500,'REPRICE-D') RETURNING id INTO d;
 INSERT INTO "ProductSerialItem"("variantId","warehouseId",state,condition,"purchasePriceRub","sourceAmount","exchangeRate","retailPriceRub")
  VALUES(b,wf_wh(s,'SHOWROOM'),'IN_STOCK_NEW','NEW',80,80,1,199) RETURNING id INTO serial;
 SELECT count(*) INTO before_moves FROM "StockMovement";
 SELECT count(*) INTO before_ledger FROM "LedgerEntry";
 payload:=jsonb_build_object('reason','Новая розница','confirmed',true,'lines',jsonb_build_array(
   jsonb_build_object('id',a,'old',100,'price','112.50'),jsonb_build_object('id',b,'old',200,'price','230')));
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 BEGIN
  PERFORM public.icase_batch_reprice(s,payload,req);
  RAISE EXCEPTION 'Unauthorized change';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.icase_repricing(s,'pricingHistory');
  RAISE EXCEPTION 'Unauthorized read';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 IF jsonb_array_length(public.icase_repricing(s,'pricingSearch','{"q":"REPRICE-A"}'))<>1
  OR public.icase_repricing(s,'pricingSearch','{"q":"REPRICE-C"}')<>'[]'
  OR public.icase_repricing(s,'pricingSearch','{"q":"REPRICE-D"}')<>'[]' THEN
  RAISE EXCEPTION 'Wrong scope or rows from search'; END IF;
 BEGIN
  PERFORM public.icase_batch_reprice(skip,payload,req);
  RAISE EXCEPTION 'Paused store accepted write' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_batch_reprice(s,jsonb_set(payload,'{lines,1,old}','201'),req);
  RAISE EXCEPTION 'Stale expected price accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF (SELECT "retailPrice" FROM "ModelVariant" WHERE id=a)<>100
  OR EXISTS(SELECT FROM "AuditLog" WHERE "requestId"=req) THEN RAISE EXCEPTION 'Partial repricing took place'; END IF;
 BEGIN
  PERFORM public.icase_batch_reprice(s,jsonb_set(payload,'{lines}',(payload->'lines')||(payload->'lines'->0)),req);
  RAISE EXCEPTION 'Duplicated product accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_batch_reprice(s,jsonb_set(payload,'{lines,0,price}','"1.234"'),req);
  RAISE EXCEPTION 'Fractional kopecks accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_batch_reprice(s,jsonb_set(payload,'{lines}',jsonb_build_array(jsonb_build_object('id',c,'old',300,'price',301))),req);
  RAISE EXCEPTION 'Real product changed at a test point' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 result:=public.icase_batch_reprice(s,payload,req);
 IF result->>'updated'<>'2' OR result IS DISTINCT FROM public.icase_batch_reprice(s,payload,req)
  OR (SELECT count(*) FROM "AuditLog" WHERE "requestId"=req)<>3
  OR (SELECT "retailPrice" FROM "ModelVariant" WHERE id=a)<>112.50
  OR (SELECT "retailPrice" FROM "ModelVariant" WHERE id=b)<>230 THEN RAISE EXCEPTION 'Missing or duplicate changes or audit'; END IF;
 IF (SELECT "retailPriceRub" FROM "ProductSerialItem" WHERE id=serial)<>199 OR (SELECT count(*) FROM "StockMovement")<>before_moves
  OR (SELECT count(*) FROM "LedgerEntry")<>before_ledger THEN RAISE EXCEPTION 'Repricing changed serial, stock or money'; END IF;
 IF jsonb_array_length(public.icase_repricing(s,'pricingHistory'))<>1 OR public.icase_repricing(other,'pricingHistory')<>'[]'
  OR public.icase_repricing(other,'pricingLabels',jsonb_build_object('id',req))<>'[]' THEN RAISE EXCEPTION 'Journal crossed points'; END IF;
 UPDATE "ModelVariant" SET "retailPrice"=119 WHERE id=a;
 UPDATE "ModelVariant" SET active=false WHERE id=b;
 IF (public.icase_repricing(s,'pricingLabels',jsonb_build_object('id',req))->0->>'retailPrice')::numeric IS DISTINCT FROM 119::numeric
  OR jsonb_array_length(public.icase_repricing(s,'pricingLabels',jsonb_build_object('id',req)))<>1
  THEN RAISE EXCEPTION 'Labels showed stale prices or an archived item'; END IF;
 IF (public.icase_repricing(s,'pricingDetail',jsonb_build_object('id',req))->'lines'->0->>'price')::numeric NOT IN (112.50,230)
  THEN RAISE EXCEPTION 'History lost original prices'; END IF;
END $$;
ROLLBACK;

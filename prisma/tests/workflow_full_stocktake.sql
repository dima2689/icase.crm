BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; other uuid; hall uuid; actor uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); v uuid; surplus uuid; model uuid; device uuid;
 count_id uuid; line uuid; exposed uuid; doc uuid; r jsonb; draft jsonb; req uuid; cmd jsonb; place_unit jsonb; place_good jsonb; rev int;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Торговый зал для пересчёта',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Другой склад для пересчёта',true) RETURNING id INTO other;
 hall:=wf_wh(s,'SHOWROOM');
 INSERT INTO "User"(id,name) VALUES(actor,'Товаровед'),(seller,'Продавец');
 INSERT INTO "StoreRole" VALUES(actor,s,'STOREKEEPER'),(actor,other,'STOREKEEPER'),(seller,s,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO "ProductModel"(name,tracking) VALUES('Количество','BATCH_FIFO') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Кабель',100) RETURNING id INTO v;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Излишек',100) RETURNING id INTO surplus;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Серия','SERIALIZED') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Телефон',300) RETURNING id INTO device;
 place_good:=jsonb_build_object('variantId',v,'qty',4,'unitAmount',40,'rate',1,'currency','RUB');
 place_unit:=jsonb_build_object('variantId',device,'qty',1,'unitAmount',130,'rate',1,'currency','RUB','condition','NEW','code','COUNT-1');
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(place_good,place_unit,place_unit||'{"code":"COUNT-2"}')),gen_random_uuid());
 PERFORM public.icase_workspace_command(other,'receive',jsonb_build_object('lines',jsonb_build_array(place_unit||'{"code":"COUNT-OUT"}')),gen_random_uuid());
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('destination','SERVICE_PARTS','lines',jsonb_build_array(place_good)),gen_random_uuid());

 req:=gen_random_uuid();
 r:=public.icase_stocktake_command(s,'start','{}',req); count_id:=(r->>'id')::uuid;
 IF count_id IS NULL OR r<>public.icase_stocktake_command(s,'start','{}',req) THEN RAISE EXCEPTION 'Draft creation or replay failed'; END IF;
 draft:=public.icase_stocktake(s,'fullcountDraft');
 IF draft->>'total' IS DISTINCT FROM '3' OR draft->>'pending' IS DISTINCT FROM '3' OR draft->>'stale' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Unexpected draft snapshot: %',draft; END IF;
 IF public.icase_stocktake(other,'fullcountLines',jsonb_build_object('id',count_id))<>'[]' THEN RAISE EXCEPTION 'Cross-store draft leaked'; END IF;
 BEGIN
  PERFORM public.icase_stocktake_command(s,'start','{}',gen_random_uuid());
  RAISE EXCEPTION 'Second draft accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_stocktake_command(s,'post',jsonb_build_object('id',count_id,'revision',0,'reason','Сверка'),gen_random_uuid());
  RAISE EXCEPTION 'Incomplete count posted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_stocktake_command(s,'scan',jsonb_build_object('id',count_id,'revision',0,'code','COUNT-OUT'),gen_random_uuid());
  RAISE EXCEPTION 'Wrong-point serial accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;

 SELECT id INTO exposed FROM "StocktakeLine" WHERE "stocktakeId"=count_id AND "serialId"=(SELECT "serialId" FROM "SerialIdentifier" WHERE value='COUNT-2');
 SELECT id INTO line FROM "StocktakeLine" WHERE "stocktakeId"=count_id AND "variantId"=v;
 IF exposed IS NULL OR line IS NULL THEN RAISE EXCEPTION 'Missing initial lines'; END IF;
 PERFORM public.icase_stocktake_command(s,'scan',jsonb_build_object('id',count_id,'revision',0,'code','count-1'),gen_random_uuid());
 BEGIN
  PERFORM public.icase_stocktake_command(s,'missing',jsonb_build_object('id',count_id,'revision',0,'lineId',exposed),gen_random_uuid());
  RAISE EXCEPTION 'Stale form overwrote newer count' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_stocktake_command(s,'missing',jsonb_build_object('id',count_id,'revision',1,'lineId',exposed),gen_random_uuid());
 PERFORM public.icase_stocktake_command(s,'quantity',jsonb_build_object('id',count_id,'revision',2,'lineId',line,'quantity',2),gen_random_uuid());
 BEGIN
  PERFORM public.icase_stocktake_command(s,'quantity',jsonb_build_object('id',count_id,'revision',3,'variantId',surplus,'quantity',1),gen_random_uuid());
  RAISE EXCEPTION 'Surplus accepted without cost' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_stocktake_command(s,'quantity',jsonb_build_object('id',count_id,'revision',3,'variantId',surplus,'quantity',1,'unitCost',49.50),gen_random_uuid());
 draft:=public.icase_stocktake(s,'fullcountDraft');
 IF draft->>'pending' IS DISTINCT FROM '0' OR draft->>'serialMissing' IS DISTINCT FROM '1' OR draft->>'diff' IS DISTINCT FROM '3'
  THEN RAISE EXCEPTION 'Count progress out of sync: %',draft; END IF;
 cmd:=jsonb_build_object('id',count_id,'revision',4,'reason','Фактический пересчёт зала');
 BEGIN
  PERFORM public.icase_stocktake_command(s,'post',cmd,gen_random_uuid());
  RAISE EXCEPTION 'Serial discrepancy not acknowledged' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 req:=gen_random_uuid();cmd:=cmd||'{"confirmSerialReview":true}';
 r:=public.icase_stocktake_command(s,'post',cmd,req);doc:=(r->>'documentId')::uuid;
 IF doc IS NULL OR r<>public.icase_stocktake_command(s,'post',cmd,req) OR public.icase_stocktake(s,'fullcountDraft') IS NOT NULL THEN
  RAISE EXCEPTION 'Posting or replay failed'; END IF;
 IF (SELECT count(*) FROM "StockDocument" WHERE "storeId"=s AND kind='STOCKTAKE')<>1
  OR (SELECT sum(remaining) FROM "BatchStock" WHERE "warehouseId"=hall AND "variantId"=v)<>2
  OR (SELECT sum(remaining) FROM "BatchStock" WHERE "warehouseId"=hall AND "variantId"=surplus)<>1
  OR (SELECT "amountRub" FROM "FinancialTransaction" WHERE "documentId"=doc) IS DISTINCT FROM -80::numeric
  OR NOT EXISTS(SELECT FROM "Stocktake" WHERE id=count_id AND "documentId"=doc)
  THEN RAISE EXCEPTION 'One-document adjustment failed'; END IF;
 IF (SELECT count(*) FROM "ProductSerialItem" WHERE "warehouseId"=hall AND state='IN_STOCK_NEW')<>2
  OR NOT EXISTS(SELECT FROM "WorkflowTask" WHERE "storeId"=s AND key='stocktake-serial-'||doc)
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.icase_inventory_ops(s,'inventoryCount',jsonb_build_object('id',doc))->'lines') x
      WHERE x->>'code'='COUNT-2' AND (x->>'difference')::numeric=-1)
  THEN RAISE EXCEPTION 'Missing serials not reported without changing their state'; END IF;

 r:=public.icase_stocktake_command(s,'start','{}',gen_random_uuid());count_id:=(r->>'id')::uuid;
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(place_good)),gen_random_uuid());
 IF public.icase_stocktake(s,'fullcountDraft')->>'stale' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Parallel receipt not detected'; END IF;
 UPDATE "StocktakeLine" SET counted=expected WHERE "stocktakeId"=count_id;
 BEGIN
  PERFORM public.icase_stocktake_command(s,'post',jsonb_build_object('id',count_id,'revision',0,'reason','Устаревший'),gen_random_uuid());
  RAISE EXCEPTION 'Stale draft posted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_stocktake_command(s,'cancel',jsonb_build_object('id',count_id,'revision',0),gen_random_uuid());
 IF public.icase_stocktake(s,'fullcountDraft') IS NOT NULL OR NOT EXISTS(SELECT FROM "Stocktake" WHERE id=count_id AND "cancelledAt" IS NOT NULL)
 THEN RAISE EXCEPTION 'Cancel did not preserve/history or close draft'; END IF;
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 BEGIN
  PERFORM public.icase_stocktake(s,'fullcountDraft');RAISE EXCEPTION 'Seller accessed count';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;

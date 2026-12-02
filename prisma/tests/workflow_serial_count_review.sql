BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; target uuid; manager uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid(); model uuid; v uuid; original uuid; hold_order uuid;
 c uuid; l_found uuid; l_lost uuid; l_moved uuid; l_hold uuid; u_lost uuid; u_hold uuid; transfer uuid; doc uuid; task uuid;
 r jsonb; p jsonb; base jsonb; key_id uuid; rev int:=0; l record;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Разбор недостачи',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Склад назначения',true) RETURNING id INTO target;
 INSERT INTO "User"(id,name) VALUES(manager,'Управляющий'),(worker,'Товаровед');
 INSERT INTO "StoreRole" VALUES(manager,s,'MANAGER'),(manager,target,'MANAGER'),(worker,s,'STOREKEEPER');
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 INSERT INTO "ProductModel"(name,tracking) VALUES('Серийная модель','SERIALIZED') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Телефон',900) RETURNING id INTO v;
 base:=jsonb_build_object('variantId',v,'qty',1,'unitAmount',384.50,'rate',1,'currency','RUB','condition','NEW');
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(
  base||'{"code":"REVIEW-FOUND"}',base||'{"code":"REVIEW-LOST"}',base||'{"code":"REVIEW-MOVED"}',base||'{"code":"REVIEW-HOLD"}')),gen_random_uuid());
 c:=(public.icase_stocktake_command(s,'start','{}',gen_random_uuid())->>'id')::uuid;
 FOR l IN SELECT x.id FROM "StocktakeLine" x WHERE x."stocktakeId"=c ORDER BY x.id LOOP
  PERFORM public.icase_stocktake_command(s,'missing',jsonb_build_object('id',c,'revision',rev,'lineId',l.id),gen_random_uuid());rev:=rev+1;
 END LOOP;
 original:=(public.icase_stocktake_command(s,'post',jsonb_build_object('id',c,'revision',rev,'reason','Тест недостачи','confirmSerialReview',true),gen_random_uuid())->>'documentId')::uuid;
 SELECT id INTO task FROM "WorkflowTask" WHERE key='stocktake-serial-'||original AND "storeId"=s;
 IF task IS NULL THEN RAISE EXCEPTION 'Review task not created'; END IF;
 SELECT id INTO l_found FROM "StocktakeLine" WHERE "stocktakeId"=c AND "serialId"=(SELECT "serialId" FROM "SerialIdentifier" WHERE value='REVIEW-FOUND');
 SELECT "serialId" INTO u_lost FROM "SerialIdentifier" WHERE value='REVIEW-LOST';
 SELECT id INTO l_lost FROM "StocktakeLine" WHERE "stocktakeId"=c AND "serialId"=u_lost;
 SELECT id INTO l_moved FROM "StocktakeLine" WHERE "stocktakeId"=c AND "serialId"=(SELECT "serialId" FROM "SerialIdentifier" WHERE value='REVIEW-MOVED');
 SELECT "serialId" INTO u_hold FROM "SerialIdentifier" WHERE value='REVIEW-HOLD';
 SELECT id INTO l_hold FROM "StocktakeLine" WHERE "stocktakeId"=c AND "serialId"=u_hold;

 BEGIN
  PERFORM public.icase_workspace_command(s,'task_close',jsonb_build_object('id',task),gen_random_uuid());
  RAISE EXCEPTION 'Task closed before individual reviews' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 p:=jsonb_build_object('id',original,'lineId',l_found,'decision','FOUND','reason','Найден на витрине','code','REVIEW-FOUND');
 PERFORM set_config('request.jwt.claim.sub',worker::text,true);
 IF public.icase_stocktake_review(s,jsonb_build_object('id',original))->>'editable' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'Worker received editing rights'; END IF;
 BEGIN
  PERFORM public.icase_stocktake_resolve_serial(s,p,gen_random_uuid());RAISE EXCEPTION 'Worker wrote resolution';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 BEGIN
  PERFORM public.icase_stocktake_review(target,jsonb_build_object('id',original));RAISE EXCEPTION 'Review leaked across points';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.icase_stocktake_resolve_serial(s,p||'{"code":"REVIEW-LOST"}',gen_random_uuid());RAISE EXCEPTION 'Wrong code accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 key_id:=gen_random_uuid();
 r:=public.icase_stocktake_resolve_serial(s,p,key_id);
 IF r->>'decision' IS DISTINCT FROM 'FOUND' OR r->>'open' IS DISTINCT FROM '3'
  OR r<>public.icase_stocktake_resolve_serial(s,p,key_id) OR r->>'documentId' IS NOT NULL THEN RAISE EXCEPTION 'Found flow changed stock or replay'; END IF;

 transfer:=(public.icase_inventory_move(s,'dispatch',jsonb_build_object('targetStoreId',target,'tracking','SERIALIZED','code','REVIEW-MOVED'),gen_random_uuid())->>'id')::uuid;
 -- Fixture represents two separate physical operations with distinct posted times.
 UPDATE "StockDocument" SET "postedAt"=(SELECT "postedAt"+interval '1 second' FROM "StockDocument" WHERE id=original) WHERE id=transfer;
 p:=jsonb_build_object('id',original,'lineId',l_moved,'decision','WRITTEN_OFF','reason','Проверка переноса','code','REVIEW-MOVED','confirm',true);
 BEGIN
  PERFORM public.icase_stocktake_resolve_serial(s,p,gen_random_uuid());RAISE EXCEPTION 'Transferred unit written off' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 p:=p||jsonb_build_object('decision','ACCOUNTED','movementId',transfer);
 r:=public.icase_stocktake_resolve_serial(s,p,gen_random_uuid());
 IF r->>'documentId' IS DISTINCT FROM transfer::text OR r->>'open' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'Later movement not linked'; END IF;

 INSERT INTO "CustomerOrder"(number,"storeId",kind,state) VALUES('ПЗ-РАЗБОР',s,'PREORDER','WAITING') RETURNING id INTO hold_order;
 INSERT INTO "OrderLine"("orderId","variantId","serialId",quantity,"priceRub") VALUES(hold_order,v,u_hold,1,900);
 p:=jsonb_build_object('id',original,'lineId',l_hold,'decision','WRITTEN_OFF','reason','Утверждённая потеря','code','REVIEW-HOLD','confirm',true);
 BEGIN
  PERFORM public.icase_stocktake_resolve_serial(s,p,gen_random_uuid());RAISE EXCEPTION 'Unit in active order was written off' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 p:=p||'{"decision":"FOUND","reason":"Обнаружен при сверке заказа"}';
 PERFORM public.icase_stocktake_resolve_serial(s,p,gen_random_uuid());

 p:=jsonb_build_object('id',original,'lineId',l_lost,'decision','WRITTEN_OFF','reason','Подтверждённая потеря','code','REVIEW-LOST');
 BEGIN
  PERFORM public.icase_stocktake_resolve_serial(s,p,gen_random_uuid());RAISE EXCEPTION 'Unconfirmed writeoff was posted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 p:=p||'{"confirm":true}';key_id:=gen_random_uuid();
 r:=public.icase_stocktake_resolve_serial(s,p,key_id);doc:=(r->>'documentId')::uuid;
 IF doc IS NULL OR r->>'open' IS DISTINCT FROM '0' OR r<>public.icase_stocktake_resolve_serial(s,p,key_id)
  OR (SELECT count(*) FROM "StockDocument" WHERE "storeId"=s AND kind='WRITE_OFF')<>1 THEN RAISE EXCEPTION 'Missing or duplicated writeoff'; END IF;
 IF NOT EXISTS(SELECT FROM "ProductSerialItem" WHERE id=u_lost AND state='WRITTEN_OFF' AND "warehouseId" IS NULL)
  OR NOT EXISTS(SELECT FROM "StockMovement" WHERE "documentId"=doc AND quantity=-1 AND "costRub"=-384.50 AND "serialId"=u_lost)
  OR NOT EXISTS(SELECT FROM "FinancialTransaction" WHERE "documentId"=doc AND kind='EXPENSE' AND "amountRub"=-384.50)
  OR NOT EXISTS(SELECT FROM "WorkflowTask" WHERE id=task AND "closedAt" IS NOT NULL)
  OR EXISTS(SELECT FROM "StocktakeLine" WHERE "stocktakeId"=c AND counted<>0)
  THEN RAISE EXCEPTION 'Writeoff accounting, task, or snapshot changed unexpectedly'; END IF;
 IF public.icase_stocktake_review(s,jsonb_build_object('id',original))->>'open' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Review left open'; END IF;
END $$;
ROLLBACK;

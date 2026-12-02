BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE s uuid; other uuid; a uuid:=gen_random_uuid(); m1 uuid; m2 uuid; b uuid; v uuid; result jsonb;
 requested jsonb:='["WEB-GLASS","WEB-PHONE","HIDDEN","BAD","WEB-GLASS"]';
 published jsonb:='["WEB-PHONE","WEB-GLASS","BAD"]';
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Витрина теста доступности',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Другая точка теста доступности',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(a,'Тест выгрузки остатков');
 INSERT INTO "StoreRole" VALUES(a,s,'MANAGER');
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуары теста','BATCH_FIFO') RETURNING id INTO m1;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Устройство теста','SERIALIZED') RETURNING id INTO m2;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m1,'Стекло','WEB-GLASS',100) RETURNING id INTO b;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m2,'Телефон','WEB-PHONE',200) RETURNING id INTO v;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m1,'Скрыт','HIDDEN',100),(m1,'Дубль 1','BAD',100),(m1,'Дубль 2','BAD',100);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
 PERFORM wf_receive(s,jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',b,'qty',5,'unitAmount',30,'currency','RUB','rate',1),
   jsonb_build_object('variantId',v,'qty',1,'unitAmount',90,'currency','RUB','rate',1,'code','WEB-STOCK-ONE','condition','NEW'),
   jsonb_build_object('variantId',v,'qty',1,'unitAmount',90,'currency','RUB','rate',1,'code','WEB-STOCK-TWO','condition','NEW'))));
 PERFORM wf_receive(s,jsonb_build_object('destination','SERVICE_PARTS','lines',jsonb_build_array(
   jsonb_build_object('variantId',b,'qty',20,'unitAmount',30,'currency','RUB','rate',1))));
 UPDATE "ProductSerialItem" SET "retailPriceRub"=250 WHERE id=(SELECT "serialId" FROM "SerialIdentifier" WHERE value='WEB-STOCK-TWO');
 result:=wf_web_stock(s,requested,published);
 ASSERT result ? 'asOf';
 ASSERT result->'items' IS NOT DISTINCT FROM '[{"sku":"WEB-GLASS","available":5},{"sku":"WEB-PHONE","available":1}]'::jsonb;
 ASSERT wf_web_stock(other,requested,published)->'items' IS NOT DISTINCT FROM '[{"sku":"WEB-GLASS","available":0},{"sku":"WEB-PHONE","available":0}]'::jsonb;
 PERFORM wf_woo_intake(s,a,'{"externalId":"989690","operation":"reserve","phone":"+79000001405","name":"Тест","items":[
  {"sku":"WEB-GLASS","quantity":2,"unitPriceRub":"100.00"},{"sku":"WEB-PHONE","quantity":1,"unitPriceRub":"200.00"}]}');
 ASSERT wf_web_stock(s,requested,published)->'items' IS NOT DISTINCT FROM '[{"sku":"WEB-GLASS","available":3},{"sku":"WEB-PHONE","available":0}]'::jsonb;
 UPDATE "OrderBatchHold" SET "expiresAt"=statement_timestamp()-interval '1 minute' WHERE "variantId"=b;
 ASSERT wf_web_stock(s,requested,published)#>>'{items,0,available}'='5';
 PERFORM wf_woo_intake(s,a,'{"externalId":"989690","operation":"cancel"}');
 ASSERT wf_web_stock(s,requested,published)#>>'{items,1,available}'='1';
 UPDATE "ModelVariant" SET "awaitingApproval"=true WHERE id=v;
 ASSERT jsonb_array_length(wf_web_stock(s,requested,published)->'items')=1;
 UPDATE "Store" SET "workflowUiEnabled"=false WHERE id=s;
 ASSERT wf_web_stock(s,requested,published) IS NULL;
 ASSERT NOT has_function_privilege('authenticated','public.workflow_web_stock_config()','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.workflow_web_stock(jsonb)','EXECUTE');
END $test$;
ROLLBACK;

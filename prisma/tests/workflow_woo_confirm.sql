BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE s uuid; actor uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); request uuid:=gen_random_uuid();
 m uuid; v uuid; o uuid; o2 uuid; cid uuid; wallet uuid; cash uuid; t uuid; t2 uuid;
 result jsonb; saved jsonb; advance_receipt uuid; pickup uuid; line_id uuid;
 reserve_body jsonb:='{"externalId":"948201","operation":"reserve","name":"Тестовый покупатель","phone":"+79000001712",
 "items":[{"sku":"WEB-CONFIRM-TEST","quantity":1,"unitPriceRub":"100.00"}]}';
 report jsonb:='{"externalId":"948201","operation":"observe_payment","kind":"payment_reported","currency":"RUB",
 "total":"100.00","paidAtUtc":"2026-12-02T08:11:00Z","refundCount":0}';
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Витрина теста подтверждения онлайн-оплаты',true) RETURNING id INTO s;
 INSERT INTO "User"(id,name) VALUES(actor,'Управляющий'),(seller,'Кассир');
 INSERT INTO "StoreRole" VALUES(actor,s,'MANAGER'),(seller,s,'SELLER');
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,seller);
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Онлайн-клиринг тест','ACQUIRING') RETURNING id INTO wallet;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Наличные тест','KKT_CASH') RETURNING id INTO cash;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Тест подтверждения','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m,'Тест подтверждения','WEB-CONFIRM-TEST',100) RETURNING id INTO v;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'aal','aal1')::text,true);
 PERFORM wf_receive(s,jsonb_build_object('lines',jsonb_build_array(jsonb_build_object(
   'variantId',v,'qty',5,'unitAmount',30,'currency','RUB','rate',1))));
 o:=(wf_woo_receive(s,actor,reserve_body)->>'orderId')::uuid;
 SELECT "customerId" INTO STRICT cid FROM "CustomerOrder" WHERE id=o;
 PERFORM wf_woo_receive(s,actor,report);
 SELECT id INTO STRICT t FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-948201';
 BEGIN
  PERFORM wf_woo_confirm(s,t,request,'TEST-PROVIDER-948201',wallet);
  RAISE EXCEPTION 'Accepted without second factor';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal2')::text,true);
 BEGIN
  PERFORM wf_woo_confirm(s,t,request,'TEST-PROVIDER-948201',wallet);
  RAISE EXCEPTION 'Accepted unauthorized actor';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'aal','aal2')::text,true);
 BEGIN
  PERFORM wf_woo_confirm(s,t,request,'TEST-PROVIDER-948201',cash);
  RAISE EXCEPTION 'Accepted cash wallet';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 saved:=wf_woo_confirm(s,t,request,'TEST-PROVIDER-948201',wallet);
 advance_receipt:=(saved->>'receiptId')::uuid;
 ASSERT advance_receipt IS NOT NULL AND (saved->>'advanceRub')::numeric=100;
 ASSERT wf_woo_confirm(s,t,request,'TEST-PROVIDER-948201',wallet)=saved;
 ASSERT (SELECT count(*)=1 FROM "Advance" WHERE "orderId"=o);
 ASSERT (SELECT sum("amountRub")=100 FROM "LedgerEntry" WHERE "walletId"=wallet);
 ASSERT (SELECT "closedAt" IS NOT NULL FROM "WorkflowTask" WHERE id=t);

 o2:=(wf_woo_receive(s,actor,reserve_body||'{"externalId":"948202"}'::jsonb)->>'orderId')::uuid;
 PERFORM wf_woo_receive(s,actor,report||'{"externalId":"948202"}'::jsonb);
 SELECT id INTO STRICT t2 FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-948202';
 BEGIN
  PERFORM wf_woo_confirm(s,t2,gen_random_uuid(),'TEST-PROVIDER-948201',wallet);
  RAISE EXCEPTION 'Accepted reused provider reference';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 UPDATE "OrderBatchHold" SET "expiresAt"=clock_timestamp()-interval '1 second' WHERE "orderLineId" IN (SELECT id FROM "OrderLine" WHERE "orderId"=o2);
 BEGIN
  PERFORM wf_woo_confirm(s,t2,gen_random_uuid(),'TEST-PROVIDER-948202',wallet);
  RAISE EXCEPTION 'Accepted expired reserve';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE 'Проверьте действующие резервы%' THEN RAISE; END IF;
 END;

 UPDATE "OrderBatchHold" SET "expiresAt"=clock_timestamp()+interval '2 minutes' WHERE "orderLineId" IN (SELECT id FROM "OrderLine" WHERE "orderId"=o2);
 PERFORM wf_woo_receive(s,actor,'{"externalId":"948202","operation":"cancel"}');
 ASSERT EXISTS(SELECT FROM "WooPaymentObservation" e WHERE e."storeId"=s AND e."externalId"='948202'
  AND e."report"->>'kind'='cancel_after_payment');
 BEGIN
  PERFORM wf_woo_confirm(s,t2,gen_random_uuid(),'TEST-PROVIDER-948202',wallet);
  RAISE EXCEPTION 'Accepted cancellation without timestamp after payment';
 EXCEPTION WHEN check_violation THEN NULL;
 END;

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 result:=public.icase_workflow(s,'lookup','{"query":"С-948201"}',gen_random_uuid());
 ASSERT (result#>>'{result,dueRub}')::numeric=0;
 result:=public.icase_workflow(s,'checkout',jsonb_build_object('customerId',cid,'lines',jsonb_build_array(
  jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',o)),'payments','[]'::jsonb),gen_random_uuid());
 pickup:=(result->>'receiptId')::uuid;
 ASSERT pickup IS NOT NULL AND (result->>'totalRub')::numeric=0;
 ASSERT (SELECT state='COMPLETED' FROM "CustomerOrder" WHERE id=o);
 ASSERT (SELECT "usedBy"=pickup FROM "Advance" WHERE "orderId"=o);
 ASSERT NOT EXISTS(SELECT FROM "PaymentSplit" WHERE "receiptId"=pickup);
 ASSERT (SELECT sum("amountRub")=100 FROM "LedgerEntry" WHERE "walletId"=wallet);
 ASSERT NOT EXISTS(SELECT FROM "LedgerEntry" WHERE "walletId"=cash);
 ASSERT (SELECT sum(remaining)=4 FROM "BatchStock" WHERE "variantId"=v);
 SELECT id INTO STRICT line_id FROM "ReceiptItem" WHERE "receiptId"=pickup;
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',jsonb_build_object('customerId',cid,'refundReceiptId',pickup,
   'reason','Тест возврата','lines',jsonb_build_array(jsonb_build_object('kind','REFUND','originalLineId',line_id,'qty',1)),
   'payments',jsonb_build_array(jsonb_build_object('method','ACQUIRING','walletId',wallet,'amount',-100))),gen_random_uuid());
  RAISE EXCEPTION 'Accepted ordinary refund';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE 'Возврат подтверждённой%' THEN RAISE; END IF;
 END;
 ASSERT NOT has_function_privilege('anon','public.icase_woo_confirm_payment(uuid,uuid,uuid,text)','EXECUTE');
 ASSERT has_function_privilege('authenticated','public.icase_woo_confirm_payment(uuid,uuid,uuid,text)','EXECUTE');
END $test$;
ROLLBACK;

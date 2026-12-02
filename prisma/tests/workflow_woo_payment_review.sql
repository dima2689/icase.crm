BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE s uuid; other uuid; actor uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid();
 m uuid; v uuid; o uuid; cid uuid; cash uuid; t uuid; result jsonb; note jsonb;
 reserve_body jsonb:='{"externalId":"947101","operation":"reserve","name":"Покупатель","phone":"+79000001711",
  "items":[{"sku":"WEB-PAY-TEST","quantity":1,"unitPriceRub":"100.00"}]}';
 report jsonb:='{"externalId":"947101","operation":"observe_payment","kind":"payment_reported","currency":"RUB",
  "total":"100.00","paidAtUtc":"2026-12-02T08:11:00Z","refundCount":0}';
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Витрина теста сверки оплаты',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Другая витрина теста сверки оплаты',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(actor,'Управляющий'),(seller,'Кассир');
 INSERT INTO "StoreRole" VALUES(actor,s,'MANAGER'),(seller,s,'SELLER');
 INSERT INTO "ProductModel"(name,tracking) VALUES('Тест оплаты','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m,'Тест оплаты','WEB-PAY-TEST',100) RETURNING id INTO v;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 PERFORM wf_receive(s,jsonb_build_object('lines',jsonb_build_array(jsonb_build_object(
   'variantId',v,'qty',5,'unitAmount',30,'currency','RUB','rate',1))));
 o:=(wf_woo_receive(s,actor,reserve_body)->>'orderId')::uuid;
 SELECT "customerId" INTO STRICT cid FROM "CustomerOrder" WHERE id=o;
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,seller);
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Касса теста','KKT_CASH',0) RETURNING id INTO cash;
 BEGIN
  PERFORM wf_woo_receive(other,actor,report);
  RAISE EXCEPTION 'Cross-store observation was accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 result:=wf_woo_receive(s,actor,report);
 ASSERT result->>'state'='PAYMENT_REVIEW' AND result->>'replayed'='false';
 SELECT id,detail INTO STRICT t,note FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-947101';
 ASSERT note->>'reason'='matches_order' AND note->>'crmOrderNumber'='С-947101';
 ASSERT public.icase_workspace(s,'tasks','{}') @> jsonb_build_array(jsonb_build_object('id',t));
 PERFORM public.icase_workspace_command(s,'task_close',jsonb_build_object('id',t),gen_random_uuid());
 ASSERT wf_woo_receive(s,actor,report||'{"total":"100"}'::jsonb)->>'replayed'='true';
 ASSERT (SELECT "closedAt" IS NOT NULL FROM "WorkflowTask" WHERE id=t);
 ASSERT (SELECT count(*)=1 FROM "WooPaymentObservation" WHERE "storeId"=s AND "externalId"='947101');
 ASSERT wf_woo_receive(s,actor,'{"externalId":"947101","operation":"cancel"}')->>'reviewRequired'='true';
 ASSERT (SELECT state='RESERVED' FROM "CustomerOrder" WHERE id=o);

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller)::text,true);
 ASSERT NOT (public.icase_workspace(s,'tasks','{}') @> jsonb_build_array(jsonb_build_object('id',t)));
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',jsonb_build_object('customerId',cid,'lines',jsonb_build_array(
    jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',o)),
    'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',cash,'amount',100))),gen_random_uuid());
  RAISE EXCEPTION 'Second payment accepted at checkout';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'По интернет-заказу есть сообщение%' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.icase_workflow(s,'advance',jsonb_build_object('orderId',o,
   'payment',jsonb_build_object('method','CASH','walletId',cash,'amount',50)),gen_random_uuid());
  RAISE EXCEPTION 'Second payment accepted as advance';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'По интернет-заказу есть сообщение%' THEN RAISE; END IF;
 END;
 ASSERT NOT EXISTS(SELECT FROM "Receipt" WHERE "storeId"=s);
 ASSERT NOT EXISTS(SELECT FROM "Advance" WHERE "orderId"=o);
 ASSERT NOT EXISTS(SELECT FROM "LedgerEntry" WHERE "walletId"=cash);
 ASSERT (SELECT sum(remaining)=5 FROM "BatchStock" WHERE "variantId"=v);
 ASSERT (SELECT count(*)=1 FROM "OrderBatchHold" WHERE "variantId"=v);

 PERFORM wf_woo_receive(s,actor,report||'{"total":"200.00"}'::jsonb);
 ASSERT (SELECT "closedAt" IS NULL AND detail->>'reason'='amount_mismatch' FROM "WorkflowTask" WHERE id=t);
 PERFORM wf_woo_receive(s,actor,report||'{"kind":"refund_reported","refundCount":1}'::jsonb);
 ASSERT (SELECT detail->>'reason'='refund_reported' FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-refund_reported-947101');
 PERFORM wf_woo_receive(s,actor,report||'{"externalId":"947102"}'::jsonb);
 ASSERT (SELECT detail->>'reason'='order_missing' FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-947102');
 ASSERT wf_woo_receive(s,actor,reserve_body||'{"externalId":"947102"}'::jsonb)->>'state'='PAYMENT_REVIEW';
 ASSERT NOT EXISTS(SELECT FROM "CustomerOrder" WHERE number='С-947102');
 ASSERT NOT has_function_privilege('anon','public.workflow_woo_ingest(jsonb)','EXECUTE');
END $test$;
ROLLBACK;

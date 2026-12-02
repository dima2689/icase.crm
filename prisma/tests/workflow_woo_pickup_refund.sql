BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE s uuid; a uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 m1 uuid; m2 uuid; b uuid; v uuid; o uuid; o2 uuid; cid uuid; wallet uuid; cash uuid; t uuid; rtask uuid;
 advance_doc uuid; refund_doc uuid; serial uuid; payload jsonb; result jsonb; saved jsonb; pickup uuid; original_line uuid; codes jsonb; shop_wallet uuid; extra_line uuid; mixed_receipt uuid; sold_refund jsonb;
 report jsonb:='{"externalId":"957201","operation":"observe_payment","kind":"payment_reported","currency":"RUB",
 "total":"300.00","paidAtUtc":"2026-12-02T08:11:00Z","refundCount":0}';
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Витрина теста возврата онлайн-аванса',true) RETURNING id INTO s;
 INSERT INTO "User"(id,name) VALUES(a,'Управляющий'),(seller,'Кассир');
 INSERT INTO "StoreRole" VALUES(a,s,'MANAGER'),(seller,s,'SELLER');
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,seller);
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Онлайн-клиринг тест','ACQUIRING') RETURNING id INTO wallet;
 -- The isolated PostgreSQL runner has no Vault extension; emulate its configured read view.
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN
  CREATE SCHEMA IF NOT EXISTS vault;
  CREATE TABLE vault.decrypted_secrets(name text,decrypted_secret text);
  INSERT INTO vault.decrypted_secrets VALUES('icase_workflow_woo_online_wallet',wallet::text);
 END IF;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Касса тест','KKT_CASH') RETURNING id INTO cash;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Карта в магазине','ACQUIRING') RETURNING id INTO shop_wallet;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар возврата','BATCH_FIFO') RETURNING id INTO m1;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Устройство возврата','SERIALIZED') RETURNING id INTO m2;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m1,'Аксессуар','WEB-REFUND-BATCH',100) RETURNING id INTO b;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m2,'Устройство','WEB-REFUND-SERIAL',200) RETURNING id INTO v;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'aal','aal2')::text,true);
 PERFORM wf_receive(s,jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',b,'qty',3,'unitAmount',30,'currency','RUB','rate',1),
   jsonb_build_object('variantId',v,'qty',1,'unitAmount',50,'currency','RUB','rate',1,'code','WEB-REFUND-SN','condition','NEW'))));
 SELECT "serialId" INTO STRICT serial FROM "SerialIdentifier" WHERE value='WEB-REFUND-SN';
 payload:='{"externalId":"957201","operation":"reserve","name":"Покупатель теста","phone":"+79000001713","items":[
  {"sku":"WEB-REFUND-BATCH","quantity":1,"unitPriceRub":"100.00"},{"sku":"WEB-REFUND-SERIAL","quantity":1,"unitPriceRub":"200.00"}]}';
 o:=(wf_woo_receive(s,a,payload)->>'orderId')::uuid;
 PERFORM wf_woo_receive(s,a,report);
 SELECT id INTO STRICT t FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-957201';
 advance_doc:=(wf_woo_confirm(s,t,gen_random_uuid(),'PAY-957201',wallet)->>'receiptId')::uuid;
 SELECT "customerId" INTO STRICT cid FROM "CustomerOrder" WHERE id=o;
 result:=public.icase_workflow(s,'checkout',jsonb_build_object('customerId',cid,'lines',jsonb_build_array(
   jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',o,'scans',
    (SELECT jsonb_build_object(l.id,'WEB-REFUND-SN') FROM "OrderLine" l WHERE l."orderId"=o AND l."serialId"=serial))),
   'payments','[]'::jsonb),gen_random_uuid());
 pickup:=(result->>'receiptId')::uuid;
 ASSERT (result->>'totalRub')::numeric=0;
 SELECT id INTO STRICT original_line FROM "ReceiptItem" WHERE "receiptId"=pickup AND "serialId"=serial;
 codes:=jsonb_build_object(original_line,'WEB-REFUND-SN');
 PERFORM wf_woo_receive(s,a,report||'{"kind":"refund_reported","refundCount":1}'::jsonb);
 SELECT id INTO STRICT rtask FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-refund_reported-957201';
 result:=public.icase_woo_pickup_refund_lines(s,rtask);
 ASSERT jsonb_array_length(result->'lines')=2;
 ASSERT NOT result::text LIKE '%WEB-REFUND-SN%';
 BEGIN
  PERFORM public.icase_woo_refund_pickup(s,rtask,req,'REFUND-957201',200,codes);
  RAISE EXCEPTION 'Partial refund accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  PERFORM public.icase_woo_refund_pickup(s,rtask,req,'REFUND-957201',300,jsonb_build_object(original_line,'BAD-SERIAL'));
  RAISE EXCEPTION 'Wrong serial accepted';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE 'IMEI или серийный%' THEN RAISE; END IF;
 END;
 ASSERT (SELECT state='SOLD' FROM "ProductSerialItem" WHERE id=serial);
 ASSERT (SELECT sum(remaining)=2 FROM "BatchStock" WHERE "variantId"=b);
 ASSERT (SELECT sum("amountRub")=300 FROM "LedgerEntry" WHERE "walletId"=wallet);

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal2')::text,true);
 BEGIN
  PERFORM public.icase_woo_refund_pickup(s,rtask,req,'REFUND-957201',300,codes);
  RAISE EXCEPTION 'Seller refunded order';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'aal','aal2')::text,true);
 saved:=public.icase_woo_refund_pickup(s,rtask,req,'REFUND-957201',300,codes);
 refund_doc:=(saved->>'receiptId')::uuid;
 ASSERT refund_doc IS NOT NULL AND saved->>'state'='REFUNDED';
 ASSERT public.icase_woo_refund_pickup(s,rtask,req,'REFUND-957201',300.00,codes)=saved;
 BEGIN
  PERFORM public.icase_woo_refund_pickup(s,rtask,gen_random_uuid(),'OTHER-957201',300,codes);
  RAISE EXCEPTION 'Second refund accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 ASSERT (SELECT "usedBy"=pickup FROM "Advance" WHERE "orderId"=o);
 ASSERT (SELECT state='COMPLETED' FROM "CustomerOrder" WHERE id=o);
 ASSERT (SELECT state='QUARANTINE' AND "warehouseId"=wf_wh(s,'QUARANTINE_USED') FROM "ProductSerialItem" WHERE id=serial);
 ASSERT (SELECT sum(remaining)=3 FROM "BatchStock" WHERE "variantId"=b);
 ASSERT (SELECT sum(quantity)=2 AND sum("costRub")=80 FROM "StockMovement" WHERE "documentId"=(saved->>'stockDocumentId')::uuid);
 ASSERT (SELECT count(*)=2 AND sum("amountRub")=0 FROM "LedgerEntry" WHERE "walletId"=wallet);
 ASSERT NOT EXISTS(SELECT FROM "LedgerEntry" WHERE "walletId"=cash);
 ASSERT (SELECT "reversesId"=pickup AND kind='RETURN' AND state='POSTED' AND total=-300 FROM "Receipt" WHERE id=refund_doc);
 ASSERT (SELECT count(*)=2 AND sum("netRub")=-300 FROM "ReceiptItem" WHERE "receiptId"=refund_doc AND kind='REFUND');
 ASSERT (SELECT "closedAt" IS NOT NULL FROM "WorkflowTask" WHERE id=rtask);
 ASSERT wf_woo_status(s,'957201')->>'fulfillment'='refunded';

 payload:=jsonb_set(payload||'{"externalId":"957202"}'::jsonb,'{items}',(payload->'items')-1);
 o2:=(wf_woo_receive(s,a,payload)->>'orderId')::uuid;
 SELECT "customerId" INTO STRICT cid FROM "CustomerOrder" WHERE id=o2;
 report:=report||'{"externalId":"957202","total":"100.00"}'::jsonb;
 PERFORM wf_woo_receive(s,a,report);
 SELECT id INTO STRICT t FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-957202';
 PERFORM wf_woo_confirm(s,t,gen_random_uuid(),'PAY-957202',wallet);
 result:=public.icase_workflow(s,'checkout',jsonb_build_object('customerId',cid,'lines',jsonb_build_array(
  jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',o2),
  jsonb_build_object('kind','SALE_ITEM','variantId',b,'qty',2)),
  'payments',jsonb_build_array(jsonb_build_object('method','ACQUIRING','walletId',shop_wallet,'amount',200))),gen_random_uuid());
 ASSERT (result->>'totalRub')::numeric=200;
 mixed_receipt:=(result->>'receiptId')::uuid;
 SELECT id INTO STRICT extra_line FROM "ReceiptItem" WHERE "receiptId"=mixed_receipt AND kind='SALE_ITEM';
 sold_refund:=jsonb_build_object('customerId',cid,'refundReceiptId',mixed_receipt,'reason','Возврат аксессуара',
  'lines',jsonb_build_array(jsonb_build_object('kind','REFUND','originalLineId',extra_line,'qty',1)),
  'payments',jsonb_build_array(jsonb_build_object('method','ACQUIRING','walletId',shop_wallet,'amount',-100)));
 -- An earlier merchandise return for an extra line must not block the online order.
 PERFORM public.icase_workflow(s,'checkout',sold_refund,gen_random_uuid());
 PERFORM wf_woo_receive(s,a,report||'{"kind":"refund_reported","refundCount":1}'::jsonb);
 SELECT id INTO STRICT rtask FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-refund_reported-957202';
 result:=public.icase_woo_pickup_refund_lines(s,rtask);
 ASSERT result->>'mixed'='true' AND jsonb_array_length(result->'lines')=1;
 ASSERT result->'lines'->0->>'id'<>extra_line::text;
 saved:=public.icase_woo_refund_pickup(s,rtask,gen_random_uuid(),'REFUND-957202',100,'{}');
 refund_doc:=(saved->>'receiptId')::uuid;
 ASSERT (SELECT count(*)=1 AND sum("netRub")=-100 FROM "ReceiptItem" WHERE "receiptId"=refund_doc);
 ASSERT NOT EXISTS(SELECT FROM "ReceiptItem" WHERE "receiptId"=refund_doc AND "originalLineId"=extra_line);
 ASSERT (SELECT sum("amountRub")=100 FROM "LedgerEntry" WHERE "walletId"=shop_wallet);
 ASSERT (SELECT sum("amountRub")=0 FROM "LedgerEntry" WHERE "walletId"=wallet);
 ASSERT (SELECT sum(remaining)=2 FROM "BatchStock" WHERE "variantId"=b);
 -- The other unit remains refundable through the original cashier path.
 PERFORM public.icase_workflow(s,'checkout',sold_refund,gen_random_uuid());
 ASSERT (SELECT sum("amountRub")=0 FROM "LedgerEntry" WHERE "walletId"=shop_wallet);
 ASSERT (SELECT sum(remaining)=3 FROM "BatchStock" WHERE "variantId"=b);

 payload:=payload||'{"externalId":"957203"}'::jsonb;
 o2:=(wf_woo_receive(s,a,payload)->>'orderId')::uuid;
 SELECT "customerId" INTO STRICT cid FROM "CustomerOrder" WHERE id=o2;
 report:=report||'{"externalId":"957203"}'::jsonb;
 PERFORM wf_woo_receive(s,a,report);
 SELECT id INTO STRICT t FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-957203';
 PERFORM wf_woo_confirm(s,t,gen_random_uuid(),'PAY-957203',wallet);
 PERFORM public.icase_workflow(s,'checkout',jsonb_build_object('customerId',cid,'lines',jsonb_build_array(
  jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',o2),
  jsonb_build_object('kind','SALE_ITEM','variantId',b,'qty',1)),
  'payments',jsonb_build_array(jsonb_build_object('method','CREDIT','amount',100))),gen_random_uuid());
 PERFORM wf_woo_receive(s,a,report||'{"kind":"refund_reported","refundCount":1}'::jsonb);
 SELECT id INTO STRICT rtask FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-refund_reported-957203';
 ASSERT public.icase_woo_pickup_refund_lines(s,rtask)->>'unsupported'='true';
 BEGIN
  PERFORM public.icase_woo_refund_pickup(s,rtask,gen_random_uuid(),'REFUND-957203',100,'{}');
  RAISE EXCEPTION 'Receipt with credit accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 ASSERT NOT EXISTS(SELECT FROM "WooAdvanceRefund" WHERE "orderId"=o2);
 ASSERT NOT has_function_privilege('anon','public.icase_woo_refund_pickup(uuid,uuid,uuid,text,numeric,jsonb)','EXECUTE');
END $test$;
ROLLBACK;

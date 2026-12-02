BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE s uuid; a uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 m1 uuid; m2 uuid; b uuid; v uuid; o uuid; o2 uuid; cid uuid; wallet uuid; cash uuid; t uuid; rtask uuid;
 advance_doc uuid; refund_doc uuid; serial uuid; payload jsonb; result jsonb; saved jsonb; pickup uuid; original_line uuid; codes jsonb; batch_line uuid; item jsonb; sel jsonb;
 report jsonb:='{"externalId":"957201","operation":"observe_payment","kind":"payment_reported","currency":"RUB",
 "total":"500.00","paidAtUtc":"2026-12-02T08:11:00Z","refundCount":0}';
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
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар возврата','BATCH_FIFO') RETURNING id INTO m1;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Устройство возврата','SERIALIZED') RETURNING id INTO m2;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m1,'Аксессуар','WEB-REFUND-BATCH',100) RETURNING id INTO b;
 INSERT INTO "ModelVariant"("modelId",name,sku,"retailPrice") VALUES(m2,'Устройство','WEB-REFUND-SERIAL',200) RETURNING id INTO v;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'aal','aal2')::text,true);
 PERFORM wf_receive(s,jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',b,'qty',2,'unitAmount',30,'currency','RUB','rate',1),
   jsonb_build_object('variantId',b,'qty',1,'unitAmount',31,'currency','RUB','rate',1),
   jsonb_build_object('variantId',v,'qty',1,'unitAmount',50,'currency','RUB','rate',1,'code','WEB-REFUND-SN','condition','NEW'))));
 SELECT "serialId" INTO STRICT serial FROM "SerialIdentifier" WHERE value='WEB-REFUND-SN';
 payload:='{"externalId":"957201","operation":"reserve","name":"Покупатель теста","phone":"+79000001713","items":[
  {"sku":"WEB-REFUND-BATCH","quantity":3,"unitPriceRub":"100.00"},{"sku":"WEB-REFUND-SERIAL","quantity":1,"unitPriceRub":"200.00"}]}';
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
 SELECT id INTO STRICT batch_line FROM "ReceiptItem" WHERE "receiptId"=pickup AND "variantId"=b;
 sel:=jsonb_build_object(batch_line,jsonb_build_object('quantity',1));
 BEGIN
  PERFORM public.icase_woo_refund_selected(s,rtask,req,'PARTIAL-ONE',105,sel);
  RAISE EXCEPTION 'Accepted incorrect confirmed amount';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE 'Сумма возврата по выбранным%' THEN RAISE; END IF;
 END;
 ASSERT NOT EXISTS(SELECT FROM "WooAdvanceRefund" WHERE "orderId"=o);
 ASSERT (SELECT sum(remaining)=0 FROM "BatchStock" WHERE "variantId"=b);
 saved:=public.icase_woo_refund_selected(s,rtask,req,'PARTIAL-ONE',100,sel);
 ASSERT saved->>'state'='PARTIALLY_REFUNDED';
 ASSERT public.icase_woo_refund_selected(s,rtask,req,'PARTIAL-ONE',100.00,sel)=saved;
 ASSERT wf_woo_status(s,'957201')->>'fulfillment'='partially_refunded';
 ASSERT (SELECT sum(remaining)=1 FROM "BatchStock" WHERE "variantId"=b);
 ASSERT (SELECT "costRub"=30.33 FROM "ReceiptItem" WHERE "receiptId"=(saved->>'receiptId')::uuid);
 BEGIN
  PERFORM public.icase_woo_refund_selected(s,rtask,gen_random_uuid(),'PARTIAL-ONE',100,sel);
  RAISE EXCEPTION 'Accepted duplicate provider refund';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  PERFORM public.icase_woo_refund_selected(s,rtask,gen_random_uuid(),'PARTIAL-EXCESS',300,
    jsonb_build_object(batch_line,jsonb_build_object('quantity',3)));
  RAISE EXCEPTION 'Accepted more units than remained';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  PERFORM public.icase_woo_refund_pickup(s,rtask,gen_random_uuid(),'OLD-FULL-AFTER',500,codes);
  RAISE EXCEPTION 'Legacy full action accepted an already partially refunded order';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 ASSERT (SELECT count(*)=1 FROM "WooAdvanceRefund" WHERE "orderId"=o);
 PERFORM wf_woo_receive(s,a,report||'{"kind":"refund_reported","refundCount":2}'::jsonb);
 result:=public.icase_woo_pickup_refund_lines(s,rtask);
 SELECT x INTO STRICT item FROM jsonb_array_elements(result->'lines') x WHERE x->>'id'=batch_line::text;
 ASSERT (item->>'quantity')::numeric=2;
 BEGIN
  PERFORM public.icase_woo_refund_selected(s,rtask,gen_random_uuid(),'PARTIAL-WRONG',200,
    jsonb_build_object(original_line,jsonb_build_object('quantity',1,'code','WRONG')));
  RAISE EXCEPTION 'Accepted incorrect serial';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE 'IMEI или серийный%' THEN RAISE; END IF;
 END;
 ASSERT (SELECT state='SOLD' FROM "ProductSerialItem" WHERE id=serial);
 saved:=public.icase_woo_refund_selected(s,rtask,gen_random_uuid(),'PARTIAL-SERIAL',200,
  jsonb_build_object(original_line,jsonb_build_object('quantity',1,'code','WEB-REFUND-SN')));
 ASSERT saved->>'state'='PARTIALLY_REFUNDED';
 ASSERT (SELECT state='QUARANTINE' FROM "ProductSerialItem" WHERE id=serial);
 PERFORM wf_woo_receive(s,a,report||'{"kind":"refund_reported","refundCount":3}'::jsonb);
 saved:=public.icase_woo_refund_selected(s,rtask,gen_random_uuid(),'PARTIAL-FINAL',200,
  jsonb_build_object(batch_line,jsonb_build_object('quantity',2)));
 ASSERT saved->>'state'='REFUNDED';
 ASSERT wf_woo_status(s,'957201')->>'fulfillment'='refunded';
 ASSERT public.icase_woo_pickup_refund_lines(s,rtask)->>'unsupported'='true';
 ASSERT (SELECT count(*)=3 FROM "WooAdvanceRefund" WHERE "orderId"=o);
 ASSERT (SELECT sum(remaining)=3 FROM "BatchStock" WHERE "variantId"=b);
 ASSERT (SELECT sum("costRub")=91 AND sum(quantity)=3 FROM "ReceiptItem" WHERE "originalLineId"=batch_line);
 ASSERT (SELECT sum("amountRub")=0 FROM "LedgerEntry" WHERE "walletId"=wallet);
 ASSERT NOT EXISTS(SELECT FROM "LedgerEntry" WHERE "walletId"=cash);
 ASSERT NOT has_function_privilege('anon','public.icase_woo_refund_selected(uuid,uuid,uuid,text,numeric,jsonb)','EXECUTE');
END $test$;
ROLLBACK;

-- Isolated release rehearsal. Amounts and customers below are fixtures, not data from a shop.
BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $day$
DECLARE s uuid; other uuid; manager uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); customer uuid; repair uuid;
 v uuid; supplier uuid; purchase uuid; close_key uuid:=gen_random_uuid(); cash uuid; online uuid; shift_key uuid:=gen_random_uuid(); till_key uuid:=gen_random_uuid(); sh uuid;
 body jsonb; paid jsonb; result jsonb; sale jsonb; closed jsonb; online_order uuid; checkout_id uuid; item uuid; task uuid;
 receipts int; movements int; cash_balance numeric; report jsonb;
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Стенд рабочего дня',true) RETURNING id INTO s;
 INSERT INTO "Store"(name) VALUES('Соседняя точка вне пилота') RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(manager,'Управляющий стенда'),(seller,'Кассир стенда');
 INSERT INTO "StoreRole" VALUES(manager,s,'MANAGER'),(seller,s,'SELLER'),(manager,other,'MANAGER');
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Касса стенда','KKT_CASH',990) RETURNING id INTO cash;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Онлайн-клиринг стенда','ACQUIRING') RETURNING id INTO online;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 result:=public.icase_workspace_command(s,'variant_create','{"tracking":"BATCH_FIFO","name":"Стекло для репетиции","price":200}',gen_random_uuid());
 v:=(result->>'id')::uuid;
 UPDATE "ModelVariant" SET sku='PILOT-DAY-GLASS' WHERE id=v;
 body:=jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('variantId',v,'qty',5,'unitAmount',60,'rate',1,'currency','RUB')));
 INSERT INTO "Supplier"(name) VALUES('Поставщик репетиции') RETURNING id INTO supplier;
 INSERT INTO "PurchaseDraft"("storeId","supplierId","createdBy") VALUES(s,supplier,manager) RETURNING id INTO purchase;
 INSERT INTO "PurchaseDraftLine" VALUES(purchase,v,5,60);
 result:=public.icase_procurement_fulfil(s,'place',jsonb_build_object('id',purchase,'reference','PILOT-DAY-1'),gen_random_uuid());
 ASSERT result->>'state'='ORDERED',result::text;
 result:=public.icase_procurement_fulfil(s,'receive',jsonb_build_object('id',purchase,'receipt',body||'{"invoice":"PILOT-REC-1"}'::jsonb),gen_random_uuid());
 ASSERT result->>'state'='RECEIVED',result::text;
 ASSERT (SELECT count(*)=1 FROM "PurchaseReceipt" WHERE "draftId"=purchase);
 ASSERT (SELECT sum(remaining)=5 FROM "BatchStock" WHERE "variantId"=v);
 BEGIN
   PERFORM public.icase_workflow(other,'receive',body,gen_random_uuid());
   RAISE EXCEPTION 'A write outside the pilot was accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 result:=public.icase_workspace_command(s,'shift_open','{"openingCash":990}',shift_key);
 sh:=(result->>'id')::uuid;
 result:=public.icase_workspace_command(s,'customer_create','{"name":"Покупатель стенда","phone":"8 (900) 000-83-01"}',gen_random_uuid());
 customer:=(result->>'id')::uuid;
 ASSERT (public.icase_customer_desk(s,'clientContext','{"phone":"+79000008301"}')->>'id')::uuid=customer;
 result:=public.icase_workspace_command(s,'repair_intake',jsonb_build_object('customerId',customer,'device','Тестовое устройство','problem','Диагностика',
  'checklist',jsonb_build_object('condition','Без повреждений','kit','Без аксессуаров')),gen_random_uuid());
 repair:=(result->>'repairId')::uuid;
 ASSERT public.icase_service_desk(s,'serviceStages')->>'ACCEPTED'='1';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',repair,'expected','ACCEPTED','state','DIAGNOSTICS'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',repair,'expected','DIAGNOSTICS','state','AWAITING_APPROVAL','estimateRub',500),gen_random_uuid());
 PERFORM public.icase_service_command(s,'approve',jsonb_build_object('id',repair,'expected',500,'reason','Клиент подтвердил смету'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',repair,'expected','AWAITING_APPROVAL','state','IN_PROGRESS'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',repair,'expected','IN_PROGRESS','state','READY_FOR_PICKUP'),gen_random_uuid());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 PERFORM public.icase_service_command(s,'contact',jsonb_build_object('id',repair,'outcome','REACHED','reason','Клиент придёт сегодня'),gen_random_uuid());
 body:=jsonb_build_object('customerId',customer,'lines',jsonb_build_array(
  jsonb_build_object('kind','REPAIR_PAYOUT','repairId',repair),
  jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',1)),
  'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',cash,'amount',700)));
 sale:=public.icase_workspace_command(s,'checkout',body,till_key);
 ASSERT (sale->>'totalRub')::numeric=700;
 ASSERT public.icase_workspace_command(s,'checkout',body,till_key)=sale;
 ASSERT (SELECT status='DELIVERED' FROM "RepairOrder" WHERE id=repair);
 ASSERT (SELECT count(*)=2 FROM "ReceiptItem" WHERE "receiptId"=(sale->>'receiptId')::uuid);
 ASSERT (SELECT sum(remaining)=4 FROM "BatchStock" WHERE "variantId"=v);

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 online_order:=(wf_woo_receive(s,manager,'{"externalId":"976301","operation":"reserve","name":"Покупатель стенда","phone":"+79000008301",
   "items":[{"sku":"PILOT-DAY-GLASS","quantity":2,"unitPriceRub":"200.00"}]}')->>'orderId')::uuid;
 paid:='{"externalId":"976301","operation":"observe_payment","kind":"payment_reported","currency":"RUB",
   "total":"400.00","paidAtUtc":"2026-12-02T08:00:00Z","refundCount":0}';
 PERFORM wf_woo_receive(s,manager,paid);
 SELECT id INTO STRICT task FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-payment_reported-976301';
 PERFORM wf_woo_confirm(s,task,gen_random_uuid(),'PILOT-976301-PAY',online);

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 result:=public.icase_workspace_command(s,'checkout',jsonb_build_object('customerId',customer,'lines',jsonb_build_array(
    jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',online_order)),'payments','[]'::jsonb),gen_random_uuid());
 checkout_id:=(result->>'receiptId')::uuid;
 ASSERT (result->>'totalRub')::numeric=0;
 ASSERT NOT EXISTS(SELECT FROM "PaymentSplit" WHERE "receiptId"=checkout_id);
 SELECT id INTO STRICT item FROM "ReceiptItem" WHERE "receiptId"=checkout_id;

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 PERFORM wf_woo_receive(s,manager,paid||'{"kind":"refund_reported","refundCount":1}'::jsonb);
 SELECT id INTO STRICT task FROM "WorkflowTask" WHERE "storeId"=s AND key='woo-payment-refund_reported-976301';
 result:=public.icase_woo_refund_selected(s,task,gen_random_uuid(),'PILOT-976301-RETURN',200,jsonb_build_object(item,jsonb_build_object('quantity',1)));
 ASSERT result->>'state'='PARTIALLY_REFUNDED' AND wf_woo_status(s,'976301')->>'fulfillment'='partially_refunded';
 ASSERT (SELECT sum(remaining)=3 FROM "BatchStock" WHERE "variantId"=v);
 SELECT w."openingBalance"+sum(l."amountRub") INTO cash_balance FROM "Wallet" w JOIN "LedgerEntry" l ON l."walletId"=w.id
   WHERE w.id=cash GROUP BY w.id;
 ASSERT cash_balance=1690;
 ASSERT (SELECT sum("amountRub")=200 FROM "LedgerEntry" WHERE "walletId"=online);
 report:=public.icase_workspace(s,'finance','{}');
 ASSERT (report->>'revenue')::numeric=900 AND (report->>'returns')::numeric=200 AND (report->>'cost')::numeric=120,report::text;
 result:=public.icase_shift_cash_snapshot(s);
 ASSERT (result->>'expected')::numeric=1690,result::text;
 closed:=public.icase_shift_close_counted(s,jsonb_build_object('id',sh,'counted',1685,'expected',1690,'reason','Контрольная недостача'),close_key);
 ASSERT (closed->>'id')::uuid=sh AND (closed->>'difference')::numeric=-5,closed::text;
 ASSERT closed=public.icase_shift_close_counted(s,jsonb_build_object('id',sh,'counted',1685,'expected',1690,'reason','Контрольная недостача'),close_key);
 report:=public.icase_management(s,'managementPulse',jsonb_build_object('selected',s));
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(report->'points') x WHERE x->>'id'=s::text
  AND (x->'lastCount'->>'difference')::numeric=-5 AND x->'lastCount'->>'note'='Контрольная недостача'),report::text;
 ASSERT (SELECT "closedAt" IS NOT NULL FROM "CashShift" WHERE id=sh);

 SELECT count(*) INTO receipts FROM "Receipt" WHERE "storeId"=s;
 SELECT count(*) INTO movements FROM "StockMovement" WHERE "variantId"=v;
 UPDATE "Store" SET "workflowUiEnabled"=false WHERE id=s;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 ASSERT public.icase_workflow(s,'checkout',body,till_key)=sale;
 ASSERT public.icase_workspace_command(s,'checkout',body,till_key)=sale;
 ASSERT public.icase_workspace_command(s,'shift_open','{"openingCash":990}',shift_key)->>'id'=sh::text;
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',body,gen_random_uuid());
  RAISE EXCEPTION 'Direct checkout accepted after pause';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM public.icase_workspace_command(s,'shift_open','{"openingCash":990}',gen_random_uuid());
  RAISE EXCEPTION 'New shift accepted after pause';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 ASSERT (SELECT count(*)=receipts FROM "Receipt" WHERE "storeId"=s);
 ASSERT (SELECT count(*)=movements FROM "StockMovement" WHERE "variantId"=v);
 RAISE NOTICE 'Pilot fixture: mixed receipt 700; online paid 400; refund 200; closing expected 1690, counted 1685; stock 3; replay after pause created no new documents';
END $day$;
ROLLBACK;

BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE a uuid; b uuid; qa uuid; hidden uuid; manager uuid:=gen_random_uuid(); clerk uuid:=gen_random_uuid(); approver uuid:=gen_random_uuid(); c uuid; return_case uuid; proof text;
 cash_a uuid; cash_b uuid; usd uuid; bank_a uuid; bank_b uuid; v uuid; m uuid; tid uuid; ra uuid; sh uuid;
 req uuid; request_key uuid; body jsonb; r jsonb; snapshot jsonb; report_arg jsonb;
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Первая точка',true) RETURNING id INTO a;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Вторая точка',true) RETURNING id INTO b;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Без роли',true) RETURNING id INTO hidden;
 INSERT INTO "Store"(name,"isTest") VALUES('QA-Отчёт',true) RETURNING id INTO qa;
 INSERT INTO "User"(id,name) VALUES(manager,'Владелец'),(clerk,'Кассир второй точки'),(approver,'Управляющий возвратами');
 INSERT INTO "StoreRole" VALUES(approver,a,'MANAGER');
 INSERT INTO "StoreRole" VALUES(manager,a,'OWNER'),(manager,b,'MANAGER'),(manager,qa,'OWNER'),(clerk,b,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 INSERT INTO "Customer"(name,phone) VALUES('Повторный клиент','+79006660000') RETURNING id INTO c;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(a,'Касса А','KKT_CASH',120) RETURNING id INTO cash_a;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(b,'Касса Б','KKT_CASH',20) RETURNING id INTO cash_b;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(a,'Счёт А','BANK_ACCOUNT',0) RETURNING id INTO bank_a;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(b,'Счёт Б','BANK_ACCOUNT',0) RETURNING id INTO bank_b;
 INSERT INTO "Wallet"("storeId",name,kind,currency,"openingBalance") VALUES(b,'Валютный счёт','BANK_ACCOUNT','USD',10) RETURNING id INTO usd;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(hidden,'Недоступная касса','KKT_CASH',15000),(qa,'Тестовая касса','KKT_CASH',999);
 INSERT INTO "ProductModel"(name,category,tracking) VALUES('Кабель','Аксессуары','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Кабель',100) RETURNING id INTO v;
 INSERT INTO "PurchaseTarget" VALUES(a,v,3);

 sh:=(public.icase_workspace_command(a,'shift_open','{"openingCash":100}',gen_random_uuid())->>'id')::uuid;
 PERFORM public.icase_workspace_command(b,'shift_open','{"openingCash":20}',gen_random_uuid());
 PERFORM public.icase_workspace_command(a,'receive',jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('variantId',v,'qty',3,'unitAmount',30,'currency','RUB','rate',1))),gen_random_uuid());
 PERFORM public.icase_workspace_command(b,'receive',jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('variantId',v,'qty',3,'unitAmount',40,'currency','RUB','rate',1))),gen_random_uuid());
 body:=jsonb_build_object('customerId',c,'lines',jsonb_build_array(jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',2,'expectedPriceRub',100)),
  'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',cash_a,'amount',200)));
 ra:=(public.icase_workflow(a,'checkout',body,gen_random_uuid())->>'receiptId')::uuid;
 body:=jsonb_build_object('customerId',c,'lines',jsonb_build_array(jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',1,'expectedPriceRub',100)),
  'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',cash_b,'amount',100)));
 PERFORM public.icase_workflow(b,'checkout',body,gen_random_uuid());
 req:=(public.icase_preorder_create(a,jsonb_build_object('customerId',c,'variantId',v,'expectedPrice',100,'quantity',1),gen_random_uuid())->>'id')::uuid;
 PERFORM public.icase_preorder_lifecycle(a,'advance',jsonb_build_object('id',req,'payment',jsonb_build_object('method','CASH','walletId',cash_a,'amount',50)),gen_random_uuid());

 INSERT INTO "FinancialTransaction"(kind,"receiptId","userId","amountRub",reason) VALUES('EXPENSE',ra,manager,-15,'Комиссия теста');
 INSERT INTO "FinancialTransaction"(kind,"userId","amountRub",reason) VALUES('EXPENSE',manager,-5,'Платёж с привязкой к счёту') RETURNING id INTO tid;
 INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(tid,bank_b,-5,1,-5);
 INSERT INTO "FinancialTransaction"(kind,"userId","amountRub",reason) VALUES('EXPENSE',manager,-7,'Неоднозначный расход') RETURNING id INTO tid;
 INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(tid,bank_a,-3,1,-3),(tid,bank_b,-4,1,-4);

 -- Opening count is not the opening wallet balance; transfers are not receipts.
 INSERT INTO "FinancialTransaction"(kind,"userId","amountRub",reason) VALUES('TRANSFER',manager,0,'Инкассация стенда') RETURNING id INTO tid;
 INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(tid,cash_a,-50,1,-50),(tid,bank_a,50,1,50);

 snapshot:=public.icase_shift_cash_snapshot(a);
 IF snapshot->>'id' IS DISTINCT FROM sh::text OR (snapshot->>'expected')::numeric IS DISTINCT FROM 320::numeric
 OR (snapshot->>'opening')::numeric IS DISTINCT FROM 100::numeric
 THEN RAISE EXCEPTION 'Cash snapshot not reconciled: %',snapshot; END IF;
 body:=jsonb_build_object('id',sh,'counted',315,'expected',320,'reason','Расхождение теста');
 BEGIN
  PERFORM public.icase_shift_close_counted(a,body||'{"expected":200}',gen_random_uuid());
  RAISE EXCEPTION 'Stale bookkeeping snapshot accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_shift_close_counted(a,body-'reason',gen_random_uuid());
  RAISE EXCEPTION 'Variance without reason accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 request_key:=gen_random_uuid();
 r:=public.icase_shift_close_counted(a,body,request_key);
 IF (r->>'difference')::numeric IS DISTINCT FROM -5::numeric OR r<>public.icase_shift_close_counted(a,body,request_key)
  OR (SELECT sum("amountRub") FROM "LedgerEntry" WHERE "walletId"=cash_a) IS DISTINCT FROM 200::numeric
  OR (SELECT count(*) FROM "CashShiftCount" WHERE "shiftId"=sh AND note='Расхождение теста')<>1
 THEN RAISE EXCEPTION 'Counted shift affected ledger or is not replayable'; END IF;
 PERFORM public.icase_workspace_command(b,'shift_close',jsonb_build_object('id',(public.icase_shift_cash_snapshot(b)->>'id')::uuid),gen_random_uuid());

 report_arg:=jsonb_build_object('from',(now() AT TIME ZONE 'Europe/Moscow')::date,'to',(now() AT TIME ZONE 'Europe/Moscow')::date);
 r:=public.icase_management(a,'managementScope');
 IF jsonb_array_length(r)<>2 OR jsonb_array_length(public.icase_management(a,'managementScope','{"excludeQa":false}'))<>3 THEN
  RAISE EXCEPTION 'Scope included another point or hid allowed roles'; END IF;
 BEGIN
  PERFORM public.icase_management(a,'managementPnl',jsonb_build_object('selected',hidden));
  RAISE EXCEPTION 'Cross-point report returned data';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.icase_management(a,'managementPnl',report_arg);
 IF (r->>'revenue')::numeric IS DISTINCT FROM 300::numeric OR (r->>'cost')::numeric IS DISTINCT FROM 100::numeric
 OR (r->>'expenses')::numeric IS DISTINCT FROM 20::numeric OR (r->>'net')::numeric IS DISTINCT FROM 180::numeric
 OR jsonb_array_length(r->'points')<>2 THEN RAISE EXCEPTION 'Incorrect company P&L or duplicate/advance leak: %',r; END IF;
 r:=public.icase_management(a,'managementPnl',report_arg||jsonb_build_object('selected',b));
 IF (r->>'revenue')::numeric IS DISTINCT FROM 100::numeric OR (r->>'net')::numeric IS DISTINCT FROM 55::numeric THEN
  RAISE EXCEPTION 'Point filter applied incorrectly: %',r; END IF;
 r:=public.icase_management(a,'managementPulse');
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(r->'totals') x WHERE x->>'currency'='RUB' AND (x->>'cash')::numeric=440)
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r->'totals') x WHERE x->>'currency'='USD' AND (x->>'noncash')::numeric=10)
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r->'points') x WHERE x->>'id'=a::text AND (x->>'lowStock')::integer=1 AND (x->'lastCount'->>'difference')::numeric=-5)
 THEN RAISE EXCEPTION 'Incorrect pulse or currencies mixed: %',r; END IF;
 r:=public.icase_management(a,'managementCash',report_arg);
 IF r->>'closureCount' IS DISTINCT FROM '2' OR r->>'varianceCount' IS DISTINCT FROM '1' OR r->>'missingCount' IS DISTINCT FROM '1'
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r->'totals') x WHERE x->>'currency'='RUB' AND (x->>'net')::numeric=338)
 THEN RAISE EXCEPTION 'Cash flow confused with P&L, missing status, or count: %',r; END IF;
 r:=public.icase_management(a,'managementGoods',report_arg);
 IF r->>'goodsCount' IS DISTINCT FROM '1' OR (r->'goods'->0->>'profit')::numeric IS DISTINCT FROM 200::numeric
 OR r->'goods'->0->>'class' IS DISTINCT FROM 'A' THEN RAISE EXCEPTION 'ABC was not consolidated: %',r; END IF;
 r:=public.icase_management(a,'managementTeam',report_arg);
 IF r->>'receipts' IS DISTINCT FROM '2' OR r->>'clients' IS DISTINCT FROM '1' OR r->>'repeatCustomers' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'Customers double-counted or advances considered purchases: %',r; END IF;

 -- A sale return reduces revenue and reverses its original inventory cost.
 PERFORM public.icase_workspace_command(a,'shift_open','{"openingCash":345}',gen_random_uuid());
 req:=(SELECT id FROM "ReceiptItem" WHERE "receiptId"=ra AND kind='SALE_ITEM');
 return_case:=(public.icase_retail_return_case_command(a,'start',jsonb_build_object('id',ra,'reason','Возврат теста',
  'lines',jsonb_build_array(jsonb_build_object('id',req,'qty',1)),
  'allocation',jsonb_build_array(jsonb_build_object('walletId',cash_a,'amount',100))),gen_random_uuid())->>'caseId')::uuid;
 proof:=a::text||'/retail-'||return_case::text||'/'||manager::text||'/'||gen_random_uuid()::text||'.png';
 INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('icase-workflow-evidence',proof,manager::text);
 body:=jsonb_build_object('id',ra,'caseId',return_case);
 PERFORM public.icase_retail_return_case_command(a,'attach',body||jsonb_build_object('proofKey',proof),gen_random_uuid());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver,'aal','aal2')::text,true);
 PERFORM public.icase_retail_return_case_command(a,'approve',body||'{"reviewed":true}',gen_random_uuid());
 PERFORM set_config('request.jwt.claims','',true);
 PERFORM public.icase_retail_return_case_command(a,'record',body||jsonb_build_object('paid',jsonb_build_object(cash_a,100),'references','{}'::jsonb,'confirmed',true),gen_random_uuid());
 r:=public.icase_management(a,'managementPnl',report_arg);
 IF (r->>'revenue')::numeric IS DISTINCT FROM 200::numeric OR (r->>'returns')::numeric IS DISTINCT FROM 100::numeric
 OR (r->>'cost')::numeric IS DISTINCT FROM 70::numeric OR (r->>'net')::numeric IS DISTINCT FROM 110::numeric THEN
  RAISE EXCEPTION 'Return did not offset revenue and cost: %',r; END IF;

 PERFORM set_config('request.jwt.claim.sub',clerk::text,true);
 BEGIN
  PERFORM public.icase_management(b,'managementPulse');
  RAISE EXCEPTION 'Cashier reported financial scope';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;

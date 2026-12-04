BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; other uuid; seller uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); client uuid; cash uuid; bank uuid;
 model uuid; product uuid; order_id uuid; case_id uuid; cash_adv uuid; bank_adv uuid; stock_unit uuid; r jsonb; q jsonb; details jsonb;
 request_id uuid; cash_return uuid; bank_return uuid; stocks integer; snapshot numeric; stock_key uuid;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Возврат аванса · зал',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Возврат аванса · другая точка',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(seller,'Кассир'),(manager,'Управляющий');
 INSERT INTO "StoreRole" VALUES(seller,s,'SELLER'),(manager,s,'MANAGER'),(manager,other,'MANAGER');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 INSERT INTO "Customer"(name,phone) VALUES('Покупатель','+79007770000') RETURNING id INTO client;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Касса','KKT_CASH',0) RETURNING id INTO cash;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Эквайринг','ACQUIRING',0) RETURNING id INTO bank;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Телефон','SERIALIZED') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Телефон',1000) RETURNING id INTO product;
 PERFORM public.icase_workspace_command(s,'shift_open','{"openingCash":0}',gen_random_uuid());
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(
   jsonb_build_object('variantId',product,'qty',1,'unitAmount',500,'currency','RUB','rate',1,'condition','NEW','code','PZR-1'))),gen_random_uuid());
 SELECT "serialId" INTO stock_unit FROM "SerialIdentifier" WHERE value='PZR-1';
 order_id:=(public.icase_preorder_create(s,jsonb_build_object('variantId',product,'customerId',client,'expectedPrice',1000,'quantity',1),gen_random_uuid())->>'id')::uuid;
 PERFORM public.icase_preorder_lifecycle(s,'reserve',jsonb_build_object('id',order_id,'scans',(
   SELECT jsonb_object_agg(l.id,'PZR-1') FROM "OrderLine" l WHERE l."orderId"=order_id)),gen_random_uuid());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 PERFORM public.icase_preorder_lifecycle(s,'advance',jsonb_build_object('id',order_id,'payment',jsonb_build_object('method','CASH','walletId',cash,'amount',300)),gen_random_uuid());
 PERFORM public.icase_preorder_lifecycle(s,'advance',jsonb_build_object('id',order_id,'payment',jsonb_build_object('method','ACQUIRING','walletId',bank,'amount',500)),gen_random_uuid());
 SELECT a.id INTO cash_adv FROM "Advance" a JOIN "PaymentSplit" p ON p.id=a."paymentId" WHERE a."orderId"=order_id AND p.method='CASH';
 SELECT a.id INTO bank_adv FROM "Advance" a JOIN "PaymentSplit" p ON p.id=a."paymentId" WHERE a."orderId"=order_id AND p.method='ACQUIRING';
 r:=public.icase_preorder_advance_refund(s,'start',jsonb_build_object('id',order_id,'reason','Отмена клиента'),gen_random_uuid());
 case_id:=(r->>'caseId')::uuid;
 IF case_id IS NULL OR (public.icase_preorder_cancellation_status(s,order_id)->>'left')::numeric IS DISTINCT FROM 800::numeric
 OR (public.icase_preorder_status(s,order_id)->'held'->>'ready') IS DISTINCT FROM 'false'
 OR public.icase_customer_desk(s,'clientPreorders')->0->>'refundOpen' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'Cancellation did not start or freeze issue'; END IF;

 BEGIN
  PERFORM public.icase_workflow(s,'advance',jsonb_build_object('orderId',order_id,'payment',jsonb_build_object('method','CASH','walletId',cash,'amount',100)),gen_random_uuid());
  RAISE EXCEPTION 'Direct extra advance bypassed freeze' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',jsonb_build_object('customerId',client,'lines',jsonb_build_array(
   jsonb_build_object('kind','PREORDER_COMPLETE','orderId',order_id,'scans',(SELECT jsonb_object_agg(l.id,'PZR-1') FROM "OrderLine" l WHERE l."orderId"=order_id))),
   'payments',jsonb_build_array(jsonb_build_object('method','CASH','walletId',cash,'amount',200))),gen_random_uuid());
  RAISE EXCEPTION 'Direct checkout bypassed refund case' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF (SELECT count(*) FROM "Advance" WHERE "orderId"=order_id)<>2 THEN RAISE EXCEPTION 'Rejected advance persisted'; END IF;

 INSERT INTO "WorkflowEvidence"("storeId","customerId",kind,"objectKey")
 VALUES(s,client,'return_statement','fixture/preorder-return') RETURNING id INTO stock_key;
 q:=jsonb_build_object('id',order_id,'caseId',case_id,'advanceId',cash_adv,'statementId',stock_key,'confirm',true);
 BEGIN
  PERFORM public.icase_preorder_advance_refund(s,'record',q,gen_random_uuid());
  RAISE EXCEPTION 'Cash refund posted without separate approval' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal1')::text,true);
 BEGIN
  PERFORM public.icase_preorder_advance_refund(s,'approve',q,gen_random_uuid());
  RAISE EXCEPTION 'Manager approved without MFA';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 PERFORM public.icase_preorder_advance_refund(s,'approve',q,gen_random_uuid());
 BEGIN
  PERFORM public.icase_preorder_advance_refund(s,'record',q,gen_random_uuid());
  RAISE EXCEPTION 'Manager used own cash approval' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_preorder_cancellation_status(other,order_id);
  RAISE EXCEPTION 'Cross-point refund read succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',seller,'aal','aal1')::text,true);
 request_id:=gen_random_uuid();r:=public.icase_preorder_advance_refund(s,'record',q,request_id);cash_return:=(r->>'receiptId')::uuid;
 IF r->>'state' IS DISTINCT FROM 'OPEN' OR (r->>'left')::numeric IS DISTINCT FROM 500::numeric OR cash_return IS NULL
 OR r<>public.icase_preorder_advance_refund(s,'record',q,request_id)
 OR NOT EXISTS(SELECT FROM "SerialReservation" WHERE "orderId"=order_id)
 THEN RAISE EXCEPTION 'Partial recording or cash replay failed'; END IF;
 q:=jsonb_build_object('id',order_id,'caseId',case_id,'advanceId',bank_adv,'reference','BANK-REF-001','confirm',true);
 BEGIN
  PERFORM public.icase_preorder_advance_refund(s,'record',q,gen_random_uuid());
  RAISE EXCEPTION 'Cashier recorded bank refund without manager permission';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',manager,'aal','aal2')::text,true);
 BEGIN
  PERFORM public.icase_preorder_advance_refund(s,'abort',jsonb_build_object('id',order_id,'caseId',case_id,'reason','Не было выплат','noPaymentMade',true),gen_random_uuid());
  RAISE EXCEPTION 'Partly paid case was aborted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 SELECT count(*) INTO stocks FROM "StockMovement";
 request_id:=gen_random_uuid();r:=public.icase_preorder_advance_refund(s,'record',q,request_id);bank_return:=(r->>'receiptId')::uuid;
 IF r->>'state' IS DISTINCT FROM 'COMPLETED' OR bank_return IS NULL OR r<>public.icase_preorder_advance_refund(s,'record',q,request_id)
 OR (SELECT x.state FROM "CustomerOrder" x WHERE x.id=order_id) IS DISTINCT FROM 'CANCELLED'::"OrderState"
 OR EXISTS(SELECT FROM "SerialReservation" WHERE "orderId"=order_id)
 OR NOT EXISTS(SELECT FROM "ProductSerialItem" WHERE id=stock_unit AND state='IN_STOCK_NEW' AND "warehouseId"=wf_wh(s,'SHOWROOM'))
 OR (SELECT count(*) FROM "StockMovement")<>stocks
 THEN RAISE EXCEPTION 'Could not reconcile last refund and release stock'; END IF;
 IF (SELECT sum("amountRub") FROM "LedgerEntry" WHERE "walletId"=cash) IS DISTINCT FROM 0::numeric
 OR (SELECT sum("amountRub") FROM "LedgerEntry" WHERE "walletId"=bank) IS DISTINCT FROM 0::numeric
 OR (SELECT count(*) FROM "Receipt" WHERE id IN (cash_return,bank_return) AND kind='RETURN' AND state='POSTED' AND "reversesId" IS NOT NULL)<>2
 OR (SELECT count(*) FROM "FinancialTransaction" WHERE "receiptId" IN (cash_return,bank_return) AND kind='PREPAYMENT' AND "reversesId" IS NOT NULL)<>2
 OR EXISTS(SELECT FROM "ReceiptItem" WHERE "receiptId" IN (cash_return,bank_return) AND kind<>'PREPAYMENT')
 THEN RAISE EXCEPTION 'Refund did not reverse the actual advance accounts'; END IF;
 details:=public.icase_preorder_cancellation_status(s,order_id);
 IF details->>'state' IS DISTINCT FROM 'COMPLETED' OR jsonb_array_length(details->'rows')<>2 OR (details->>'left')::numeric<>0
 THEN RAISE EXCEPTION 'Refund documents missing from history'; END IF;
 details:=wf_ui_finance(s,'{"excludeQa":false}');
 IF (details->>'revenue')::numeric IS DISTINCT FROM 0::numeric OR (details->>'returns')::numeric IS DISTINCT FROM 0::numeric
 THEN RAISE EXCEPTION 'Advance reversal was counted as negative merchandise revenue'; END IF;
END $$;
ROLLBACK;

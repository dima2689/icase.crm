BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.cash_case_denied(s uuid,action text,p jsonb,expected text,req uuid DEFAULT gen_random_uuid()) RETURNS void LANGUAGE plpgsql
AS $$
BEGIN
 BEGIN
  PERFORM public.icase_retail_return_case_command(s,action,p,req);
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE expected THEN RAISE; END IF;
  RETURN;
 END;
 RAISE EXCEPTION 'Ожидалась блокировка % / %',action,expected;
END $$;
CREATE FUNCTION pg_temp.login(u uuid,level text DEFAULT 'aal1') RETURNS void LANGUAGE sql
AS $$ SELECT set_config('request.jwt.claims',jsonb_build_object('sub',u,'aal',level)::text,true)::text; $$;

DO $$
DECLARE s uuid; neighbor uuid; cashier uuid:=gen_random_uuid(); cashier2 uuid:=gen_random_uuid(); approver uuid:=gen_random_uuid(); alien uuid:=gen_random_uuid();
 t uuid; line uuid; t2 uuid; l2 uuid; v uuid; m uuid; cash uuid; bank uuid; outsider uuid; sbp uuid; c uuid; shift uuid; path text;
 start_body jsonb; case_body jsonb; actual jsonb; sale_line jsonb; out jsonb; status jsonb; retry uuid:=gen_random_uuid(); rf uuid;
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Точка смешанных возвратов',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Соседняя точка возвратов',true) RETURNING id INTO neighbor;
 INSERT INTO "User"(id,name) VALUES(cashier,'Кассир'),(cashier2,'Сменщик'),(approver,'Управляющий'),(alien,'Другая точка');
 INSERT INTO "StoreRole" VALUES(cashier,s,'SELLER'),(cashier2,s,'SELLER'),(approver,s,'MANAGER'),(alien,neighbor,'OWNER');
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,cashier) RETURNING id INTO shift;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Наличные','KKT_CASH') RETURNING id INTO cash;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Терминал','ACQUIRING') RETURNING id INTO bank;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'СБП','SBP') RETURNING id INTO sbp;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Чужой счёт','ACQUIRING') RETURNING id INTO outsider;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар смешанного чека','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Аксессуар смешанного чека',100) RETURNING id INTO v;
 PERFORM pg_temp.login(approver);
 PERFORM public.icase_workflow(s,'receive',jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('variantId',v,'qty',8,'unitAmount',25,'currency','RUB','rate',1))),gen_random_uuid());
 sale_line:=jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',2);
 PERFORM pg_temp.login(cashier);
 t:=(public.icase_workflow(s,'checkout',jsonb_build_object('lines',jsonb_build_array(sale_line),'payments',jsonb_build_array(
   jsonb_build_object('method','CASH','walletId',cash,'amount',80),jsonb_build_object('method','ACQUIRING','walletId',bank,'amount',120))),gen_random_uuid())->>'receiptId')::uuid;
 SELECT id INTO STRICT line FROM "ReceiptItem" WHERE "receiptId"=t;
 ASSERT (SELECT "customerId" IS NULL FROM "Receipt" WHERE id=t);
 status:=public.icase_retail_return_case(s,'estimate',jsonb_build_object('id',t,'lines',jsonb_build_array(jsonb_build_object('id',line,'qty',1))));
 ASSERT (status->>'amount')::numeric=100 AND jsonb_array_length(status->'sources')=2;
 start_body:=jsonb_build_object('id',t,'reason','Частичный возврат','lines',jsonb_build_array(jsonb_build_object('id',line,'qty',1)),
  'allocation',jsonb_build_array(jsonb_build_object('walletId',cash,'amount',30),jsonb_build_object('walletId',bank,'amount',70)));
 PERFORM pg_temp.cash_case_denied(s,'start',jsonb_set(start_body,'{allocation,0,amount}','81'),'Сумма выше остатка%');
 PERFORM pg_temp.cash_case_denied(s,'start',jsonb_set(start_body,'{allocation,0,walletId}',to_jsonb(outsider)),'Счёт не относится%');
 PERFORM pg_temp.cash_case_denied(s,'start',jsonb_set(start_body,'{allocation,0,amount}','25'),'Суммы по счетам%');
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',jsonb_build_object('refundReceiptId',t,'reason','Попытка обойти заявку',
   'lines',jsonb_build_array(jsonb_build_object('kind','REFUND','originalLineId',line,'qty',1)),
   'payments',jsonb_build_array(jsonb_build_object('method','ACQUIRING','walletId',bank,'amount',-100))),gen_random_uuid());
  RAISE EXCEPTION 'Прямой возврат прошёл' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Откройте заявку%' THEN RAISE; END IF; END;

 c:=(public.icase_retail_return_case_command(s,'start',start_body,gen_random_uuid())->>'caseId')::uuid;
 PERFORM pg_temp.cash_case_denied(s,'start',start_body,'По этому чеку%');
 case_body:=jsonb_build_object('id',t,'caseId',c);
 actual:=case_body||jsonb_build_object('paid',jsonb_build_object(cash,30,bank,70),'references',jsonb_build_object(bank,'MIXED-001'),'confirmed',true);
 PERFORM pg_temp.cash_case_denied(s,'record',actual,'Требуется действующее согласование%');
 PERFORM pg_temp.cash_case_denied(s,'approve',case_body||'{"reviewed":true}','Нужен другой управляющий%');
 path:=s::text||'/retail-'||c::text||'/'||cashier::text||'/'||gen_random_uuid()::text||'.jpg';
 ASSERT public.icase_retail_proof_allowed(path,true) AND NOT public.icase_retail_proof_allowed(path,false);
 PERFORM pg_temp.cash_case_denied(s,'attach',case_body||jsonb_build_object('proofKey',path),'Загрузка заявления не подтверждена');
 INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('icase-workflow-evidence',path,cashier::text);
 PERFORM public.icase_retail_return_case_command(s,'attach',case_body||jsonb_build_object('proofKey',path),gen_random_uuid());
 ASSERT NOT public.icase_retail_proof_allowed(path,true) AND NOT public.icase_retail_proof_allowed(path,false);
 PERFORM pg_temp.login(cashier2);
 ASSERT (public.icase_retail_return_case(s,'detail',jsonb_build_object('id',t))->>'blocked')::boolean;
 PERFORM pg_temp.cash_case_denied(s,'record',actual,'Выплату отражает автор заявки');
 PERFORM pg_temp.login(alien,'aal2');
 ASSERT public.icase_retail_return_case(neighbor,'detail',jsonb_build_object('id',t)) IS NULL;
 ASSERT NOT public.icase_retail_proof_allowed(path,false);
 PERFORM pg_temp.cash_case_denied(neighbor,'cancel',case_body,'Чек не подходит%');
 PERFORM pg_temp.login(approver);
 ASSERT public.icase_retail_proof_allowed(path,false);
 PERFORM pg_temp.cash_case_denied(s,'approve',case_body||'{"reviewed":true}','Нужен другой управляющий%');
 PERFORM pg_temp.login(approver,'aal2');
 PERFORM pg_temp.cash_case_denied(s,'approve',case_body,'Проверьте приложенное заявление%');
 PERFORM public.icase_retail_return_case_command(s,'approve',case_body||'{"reviewed":true}',gen_random_uuid());
 PERFORM pg_temp.cash_case_denied(s,'record',actual,'Выплату отражает автор заявки');
 PERFORM pg_temp.login(cashier);
 PERFORM pg_temp.cash_case_denied(s,'record',actual||jsonb_build_object('paid',jsonb_build_object(cash,31,bank,69)),'Фактическая сумма не совпадает%');
 PERFORM pg_temp.cash_case_denied(s,'record',actual||'{"references":{}}','Укажите номера всех безналичных операций');
 UPDATE "RetailReturnCase" SET "approvedUntil"=clock_timestamp()-interval '1 minute' WHERE id=c;
 PERFORM pg_temp.cash_case_denied(s,'record',actual,'Требуется действующее согласование%');
 PERFORM pg_temp.login(approver,'aal2');
 PERFORM public.icase_retail_return_case_command(s,'approve',case_body||'{"reviewed":true}',gen_random_uuid());
 PERFORM pg_temp.login(cashier);
 out:=public.icase_retail_return_case_command(s,'record',actual,retry);
 ASSERT out->>'state'='POSTED' AND (out->>'totalRub')::numeric=-100;
 ASSERT out=public.icase_retail_return_case_command(s,'record',actual,retry);
 PERFORM pg_temp.cash_case_denied(s,'record',actual||'{"confirmed":false}','Ключ занят другой операцией',retry);
 rf:=(out->>'receiptId')::uuid;
 ASSERT (SELECT count(*)=1 FROM "Receipt" WHERE "reversesId"=t);
 ASSERT (SELECT sum("amountRub")=-30 FROM "PaymentSplit" WHERE "receiptId"=rf AND "walletId"=cash);
 ASSERT (SELECT sum("amountRub")=-70 FROM "PaymentSplit" WHERE "receiptId"=rf AND "walletId"=bank);
 ASSERT (SELECT sum(remaining)=7 FROM "BatchStock" WHERE "variantId"=v);
 ASSERT (SELECT count(*)=1 FROM "AuditLog" WHERE "entityId"=c::text AND action='RETAIL_CASE_RECORD');
 status:=public.icase_retail_return_case(s,'detail',jsonb_build_object('id',t));
 ASSERT jsonb_array_length(status->'returns')=1 AND (status->'lines'->0->>'available')::numeric=1;

 -- The remaining amount can only be taken from the original per-wallet capacities.
 start_body:=start_body||jsonb_build_object('allocation',jsonb_build_array(
   jsonb_build_object('walletId',cash,'amount',49),jsonb_build_object('walletId',bank,'amount',51)));
 PERFORM pg_temp.cash_case_denied(s,'start',start_body,'Сумма выше остатка%');

 -- A mixed noncash receipt uses the same allocation and no cash approval.
 PERFORM pg_temp.login(approver);
 t2:=(public.icase_workflow(s,'checkout',jsonb_build_object('lines',jsonb_build_array(sale_line||'{"qty":1}'),'payments',jsonb_build_array(
   jsonb_build_object('method','ACQUIRING','walletId',bank,'amount',40),jsonb_build_object('method','SBP','walletId',sbp,'amount',60))),gen_random_uuid())->>'receiptId')::uuid;
 SELECT id INTO STRICT l2 FROM "ReceiptItem" WHERE "receiptId"=t2;
 start_body:=jsonb_build_object('id',t2,'reason','Две безналичные операции','lines',jsonb_build_array(jsonb_build_object('id',l2,'qty',1)),
   'allocation',jsonb_build_array(jsonb_build_object('walletId',bank,'amount',40),jsonb_build_object('walletId',sbp,'amount',60)));
 PERFORM pg_temp.login(cashier);
 PERFORM pg_temp.cash_case_denied(s,'start',start_body,'Возврат без наличных%');
 PERFORM pg_temp.login(approver);
 c:=(public.icase_retail_return_case_command(s,'start',start_body,gen_random_uuid())->>'caseId')::uuid;
 case_body:=jsonb_build_object('id',t2,'caseId',c);
 PERFORM pg_temp.cash_case_denied(s,'cancel',case_body||'{"noPaymentMade":true,"reason":"Тест"}','Заявку закрывает управляющий%');
 PERFORM pg_temp.login(approver,'aal2');
 PERFORM pg_temp.cash_case_denied(s,'cancel',case_body||'{"noPaymentMade":false,"reason":"Тест"}','Укажите причину и подтвердите%');
 ASSERT public.icase_retail_return_case_command(s,'cancel',case_body||'{"noPaymentMade":true,"reason":"Изменена заявка"}',gen_random_uuid())->>'state'='CANCELLED';
 ASSERT NOT EXISTS(SELECT FROM "Receipt" WHERE "reversesId"=t2);
 c:=(public.icase_retail_return_case_command(s,'start',start_body,gen_random_uuid())->>'caseId')::uuid;
 case_body:=jsonb_build_object('id',t2,'caseId',c);
 actual:=case_body||jsonb_build_object('paid',jsonb_build_object(bank,40,sbp,60),'references',jsonb_build_object(bank,' mixed-001 ',sbp,'SBP-001'),'confirmed',true);
 PERFORM pg_temp.cash_case_denied(s,'record',actual,'Этот номер безналичного возврата уже учтён');
 actual:=actual||jsonb_build_object('references',jsonb_build_object(bank,'MIXED-002',sbp,'SBP-001'));
 ASSERT (public.icase_retail_return_case_command(s,'record',actual,gen_random_uuid())->>'totalRub')::numeric=-100;
 ASSERT (SELECT count(*)=2 FROM "Receipt" WHERE "reversesId" IN (t,t2));
END $$;
ROLLBACK;

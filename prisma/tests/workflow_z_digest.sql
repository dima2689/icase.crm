BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
DO $test$
DECLARE a uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); q uuid:=gen_random_uuid(); inactive uuid:=gen_random_uuid();
 sh uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); demo uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); j jsonb;
BEGIN
 INSERT INTO "User"(id,name) VALUES(a,'Z test');
 INSERT INTO "Store"(id,name,"workflowUiEnabled","isTest") VALUES(p,'Z отчёт стенда',true,false),
   (q,'QA-Z исключён',true,true),(inactive,'Z без пилота',false,false);
 INSERT INTO "CashShift"(id,"storeId","openedBy","openedAt","closedAt","closedBy") VALUES
   (sh,p,a,'2026-12-01 09:00+03',NULL,NULL),
   (gen_random_uuid(),q,a,'2026-12-01 09:00+03','2026-12-01 21:00+03',a),
   (gen_random_uuid(),inactive,a,'2026-12-01 09:00+03','2026-12-01 21:00+03',a);
 IF wf_z_digest('2026-12-01','2026-12-01 21:16+03') <> '[]' THEN RAISE EXCEPTION 'открытую смену нельзя включать в Z'; END IF;
 INSERT INTO "Wallet"(id,"storeId",name,kind) VALUES(w,p,'Касса теста','KKT_CASH');
 INSERT INTO "Receipt"(id,"storeId","shiftId",number,"cashierId",kind,total,"requestKey","requestHash","createdAt") VALUES
   (c,p,sh,'Z-1',a,'CHECKOUT',100,gen_random_uuid(),'z1','2026-12-01 20:00+03'),
   (demo,p,sh,'Z-2',a,'CHECKOUT',1000,gen_random_uuid(),'z2','2026-12-01 20:05+03');
 INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId",quantity,"unitPriceRub","netRub","costRub") VALUES
  (c,1,'SALE_ITEM','Аксессуар',a,1,100,100,40),(demo,1,'SALE_ITEM','QA-аксессуар',a,1,1000,1000,100);
 INSERT INTO "PaymentSplit"("receiptId",method,"walletId","amountRub") VALUES(c,'CASH',w,100),(demo,'CASH',w,1000);
 UPDATE "Receipt" SET state='POSTED' WHERE id IN(c,demo);
 UPDATE "CashShift" SET "closedAt"='2026-12-01 21:20+03',"closedBy"=a WHERE id=sh;
 IF wf_z_digest('2026-12-01','2026-12-01 21:19+03') <> '[]' THEN RAISE EXCEPTION 'нельзя читать результат незакрытой смены'; END IF;
 j:=wf_z_digest('2026-12-01','2026-12-01 21:20+03');
 IF jsonb_array_length(j)<>1 OR NOT (j->0 @> jsonb_build_object('storeId',p,'revenueRub',100,'grossRub',60,
     'cashMovementRub',100,'cardMovementRub',0,'sbpMovementRub',0,'receiptsExcludedFromPayments',1)) THEN
  RAISE EXCEPTION 'неверный отчёт: %',j;
 END IF;
 IF has_function_privilege('authenticated','public.bot_workflow_z_digest(date)','EXECUTE')
    OR has_function_privilege('anon','public.bot_workflow_z_digest(date)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.bot_workflow_z_digest(date)','EXECUTE') THEN
   RAISE EXCEPTION 'неверные права на Z отчёт';
 END IF;
END
$test$;
ROLLBACK;

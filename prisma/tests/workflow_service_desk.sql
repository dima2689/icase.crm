BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; other uuid; manager uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid(); another uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid();
 cashier uuid:=gen_random_uuid(); client uuid; model uuid; part uuid; labor uuid; r_id uuid; request_id uuid; contact_id uuid; wallet uuid;
 r jsonb; body jsonb; task_id uuid; req uuid;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Сервис · тест',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Сервис · вторая точка',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(manager,'Управляющий'),(tech,'Мастер'),(another,'Другой мастер'),(worker,'Товаровед'),(cashier,'Кассир');
 INSERT INTO "StoreRole" VALUES(manager,s,'MANAGER'),(manager,other,'MANAGER'),(tech,s,'MASTER'),(another,s,'MASTER'),(worker,s,'STOREKEEPER'),(cashier,s,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 INSERT INTO "Customer"(name,phone) VALUES('Клиент сервиса','+79001234577') RETURNING id INTO client;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Запчасть','BATCH_FIFO') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model,'Разъём',350) RETURNING id INTO part;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Работа','SERVICE') RETURNING id INTO model;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice","laborCostRub") VALUES(model,'Установка разъёма',500,140) RETURNING id INTO labor;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Касса сервиса','KKT_CASH') RETURNING id INTO wallet;
 PERFORM public.icase_workspace_command(s,'shift_open','{"openingCash":0}',gen_random_uuid());
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(
  jsonb_build_object('variantId',part,'qty',10,'unitAmount',100,'currency','RUB','rate',1))),gen_random_uuid());
 PERFORM set_config('request.jwt.claim.sub',cashier::text,true);
 r:=public.icase_workspace_command(s,'repair_intake',jsonb_build_object('customerId',client,'device','Устройство','problem','Не заряжается','code','SERVICE-123',
  'checklist',jsonb_build_object('condition','Следы использования','kit','Чехол')),gen_random_uuid());
 r_id:=(r->>'repairId')::uuid;
 IF r_id IS NULL OR public.icase_service_desk(s,'serviceStages')->>'ACCEPTED' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Intake not on board'; END IF;
 PERFORM set_config('request.jwt.claim.sub',tech::text,true);
 BEGIN
  PERFORM public.icase_service_command(s,'assign',jsonb_build_object('id',r_id,'masterId',another),gen_random_uuid());
  RAISE EXCEPTION 'Master assigned another person';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.icase_service_command(s,'assign',jsonb_build_object('id',r_id,'masterId',tech),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','ACCEPTED','state','DIAGNOSTICS'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'diagnose',jsonb_build_object('id',r_id,'reason','Неисправен разъём'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','DIAGNOSTICS','state','AWAITING_APPROVAL','estimateRub',1200),gen_random_uuid());
 BEGIN
  PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','AWAITING_APPROVAL','state','IN_PROGRESS'),gen_random_uuid());
  RAISE EXCEPTION 'Service proceeded without approval' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_service_command(s,'approve',jsonb_build_object('id',r_id,'expected',999,'reason','Звонок'),gen_random_uuid());
  RAISE EXCEPTION 'Wrong quote got approved' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_service_command(s,'approve',jsonb_build_object('id',r_id,'expected',1200,'reason','Согласие по телефону'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','AWAITING_APPROVAL','state','IN_PROGRESS'),gen_random_uuid());
 PERFORM public.icase_service_command(s,'labor',jsonb_build_object('id',r_id,'variantId',labor,'qty',1),gen_random_uuid());
 r:=public.icase_service_desk(s,'serviceRepair',jsonb_build_object('id',r_id));
 IF r->>'masterId' IS DISTINCT FROM tech::text OR r->>'diagnosis' IS DISTINCT FROM 'Неисправен разъём'
 OR r->'checklist'->>'kit' IS DISTINCT FROM 'Чехол' OR r->'lines'->0->>'cost' IS NOT NULL THEN
  RAISE EXCEPTION 'Wrong repair context or cost exposed to master: %',r; END IF;

 request_id:=(public.icase_service_command(s,'request',jsonb_build_object('id',r_id,'variantId',part,'qty',2,'reason','Замена узла'),gen_random_uuid())->>'partRequestId')::uuid;
 IF request_id IS NULL OR (SELECT status FROM "RepairOrder" WHERE id=r_id) IS DISTINCT FROM 'AWAITING_PARTS'::"RepairState"
  THEN RAISE EXCEPTION 'Repair was not awaiting the part'; END IF;
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 SELECT id INTO task_id FROM "WorkflowTask" WHERE "storeId"=s AND key='service-part-'||request_id;
 IF task_id IS NULL THEN RAISE EXCEPTION 'Missing supply task'; END IF;
 BEGIN
  PERFORM public.icase_workspace_command(s,'task_close',jsonb_build_object('id',task_id),gen_random_uuid());
  RAISE EXCEPTION 'Request task closed without disposition' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 IF public.icase_service_desk(other,'servicePartQueue')<>'[]' THEN RAISE EXCEPTION 'Stock requests crossed locations'; END IF;
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','AWAITING_PARTS','state','IN_PROGRESS'),gen_random_uuid());
 BEGIN
  PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','IN_PROGRESS','state','READY_FOR_PICKUP'),gen_random_uuid());
  RAISE EXCEPTION 'Repair became ready with open parts' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','IN_PROGRESS','state','AWAITING_PARTS'),gen_random_uuid());

 PERFORM set_config('request.jwt.claim.sub',worker::text,true);
 r:=public.icase_service_desk(s,'servicePartQueue');
 IF (r->0->>'available')::numeric IS DISTINCT FROM 0::numeric OR r->0->>'id' IS DISTINCT FROM request_id::text OR r->0 ? 'customer'
  THEN RAISE EXCEPTION 'Part queue exposed private fields or showroom quantities'; END IF;
 BEGIN
  PERFORM public.icase_service_desk(s,'serviceRepair',jsonb_build_object('id',r_id));RAISE EXCEPTION 'Warehouse role accessed repair PII';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.icase_workspace(s,'tasks')) x WHERE x->>'id'=task_id::text) THEN
  RAISE EXCEPTION 'Warehouse request did not appear in tasks'; END IF;
 body:=jsonb_build_object('partRequestId',request_id,'qty',1);
 BEGIN
  PERFORM public.icase_service_command(s,'issue',body,gen_random_uuid());
  RAISE EXCEPTION 'Showroom stock consumed by service' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('destination','SERVICE_PARTS','lines',jsonb_build_array(
  jsonb_build_object('variantId',part,'qty',2,'unitAmount',130,'currency','RUB','rate',1))),gen_random_uuid());
 req:=gen_random_uuid();r:=public.icase_service_command(s,'issue',body,req);
 IF r->>'documentId' IS NULL OR r<>public.icase_service_command(s,'issue',body,req)
 OR (public.icase_service_desk(s,'servicePartQueue')->0->>'remaining')::numeric IS DISTINCT FROM 1::numeric
 THEN RAISE EXCEPTION 'Part issue or retry not reconciled'; END IF;
 PERFORM public.icase_service_command(s,'issue',body,gen_random_uuid());
 IF public.icase_service_desk(s,'servicePartQueue')<>'[]' OR (SELECT status FROM "RepairOrder" WHERE id=r_id) IS DISTINCT FROM 'IN_PROGRESS'::"RepairState"
 OR NOT EXISTS(SELECT FROM "WorkflowTask" WHERE id=task_id AND "closedAt" IS NOT NULL)
 OR (SELECT sum(remaining) FROM "BatchStock" WHERE "variantId"=part AND "warehouseId"=wf_wh(s,'SHOWROOM'))<>10
 THEN RAISE EXCEPTION 'Repair did not resume or showroom inventory changed'; END IF;

 PERFORM set_config('request.jwt.claim.sub',tech::text,true);
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','IN_PROGRESS','state','READY_FOR_PICKUP'),gen_random_uuid());
 SELECT id INTO contact_id FROM "WorkflowTask" WHERE "storeId"=s AND key='call-'||r_id;
 PERFORM set_config('request.jwt.claim.sub',cashier::text,true);
 PERFORM public.icase_service_command(s,'contact',jsonb_build_object('id',r_id,'outcome','NO_ANSWER','reason','Повторить позже'),gen_random_uuid());
 IF NOT EXISTS(SELECT FROM "WorkflowTask" WHERE id=contact_id AND "closedAt" IS NULL) THEN RAISE EXCEPTION 'Failed call closed the task'; END IF;
 PERFORM public.icase_service_command(s,'contact',jsonb_build_object('id',r_id,'outcome','REACHED','reason','Придёт вечером'),gen_random_uuid());
 IF NOT EXISTS(SELECT FROM "WorkflowTask" WHERE id=contact_id AND "closedAt" IS NOT NULL) THEN RAISE EXCEPTION 'Successful call did not close the task'; END IF;
 r:=public.icase_workflow(s,'checkout',jsonb_build_object('customerId',client,'lines',jsonb_build_array(
  jsonb_build_object('kind','REPAIR_PAYOUT','repairId',r_id)),'payments',jsonb_build_array(jsonb_build_object('method','CASH','amount',1200,'walletId',wallet))),gen_random_uuid());
 IF (r->>'totalRub')::numeric IS DISTINCT FROM 1200::numeric OR (SELECT status FROM "RepairOrder" WHERE id=r_id) IS DISTINCT FROM 'DELIVERED'::"RepairState"
 OR (SELECT "costRub" FROM "ReceiptItem" WHERE "receiptId"=(r->>'receiptId')::uuid) IS DISTINCT FROM 400::numeric
  THEN RAISE EXCEPTION 'Pickup did not include correct charges and parts costs'; END IF;
 PERFORM set_config('request.jwt.claim.sub',tech::text,true);
 INSERT INTO "RepairOrder"(number,"storeId","customerId",device,problem,status)
  VALUES('Р-ЦЕНА-РАБОТ',s,client,'Телефон','Мелкий ремонт','IN_PROGRESS') RETURNING id INTO r_id;
 PERFORM public.icase_service_command(s,'labor',jsonb_build_object('id',r_id,'variantId',labor,'qty',1),gen_random_uuid());
 PERFORM public.icase_service_command(s,'status',jsonb_build_object('id',r_id,'expected','IN_PROGRESS','state','READY_FOR_PICKUP'),gen_random_uuid());
 PERFORM set_config('request.jwt.claim.sub',cashier::text,true);
 IF (public.icase_workflow(s,'lookup','{"query":"Р-ЦЕНА-РАБОТ"}')->'result'->>'dueRub')::numeric IS DISTINCT FROM 500::numeric THEN
  RAISE EXCEPTION 'POS showed zero for billable labor with no quote';
 END IF;
END $$;
ROLLBACK;

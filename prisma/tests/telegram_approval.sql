BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
DO $test$
DECLARE s uuid:=gen_random_uuid(); cashier uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
 m uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); denial uuid:=gen_random_uuid();
 line jsonb; token uuid; result jsonb;
BEGIN
 INSERT INTO "Store"(id,name,"workflowUiEnabled") VALUES(s,'Точка теста согласований',true);
 INSERT INTO "User"(id,name) VALUES(cashier,'Кассир'),(manager,'Управляющий'),(other,'Другой сотрудник');
 INSERT INTO "StoreRole" VALUES(cashier,s,'SELLER'),(manager,s,'MANAGER'),(other,s,'SELLER');
 INSERT INTO "TelegramApprover"("userId","telegramUserId") VALUES(manager,'1234');
 INSERT INTO "ProductModel"(id,name,tracking) VALUES(m,'Модель','BATCH_FIFO');
 INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES(v,m,'Товар',100);
 line:=jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',1,'discountRub',20,'expectedPriceRub',100);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',cashier)::text,true);
 IF public.icase_request_telegram_discount(s,manager,req,line) IS DISTINCT FROM req THEN RAISE EXCEPTION 'Нет заявки'; END IF;
 IF public.icase_request_telegram_discount(s,manager,req,line) IS DISTINCT FROM req THEN RAISE EXCEPTION 'Повтор заявки'; END IF;
 IF public.bot_workflow_approval_decide(req,'777',true) <> 'unavailable' THEN RAISE EXCEPTION 'Принята чужая кнопка'; END IF;
 IF public.bot_workflow_approval_decide(req,'1234',true) <> 'approved' THEN RAISE EXCEPTION 'Нет подтверждения'; END IF;
 IF public.bot_workflow_approval_decide(req,'1234',true) <> 'already_decided' THEN RAISE EXCEPTION 'Повтор решения'; END IF;
 result:=public.icase_telegram_approval_status(req);
 token:=(result->>'approvalId')::uuid;
 IF token IS NULL OR result->>'status'<>'APPROVED' THEN RAISE EXCEPTION 'Токен не выдан'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other)::text,true);
 IF public.icase_telegram_approval_status(req) IS NOT NULL THEN RAISE EXCEPTION 'Чужая заявка доступна'; END IF;
 BEGIN
  PERFORM wf_approval(s,'DISCOUNT',line||jsonb_build_object('customerId',null,'approvalId',token));
  RAISE EXCEPTION 'Чужой токен сработал';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> 'Требуется действующее согласование для этой операции' THEN RAISE; END IF;
 END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',cashier)::text,true);
 BEGIN
  PERFORM wf_approval(s,'DISCOUNT',line||jsonb_build_object('customerId',null,'approvalId',token,'discountRub',40));
  RAISE EXCEPTION 'Можно увеличить скидку после согласования';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> 'Требуется действующее согласование для этой операции' THEN RAISE; END IF;
 END;
 PERFORM wf_approval(s,'DISCOUNT',line||jsonb_build_object('customerId',null,'approvalId',token));
 result:=public.icase_telegram_approval_status(req);
 IF result->>'status'<>'EXPIRED' OR result->>'approvalId' IS NOT NULL THEN RAISE EXCEPTION 'Использованный токен доступен'; END IF;
 PERFORM public.icase_request_telegram_discount(s,manager,denial,line);
 IF public.bot_workflow_approval_decide(denial,'1234',false)<>'rejected' THEN RAISE EXCEPTION 'Нет отказа'; END IF;
 IF public.icase_telegram_approval_status(denial)->>'status'<>'REJECTED' THEN RAISE EXCEPTION 'Кассир не видит отказ'; END IF;
 IF has_function_privilege('authenticated','public.bot_workflow_approval_decide(uuid,text,boolean)','EXECUTE') THEN
  RAISE EXCEPTION 'Кассир может сам принять ответ Telegram';
 END IF;
END
$test$;
ROLLBACK;

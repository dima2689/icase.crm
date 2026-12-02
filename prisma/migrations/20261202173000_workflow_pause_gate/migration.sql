BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

-- Hold the point flag for the transaction on both authenticated command paths.
-- Requests committed before the pause can still be replayed by their own actor.
CREATE OR REPLACE FUNCTION public.icase_workflow(p_store uuid,p_action text,p jsonb,p_request uuid DEFAULT null) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE writable boolean; actor uuid:=wf_actor(); prior "WorkflowRequest"; result jsonb; approval uuid; fingerprint text:=wf_digest(p);
BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' THEN RAISE EXCEPTION 'Ожидается объект операции'; END IF;
 IF NOT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active JOIN "Store" s ON s.id=sr."storeId" AND s.active
  JOIN "RolePermission" rp ON rp.role=sr.role AND rp.permission=p_action WHERE sr."storeId"=p_store AND sr."userId"=actor) THEN RAISE EXCEPTION 'Нет доступа к операции на этой точке' USING ERRCODE='42501'; END IF;
 IF jsonb_path_exists(p, '$.** ? (@ == "NaN" || @ == "Infinity" || @ == "-Infinity")') THEN RAISE EXCEPTION 'Ожидается конечное числовое значение'; END IF;
 IF p_action='lookup' THEN RETURN wf_lookup(p_store,p); END IF;
 IF p_request IS NULL THEN RAISE EXCEPTION 'Передайте уникальный ключ запроса'; END IF;
 SELECT (s."workflowUiEnabled" OR s."isTest") INTO writable FROM "Store" s WHERE s.id=p_store AND s.active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>p_action OR prior.digest<>fingerprint THEN RAISE EXCEPTION 'Ключ запроса уже привязан к другой операции'; END IF;
  RETURN prior.result;
 END IF;
 IF writable IS DISTINCT FROM true THEN RAISE EXCEPTION 'Рабочая точка ещё не переведена на новый учёт' USING ERRCODE='42501'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 CASE p_action
 WHEN 'checkout' THEN result:=wf_checkout(p_store,p_request,p);
 WHEN 'receive' THEN result:=wf_receive(p_store,p);
 WHEN 'transfer_dispatch' THEN result:=wf_transfer(p_store,p,false);
 WHEN 'transfer_receive' THEN result:=wf_transfer(p_store,p,true);
 WHEN 'reserve' THEN IF p?'orderLineId' THEN result:=wf_reserve_quantity(p_store,p); ELSE result:=wf_reserve(p_store,p); END IF;
 WHEN 'advance' THEN result:=wf_advance(p_store,p_request,p);
 WHEN 'repair_intake' THEN result:=wf_intake(p_store,p);
 WHEN 'repair' THEN result:=wf_repair(p_store,p);
 WHEN 'serial' THEN result:=wf_serial(p_store,p);
 WHEN 'open_box' THEN result:=wf_serial(p_store,p||'{"state":"OPEN_BOX"}');
 WHEN 'evidence' THEN result:=wf_register_evidence(p_store,p);
 WHEN 'encash_offer' THEN result:=wf_encash(p_store,p,false);
 WHEN 'encash_confirm' THEN result:=wf_encash(p_store,p,true);
 WHEN 'spoil' THEN result:=wf_spoil(p_store,p);
 WHEN 'maintenance' THEN result:=wf_maintenance(p_store);
 WHEN 'approve' THEN
  IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2' THEN RAISE EXCEPTION 'Для согласования нужен второй фактор'; END IF;
  IF coalesce(p->>'purpose','') NOT IN ('CASH_REFUND','BONUS_REVIEW','DISCOUNT','TRADE_IN_OVERRIDE') OR jsonb_typeof(p->'payload') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Некорректный предмет согласования'; END IF;
  INSERT INTO "WorkflowApproval"("storeId","approvedBy",purpose,digest,"expiresAt") VALUES(p_store,actor,p->>'purpose',wf_digest(p->'payload'),clock_timestamp()+interval '10 minutes') RETURNING id INTO approval;
  result:=jsonb_build_object('approvalId',approval);
 ELSE RAISE EXCEPTION 'Неизвестная операция';
 END CASE;
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,p_action,fingerprint,result);
 PERFORM wf_audit(p_store,'WorkflowRequest',p_request,upper(p_action),null,null,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.icase_workspace_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); id uuid; required_roles "Role"[]; prior "WorkflowRequest"; result jsonb; code text; method "Tracking"; is_manager boolean; is_stock boolean; queued boolean; body jsonb; fingerprint text:=wf_digest(p);
BEGIN
 PERFORM 1 FROM "Store" st WHERE st.id=p_store AND st.active AND ("workflowUiEnabled" OR "isTest") FOR SHARE;
 IF NOT FOUND THEN
  -- A response may have been lost just before the pilot was paused. Replay only the same actor's committed result.
  SELECT r.result INTO result FROM "WorkflowRequest" r JOIN "Store" st ON st.id=r."storeId" AND st.active
   JOIN "User" u ON u.id=r."userId" AND u.active WHERE r.id=p_request AND r."userId"=actor AND r."storeId"=p_store
   AND r.action=p_action AND r.digest=fingerprint AND EXISTS(SELECT FROM "StoreRole" sr WHERE sr."userId"=actor AND sr."storeId"=p_store);
  IF FOUND THEN RETURN result; END IF;
  RAISE EXCEPTION 'Рабочая точка ещё не переведена на новый учёт' USING ERRCODE='42501';
 END IF;
 IF p_action NOT IN ('shift_open','shift_close','customer_create','variant_create','stocktake','write_off','seller_receive','approve_variant','task_close','set_price','receive') THEN RETURN public.icase_workflow(p_store,p_action,p,p_request); END IF;
 required_roles:=CASE WHEN p_action='task_close' THEN ARRAY['OWNER','MANAGER','SELLER','MASTER','STOREKEEPER']::"Role"[] WHEN p_action IN ('approve_variant','set_price')  THEN ARRAY['OWNER','MANAGER']::"Role"[] WHEN p_action='variant_create' THEN ARRAY['OWNER','MANAGER','STOREKEEPER','SELLER']::"Role"[] WHEN p_action IN ('stocktake','write_off','receive') THEN ARRAY['OWNER','MANAGER','STOREKEEPER']::"Role"[] WHEN p_action='customer_create' THEN ARRAY['OWNER','MANAGER','SELLER','MASTER']::"Role"[] ELSE ARRAY['OWNER','MANAGER','SELLER']::"Role"[] END;
 IF NOT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active WHERE u.id=actor AND sr."storeId"=p_store AND sr.role=ANY(required_roles)) THEN RAISE EXCEPTION 'Нет доступа к операции' USING ERRCODE='42501'; END IF;
 SELECT bool_or(sr.role IN ('OWNER','MANAGER')),bool_or(sr.role IN ('OWNER','MANAGER','STOREKEEPER'))
  INTO is_manager,is_stock FROM "StoreRole" sr WHERE sr."storeId"=p_store AND sr."userId"=actor;
 IF p_action IN ('variant_create','seller_receive') AND NOT is_stock AND NOT coalesce((wf_receiving_policy()->>'sellerReceive')::boolean,false) THEN
  RAISE EXCEPTION 'Приёмка продавцом отключена в настройках' USING ERRCODE='42501';
 END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE "WorkflowRequest".id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>p_action OR prior.digest<>fingerprint THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 CASE p_action
 WHEN 'set_price' THEN
  IF NOT (p ? 'expected') OR NOT (p ? 'price') OR (p->>'price' IS NULL AND NOT p ? 'serialId') OR ((p->>'price')::numeric>='Infinity'::numeric OR (p->>'price')::numeric<0 OR (p->>'price')::numeric<>round((p->>'price')::numeric,2)) THEN RAISE EXCEPTION 'Проверьте цену'; END IF;
  IF p ? 'serialId' THEN
   UPDATE "ProductSerialItem" u SET "retailPriceRub"=(p->>'price')::numeric FROM "SubWarehouse" w
    WHERE u.id=(p->>'serialId')::uuid AND w.id=u."warehouseId" AND w."storeId"=p_store AND u."retailPriceRub" IS NOT DISTINCT FROM (p->>'expected')::numeric RETURNING u.id INTO id;
  ELSE
   UPDATE "ModelVariant" v SET "retailPrice"=(p->>'price')::numeric WHERE v.id=(p->>'variantId')::uuid AND v.active
    AND v."retailPrice"=(p->>'expected')::numeric AND (p->>'price') IS NOT NULL RETURNING v.id INTO id;
  END IF;
  IF id IS NULL THEN RAISE EXCEPTION 'Цена или остаток изменились. Откройте карточку повторно'; END IF;
  PERFORM wf_audit(p_store,CASE WHEN p ? 'serialId' THEN 'ProductSerialItem' ELSE 'ModelVariant' END,id,'REPRICE',p->>'reason',
    jsonb_build_object('price',p->'expected'),jsonb_build_object('price',p->'price'));
 WHEN 'receive' THEN
  IF length(p->>'comment')>500 THEN RAISE EXCEPTION 'Комментарий должен быть не длиннее 500 символов'; END IF;
  result:=wf_receive(p_store,p);
  UPDATE "ProductSerialItem" u SET "retailPriceRub"=(line->>'unitRetail')::numeric FROM jsonb_array_elements(p->'lines') line,"SerialIdentifier" c,"StockMovement" m
   WHERE line ? 'unitRetail' AND c.value=wf_identifier(line->>'code') AND c."serialId"=u.id AND m."serialId"=u.id AND m."documentId"=(result->>'documentId')::uuid;
 WHEN 'seller_receive' THEN
  IF length(p->>'comment')>500 THEN RAISE EXCEPTION 'Комментарий должен быть не длиннее 500 символов'; END IF;
  IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Выберите товары'; END IF;
  -- Only descriptive inputs are accepted; purchases, exchange rates and expenses are server-owned.
  SELECT jsonb_build_object('invoice',p->>'invoice','supplierId',p->>'supplierId','destination',p->>'destination','lines',
   jsonb_agg((line-'unitAmount'-'currency'-'rate')||jsonb_build_object('unitAmount',coalesce(round(wf_receiving_price(p_store,(line->>'variantId')::uuid),6),0),'currency','RUB','rate',1) ORDER BY position))
   INTO body FROM jsonb_array_elements(p->'lines') WITH ORDINALITY AS x(line,position);
  result:=wf_receive(p_store,body);
  PERFORM wf_task(p_store,'review-receive-'||(result->>'documentId'),'Проверить закупочные цены в приёмке',jsonb_build_object('documentId',result->>'documentId'));
  result:=jsonb_build_object('documentId',result->>'documentId');
 WHEN 'task_close' THEN
  UPDATE "WorkflowTask" t SET "closedAt"=clock_timestamp() WHERE t.id=(p->>'id')::uuid AND t."storeId"=p_store AND t."closedAt" IS NULL
   AND t.key NOT LIKE 'approve-variant-%' AND (is_manager OR t.key LIKE 'call-%' OR t.key LIKE 'repair-feedback-%' OR t.key LIKE 'overdue-%')
   RETURNING t.id INTO STRICT id;
 WHEN 'approve_variant' THEN
  UPDATE "WorkflowTask" SET "closedAt"=now() WHERE "storeId"=p_store AND key='approve-variant-'||(p->>'id') AND "closedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'На этой точке нет такого товара на подтверждении'; END IF;
  UPDATE "ModelVariant" SET "awaitingApproval"=false WHERE "ModelVariant".id=(p->>'id')::uuid RETURNING "ModelVariant".id INTO STRICT id;
 WHEN 'stocktake','write_off' THEN
  result:=wf_adjust_batch(p_store,p_action,p);
 WHEN 'shift_open' THEN
  INSERT INTO "CashShift"("storeId","openedBy","openingCash") VALUES(p_store,actor,coalesce((p->>'openingCash')::numeric,0)) RETURNING "CashShift".id INTO id;
 WHEN 'shift_close' THEN
  UPDATE "CashShift" SET "closedAt"=now(),"closedBy"=actor WHERE "CashShift".id=(p->>'id')::uuid AND "storeId"=p_store AND "closedAt" IS NULL RETURNING "CashShift".id INTO STRICT id;
 WHEN 'customer_create' THEN
  code:=regexp_replace(p->>'phone','[^0-9]','','g');
  IF coalesce(code,'') !~ '^([78][0-9]{10}|[0-9]{10})$' OR nullif(trim(p->>'name'),'') IS NULL THEN RAISE EXCEPTION 'Введите имя и телефон'; END IF;
  INSERT INTO "Customer"(name,phone) VALUES(trim(p->>'name'),'+7'||right(code,10)) ON CONFLICT (phone) DO NOTHING RETURNING "Customer".id INTO id;
  IF id IS NULL THEN SELECT c.id INTO STRICT id FROM "Customer" c WHERE c.phone='+7'||right(code,10); END IF;
 WHEN 'variant_create' THEN
  method:=(p->>'tracking')::"Tracking";
  IF method='SERVICE' THEN RAISE EXCEPTION 'Приёмка предназначена для физических товаров'; END IF;
  queued:=NOT is_manager AND coalesce((wf_receiving_policy()->>'productCreate')::boolean,true);
  IF nullif(trim(p->>'name'),'') IS NULL OR (p->>'price')::numeric<0 OR method IS NULL THEN RAISE EXCEPTION 'Укажите название, тип учёта и цену'; END IF;
  INSERT INTO "ProductModel"(name,category,tracking) VALUES(trim(p->>'name'),nullif(trim(p->>'category'),''),method) RETURNING "ProductModel".id INTO id;
  INSERT INTO "ModelVariant"("modelId",name,barcode,"retailPrice","awaitingApproval") VALUES(id,trim(p->>'name'),nullif(trim(p->>'barcode'),''),(p->>'price')::numeric,queued) RETURNING "ModelVariant".id INTO id;
  IF queued THEN PERFORM wf_task(p_store,'approve-variant-'||id,'Подтвердить новый товар',jsonb_build_object('variantId',id)); END IF;
 END CASE;
 IF p_action IN ('receive','seller_receive') AND nullif(btrim(p->>'comment'),'') IS NOT NULL THEN
  UPDATE "StockDocument" SET reason=btrim(p->>'comment') WHERE "StockDocument".id=(result->>'documentId')::uuid;
 END IF;
 result:=coalesce(result,jsonb_build_object('id',id));
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,p_action,fingerprint,result);
 PERFORM wf_audit(p_store,'WorkflowRequest',p_request,upper(p_action),null,null,result); RETURN result;
END $$;
COMMIT;

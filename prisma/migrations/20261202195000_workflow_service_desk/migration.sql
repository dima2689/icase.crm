BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
ALTER TABLE "RepairOrder" ADD COLUMN "acceptedAt" timestamptz, ADD COLUMN diagnosis text;
ALTER TABLE "RepairOrder" ALTER COLUMN "acceptedAt" SET DEFAULT now();
CREATE TABLE "RepairPartRequest" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "repairId" uuid NOT NULL REFERENCES "RepairOrder",
 "variantId" uuid NOT NULL REFERENCES "ModelVariant", "requestedBy" uuid NOT NULL REFERENCES "User",
 "requestedAt" timestamptz NOT NULL DEFAULT now(), quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100),
 note text, state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','ISSUED','CANCELLED')),
 "closedAt" timestamptz, "closeReason" text
);
CREATE INDEX service_part_repair ON "RepairPartRequest"("repairId","requestedAt");
CREATE UNIQUE INDEX service_part_one_open ON "RepairPartRequest"("repairId","variantId") WHERE state='OPEN';
ALTER TABLE "RepairLine" ADD COLUMN "partRequestId" uuid REFERENCES "RepairPartRequest";
CREATE INDEX repair_line_part_request ON "RepairLine"("partRequestId");
INSERT INTO "RepairTransition" VALUES('IN_PROGRESS','AWAITING_PARTS'),('IN_PROGRESS','AWAITING_APPROVAL'),('AWAITING_PARTS','AWAITING_APPROVAL') ON CONFLICT DO NOTHING;
REVOKE ALL ON "RepairPartRequest" FROM PUBLIC;

CREATE FUNCTION wf_service_role(s uuid, kinds "Role"[]) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
  JOIN "Store" st ON st.id=sr."storeId" AND st.active
  WHERE sr."storeId"=s AND sr."userId"=wf_actor() AND sr.role=ANY(kinds))
$$;
CREATE FUNCTION wf_service_on_hand(s uuid,v uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT greatest(0,coalesce((SELECT sum(b.remaining) FROM "BatchStock" b WHERE b."warehouseId"=wf_wh(s,'SERVICE_PARTS') AND b."variantId"=v),0)
  -coalesce((SELECT sum(h.quantity) FROM "OrderBatchHold" h WHERE h."warehouseId"=wf_wh(s,'SERVICE_PARTS') AND h."variantId"=v
       AND h."expiresAt">statement_timestamp()),0))
$$;
REVOKE ALL ON FUNCTION wf_service_role(uuid,"Role"[]),wf_service_on_hand(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION wf_service_guard_part_task() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM "RepairPartRequest" p JOIN "RepairOrder" r ON r.id=p."repairId"
   WHERE p.id=nullif(OLD.detail->>'partRequestId','')::uuid AND r."storeId"=OLD."storeId" AND p.state='OPEN'
   AND r.status<>'CANCELLED_WITHOUT_REPAIR') THEN
  -- Cancellation updates the request before closing its task.
  RAISE EXCEPTION 'Сначала выдайте запчасти или закройте заявку из ремонта';
 END IF;
 RETURN NEW;
END $$;
-- The repair guard writes the cancellation before removing the corresponding tasks.
CREATE FUNCTION wf_service_guard_ready() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE part_ids uuid[];
BEGIN
 IF NEW.status='READY_FOR_PICKUP' AND EXISTS(SELECT FROM "RepairPartRequest" p WHERE p."repairId"=NEW.id AND p.state='OPEN')
  THEN RAISE EXCEPTION 'Закройте заявки на запчасти перед выдачей'; END IF;
 IF NEW.status='CANCELLED_WITHOUT_REPAIR' THEN
  WITH closed AS (UPDATE "RepairPartRequest" SET state='CANCELLED',"closedAt"=clock_timestamp(),"closeReason"='Ремонт закрыт без ремонта'
    WHERE "repairId"=NEW.id AND state='OPEN' RETURNING id)
  SELECT array_agg(id) INTO part_ids FROM closed;
  UPDATE "WorkflowTask" t SET "closedAt"=clock_timestamp()
   WHERE t."storeId"=NEW."storeId" AND t.key LIKE 'service-part-%'
    AND nullif(t.detail->>'partRequestId','')::uuid=ANY(part_ids) AND t."closedAt" IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER service_guard_ready BEFORE UPDATE OF status ON "RepairOrder"
 FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status) EXECUTE FUNCTION wf_service_guard_ready();
CREATE TRIGGER service_guard_part_task BEFORE UPDATE OF "closedAt" ON "WorkflowTask"
 FOR EACH ROW WHEN (OLD.key LIKE 'service-part-%' AND OLD."closedAt" IS NULL AND NEW."closedAt" IS NOT NULL)
 EXECUTE FUNCTION wf_service_guard_part_task();
REVOKE ALL ON FUNCTION wf_service_guard_ready(),wf_service_guard_part_task() FROM PUBLIC;

CREATE FUNCTION public.icase_service_desk(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE service boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER','MASTER']::"Role"[]);
 desk boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER','MASTER','SELLER']::"Role"[]);
 stock boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER','STOREKEEPER']::"Role"[]);
 manager boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER']::"Role"[]);
 key uuid:=(p->>'id')::uuid; q text:=lower(left(btrim(coalesce(p->>'q','')),160)); target text:=p->>'kind';
 off integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0))); r "RepairOrder"; result jsonb;
BEGIN
 IF (p_view='servicePartQueue' AND NOT stock) OR (p_view<>'servicePartQueue' AND NOT desk)
 THEN RAISE EXCEPTION 'Нет доступа к разделу сервиса точки' USING ERRCODE='42501'; END IF;
 CASE p_view
 WHEN 'serviceStages' THEN
  SELECT coalesce(jsonb_object_agg(x.status,x.qty),'{}') INTO result FROM (
   SELECT a.status,count(*) qty FROM "RepairOrder" a JOIN "Customer" c ON c.id=a."customerId" WHERE a."storeId"=p_store
   AND (q='' OR strpos(lower(concat_ws(' ',a.number,a.device,a."deviceCode",c.name)),q)>0)
   GROUP BY a.status)x;
 WHEN 'serviceCatalog' THEN
  IF NOT service THEN RAISE EXCEPTION 'Каталог запчастей и работ доступен сервису' USING ERRCODE='42501'; END IF;
  IF q='' THEN RETURN '[]'; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x.name,x.id),'[]') INTO result FROM (
   SELECT v.id,v.name,v.sku,v."retailPrice" price,CASE WHEN target='part' THEN wf_service_on_hand(p_store,v.id) END available
   FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
   WHERE v.active AND NOT v."awaitingApproval" AND ((target='part' AND m.tracking='BATCH_FIFO') OR (target='labor' AND m.tracking='SERVICE'))
    AND (strpos(lower(v.name),q)>0 OR lower(v.sku)=q OR lower(v.barcode)=q)
   ORDER BY v.name,v.id LIMIT 51 OFFSET off
  )x;
 WHEN 'servicePartQueue' THEN
  SELECT coalesce(jsonb_agg(x ORDER BY x."requestedAt",x.id),'[]') INTO result FROM (
   SELECT pr.id,ro.number,v.name,pr.quantity,pr.note,pr."requestedAt",
    wf_service_on_hand(p_store,v.id) available,
    pr.quantity-coalesce((SELECT sum(l.quantity) FROM "RepairLine" l WHERE l."partRequestId"=pr.id),0) remaining
   FROM "RepairPartRequest" pr JOIN "RepairOrder" ro ON ro.id=pr."repairId" JOIN "ModelVariant" v ON v.id=pr."variantId"
   WHERE ro."storeId"=p_store AND pr.state='OPEN' AND (key IS NULL OR pr.id=key)
   ORDER BY pr."requestedAt",pr.id LIMIT 51 OFFSET off
  )x;
 WHEN 'serviceRepair' THEN
  SELECT * INTO r FROM "RepairOrder" WHERE id=key AND "storeId"=p_store;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ремонт не найден на этой точке' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('id',r.id,'number',r.number,'device',r.device,'code',r."deviceCode",'customerId',c.id,'customer',c.name,'phone',c.phone,
   'problem',r.problem,'status',r.status,'acceptedAt',r."acceptedAt",'diagnosis',r.diagnosis,'checklist',r."intakeChecklist",
   'masterId',r."masterId",'master',u.name,'estimate',r."estimateRub",'approved',r."approvedRub",'approvedAt',r."approvedAt",
   'readyAt',r."readyAt",'internal',r.internal,'canWork',service,'canAssign',manager OR (service AND (r."masterId" IS NULL OR r."masterId"=wf_actor())),
   'masters',(SELECT coalesce(jsonb_agg(x ORDER BY x.name,x.id),'[]') FROM (SELECT DISTINCT m.id,m.name
      FROM "User" m JOIN "StoreRole" sr ON sr."userId"=m.id AND sr."storeId"=p_store WHERE m.active AND sr.role IN ('MASTER','OWNER','MANAGER')
        AND (manager OR m.id=wf_actor()))x),
   'transitions',(SELECT coalesce(jsonb_agg(t."toState"),'[]') FROM "RepairTransition" t WHERE t."fromState"=r.status AND (r.internal OR t."toState"<>'DELIVERED')),
   'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'quantity',l.quantity,'price',l."priceRub",
      'cost',CASE WHEN manager THEN l."costRub" END,'kind',CASE WHEN EXISTS(SELECT FROM "StockMovement" m WHERE m."repairLineId"=l.id) THEN 'part' ELSE 'labor' END)
      ORDER BY l.name,l.id),'[]') FROM "RepairLine" l WHERE l."repairId"=r.id),
   'parts',(SELECT coalesce(jsonb_agg(x ORDER BY x."requestedAt",x.id),'[]') FROM (
     SELECT v.name,p.id,p.note,p.state,p.quantity,p."requestedAt",p."closeReason",
      wf_service_on_hand(p_store,v.id) available,p.quantity-coalesce((SELECT sum(l.quantity) FROM "RepairLine" l WHERE l."partRequestId"=p.id),0) remaining
     FROM "RepairPartRequest" p JOIN "ModelVariant" v ON v.id=p."variantId" WHERE p."repairId"=r.id ORDER BY p."requestedAt",p.id LIMIT 100)x),
   'canContact',r.status='READY_FOR_PICKUP' AND NOT r.internal AND EXISTS(SELECT FROM "WorkflowTask" t
       WHERE t."storeId"=p_store AND t.key='call-'||r.id AND t."closedAt" IS NULL),
   'history',(SELECT coalesce(jsonb_agg(x ORDER BY x."recordedAt" DESC,x.id DESC),'[]') FROM (
    SELECT a.id,a."recordedAt",a.action,a.reason,a."afterData" data,b.name actor FROM "AuditLog" a LEFT JOIN "User" b ON b.id=a."userId"
    WHERE a."storeId"=p_store AND a.entity='RepairOrder' AND a."entityId"=r.id::text
      AND (service OR a.action IN ('TRANSITION','SERVICE_CONTACT')) ORDER BY a."recordedAt" DESC,a.id DESC LIMIT 30)x))
  INTO result FROM "Customer" c LEFT JOIN "User" u ON u.id=r."masterId" WHERE c.id=r."customerId";
 ELSE RAISE EXCEPTION 'Неизвестный раздел сервиса';
 END CASE;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_service_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE r "RepairOrder"; pr "RepairPartRequest"; st "Store"; prior "WorkflowRequest"; actor uuid:=wf_actor();
 service boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER','MASTER']::"Role"[]);
 stock boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER','STOREKEEPER']::"Role"[]);
 manager boolean:=wf_service_role(p_store,ARRAY['OWNER','MANAGER']::"Role"[]);
 fingerprint text; action_key text:='service_'||p_action; reason text:=nullif(btrim(p->>'reason'),''); v "ModelVariant";
 id_repair uuid:=(p->>'id')::uuid; id_part uuid:=(p->>'partRequestId')::uuid; master uuid; remaining numeric; qty int;
 cost numeric; doc uuid; line uuid; quote "EstimateDelivery"; outcome text; result jsonb;
BEGIN
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object'
 OR coalesce(p_action,'') NOT IN ('assign','diagnose','status','approve','labor','request','issue','cancel_part','contact')
 THEN RAISE EXCEPTION 'Неверная операция сервиса'; END IF;
 IF NOT (service OR (stock AND p_action='issue') OR (p_action='contact' AND wf_service_role(p_store,ARRAY['SELLER']::"Role"[])))
 THEN RAISE EXCEPTION 'Нет доступа к операции сервиса' USING ERRCODE='42501'; END IF;
 fingerprint:=wf_digest(p);
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.digest<>fingerprint OR prior.action<>action_key
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF st.id IS NULL OR NOT(st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Учёт этой точки не включён' USING ERRCODE='42501'; END IF;
 IF id_part IS NOT NULL AND p_action IN ('issue','cancel_part') THEN
  SELECT p0."repairId" INTO id_repair FROM "RepairPartRequest" p0 JOIN "RepairOrder" ro ON ro.id=p0."repairId"
   WHERE p0.id=id_part AND ro."storeId"=p_store;
 END IF;
 SELECT * INTO r FROM "RepairOrder" WHERE id=id_repair AND "storeId"=p_store FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ремонт не найден на этой точке' USING ERRCODE='42501'; END IF;
 IF r.status IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR') THEN RAISE EXCEPTION 'Ремонт уже закрыт'; END IF;
 IF length(reason)>2000 THEN RAISE EXCEPTION 'Комментарий слишком длинный'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);

 CASE p_action
 WHEN 'assign' THEN
  master:=(p->>'masterId')::uuid;
  IF NOT manager AND (master IS DISTINCT FROM actor OR (r."masterId" IS NOT NULL AND r."masterId"<>actor))
   THEN RAISE EXCEPTION 'Мастер может взять только свободный ремонт на себя' USING ERRCODE='42501'; END IF;
  IF master IS NOT NULL AND NOT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
    WHERE sr."storeId"=p_store AND u.id=master AND sr.role IN ('OWNER','MANAGER','MASTER'))
   THEN RAISE EXCEPTION 'Мастер не работает на этой точке'; END IF;
  UPDATE "RepairOrder" SET "masterId"=master WHERE id=r.id;
  result:=jsonb_build_object('masterId',master);
 WHEN 'diagnose' THEN
  IF reason IS NULL THEN RAISE EXCEPTION 'Укажите результат диагностики'; END IF;
  UPDATE "RepairOrder" SET diagnosis=reason WHERE id=r.id;
 WHEN 'status' THEN
  IF r.status IS DISTINCT FROM (p->>'expected')::"RepairState" THEN RAISE EXCEPTION 'Статус ремонта изменился. Откройте карточку заново'; END IF;
  IF (p->>'state')='AWAITING_APPROVAL' AND coalesce(p->>'estimateRub','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
   THEN RAISE EXCEPTION 'Укажите сумму сметы'; END IF;
  result:=wf_repair(p_store,jsonb_build_object('repairId',r.id,'state',p->>'state','estimateRub',p->>'estimateRub','reason',reason));
 WHEN 'approve' THEN
  IF r.internal OR r.status<>'AWAITING_APPROVAL' OR r."approvedAt" IS NOT NULL OR reason IS NULL
   THEN RAISE EXCEPTION 'Нужна действующая неподтверждённая смета и запись о согласии клиента'; END IF;
  SELECT * INTO quote FROM "EstimateDelivery" WHERE "repairId"=r.id AND "acceptedAt" IS NULL AND "expiresAt">clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR quote."amountRub" IS DISTINCT FROM (p->>'expected')::numeric
   THEN RAISE EXCEPTION 'Смета изменена или истекла. Отправьте её на согласование заново'; END IF;
  UPDATE "EstimateDelivery" SET "acceptedAt"=clock_timestamp(),token=NULL WHERE "repairId"=r.id;
  UPDATE "RepairOrder" SET "approvedAt"=clock_timestamp(),"approvedRub"=quote."amountRub" WHERE id=r.id;
  result:=jsonb_build_object('approvedRub',quote."amountRub");
 WHEN 'labor' THEN
  IF coalesce(p->>'qty','') !~ '^[1-9][0-9]{0,2}$' OR (p->>'qty')::int>100 THEN RAISE EXCEPTION 'Укажите количество от 1 до 100'; END IF;
  result:=wf_repair(p_store,jsonb_build_object('repairId',r.id,'qty',p->>'qty','laborVariantId',p->>'variantId'));
 WHEN 'request' THEN
  IF r.status NOT IN ('IN_PROGRESS','AWAITING_PARTS') THEN RAISE EXCEPTION 'Заявка оформляется после начала работ'; END IF;
  IF coalesce(p->>'qty','') !~ '^[1-9][0-9]{0,2}$' OR (p->>'qty')::int>100 THEN RAISE EXCEPTION 'Укажите количество от 1 до 100'; END IF;
  SELECT vv.* INTO v FROM "ModelVariant" vv JOIN "ProductModel" m ON m.id=vv."modelId" WHERE vv.id=(p->>'variantId')::uuid
    AND vv.active AND NOT vv."awaitingApproval" AND m.tracking='BATCH_FIFO';
  IF NOT FOUND THEN RAISE EXCEPTION 'Запчасть не найдена в каталоге'; END IF;
  IF EXISTS(SELECT FROM "RepairPartRequest" WHERE "repairId"=r.id AND "variantId"=v.id AND state='OPEN')
   THEN RAISE EXCEPTION 'Открытая заявка на эту запчасть уже есть'; END IF;
  INSERT INTO "RepairPartRequest"("repairId","variantId","requestedBy",quantity,note)
   VALUES(r.id,v.id,actor,(p->>'qty')::int,reason) RETURNING * INTO pr;
  IF r.status='IN_PROGRESS' THEN PERFORM wf_move_repair(p_store,r.id,'AWAITING_PARTS','Открыта заявка на запчасть'); END IF;
  PERFORM wf_task(p_store,'service-part-'||pr.id,'Запчасти для ремонта '||r.number,jsonb_build_object('partRequestId',pr.id,'repairId',r.id));
  result:=jsonb_build_object('partRequestId',pr.id);
 WHEN 'issue','cancel_part' THEN
  SELECT * INTO pr FROM "RepairPartRequest" WHERE id=id_part AND "repairId"=r.id AND state='OPEN' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Заявка уже закрыта или не найдена'; END IF;
  IF p_action='cancel_part' THEN
   IF reason IS NULL THEN RAISE EXCEPTION 'Укажите причину закрытия заявки'; END IF;
   UPDATE "RepairPartRequest" SET state='CANCELLED',"closedAt"=clock_timestamp(),"closeReason"=reason WHERE id=pr.id;
  ELSE
   IF r.status NOT IN ('AWAITING_PARTS','IN_PROGRESS') THEN RAISE EXCEPTION 'Запчасть выдаётся только в открытый наряд'; END IF;
   IF coalesce(p->>'qty','') !~ '^[1-9][0-9]{0,2}$' THEN RAISE EXCEPTION 'Укажите количество'; END IF;
   qty:=(p->>'qty')::int;
   SELECT pr.quantity-coalesce(sum(l.quantity),0) INTO remaining FROM "RepairLine" l WHERE l."partRequestId"=pr.id;
   IF qty>remaining THEN RAISE EXCEPTION 'Количество превышает остаток заявки'; END IF;
   SELECT * INTO STRICT v FROM "ModelVariant" WHERE id=pr."variantId" AND active AND NOT "awaitingApproval";
   INSERT INTO "RepairLine"("repairId","variantId","executorId",name,quantity,"priceRub","partRequestId")
    VALUES(r.id,v.id,coalesce(r."masterId",actor),v.name,qty,v."retailPrice",pr.id) RETURNING id INTO line;
   INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","fromId",reason)
    VALUES(p_store,wf_number('ЗЧ'),'ISSUE_PART',actor,wf_wh(p_store,'SERVICE_PARTS'),'Запчасти для ремонта '||r.number) RETURNING id INTO doc;
   cost:=wf_fifo(doc,wf_wh(p_store,'SERVICE_PARTS'),v.id,qty,null,line);
   UPDATE "RepairLine" SET "costRub"=cost WHERE id=line;
   UPDATE "StockDocument" SET state='POSTED',"postedAt"=clock_timestamp() WHERE id=doc;
   IF qty=remaining THEN UPDATE "RepairPartRequest" SET state='ISSUED',"closedAt"=clock_timestamp() WHERE id=pr.id; END IF;
  END IF;
  IF p_action='cancel_part' OR qty=remaining THEN
   UPDATE "WorkflowTask" SET "closedAt"=clock_timestamp() WHERE "storeId"=p_store AND key='service-part-'||pr.id AND "closedAt" IS NULL;
  END IF;
  IF r.status='AWAITING_PARTS' AND NOT EXISTS(SELECT FROM "RepairPartRequest" WHERE "repairId"=r.id AND state='OPEN')
   THEN PERFORM wf_move_repair(p_store,r.id,'IN_PROGRESS','Заявки на запчасти закрыты'); END IF;
  result:=jsonb_build_object('partRequestId',pr.id,'documentId',doc);
 WHEN 'contact' THEN
  outcome:=p->>'outcome';
  IF r.internal OR r.status<>'READY_FOR_PICKUP' OR coalesce(outcome,'') NOT IN ('REACHED','NO_ANSWER') OR reason IS NULL
   OR NOT EXISTS(SELECT FROM "WorkflowTask" WHERE "storeId"=p_store AND key='call-'||r.id AND "closedAt" IS NULL)
   THEN RAISE EXCEPTION 'Нет открытого прозвона или не указан результат'; END IF;
  IF outcome='REACHED' THEN UPDATE "WorkflowTask" SET "closedAt"=clock_timestamp()
   WHERE "storeId"=p_store AND key='call-'||r.id AND "closedAt" IS NULL; END IF;
  result:=jsonb_build_object('outcome',outcome);
 END CASE;
 result:=coalesce(result,'{}')||jsonb_build_object('id',r.id);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,action_key,fingerprint,result);
 PERFORM wf_audit(p_store,'RepairOrder',r.id,upper(action_key),reason,null,result);
 RETURN result;
END $$;

DO $tasks$
DECLARE fn text; src text;
BEGIN
 fn:=pg_get_functiondef('public.icase_workspace(uuid,text,jsonb)'::regprocedure);
 src:=$old$manager OR t.key LIKE 'call-%'$old$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected task access'; END IF;
 EXECUTE replace(fn,src,src||$ext$ OR (stock AND t.key LIKE 'service-part-%')$ext$);
END
$tasks$;
-- Quote the same amount in the POS picker that checkout will post.
DO $price$
DECLARE fn text; src text:=$old$coalesce(r."finalRub",r."approvedRub",r."estimateRub",0)-coalesce((SELECT sum("amountRub") FROM "Advance" WHERE "repairId"=r.id AND "usedBy" IS NULL),0)$old$;
BEGIN
 fn:=pg_get_functiondef('icase_next.wf_lookup(uuid,jsonb)'::regprocedure);
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected repair due computation'; END IF;
 EXECUTE replace(fn,src,$new$(CASE WHEN r."warrantyOf" IS NOT NULL THEN 0 ELSE
     coalesce(r."finalRub",r."approvedRub",nullif((SELECT sum(l.quantity*l."priceRub") FROM "RepairLine" l WHERE l."repairId"=r.id),0),r."estimateRub",0)
    END)-coalesce((SELECT sum("amountRub") FROM "Advance" WHERE "repairId"=r.id AND "usedBy" IS NULL),0)$new$);
END
$price$;
REVOKE ALL ON FUNCTION public.icase_service_desk(uuid,text,jsonb),public.icase_service_command(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_service_desk(uuid,text,jsonb),public.icase_service_command(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "PreorderIntake" (
 "orderId" uuid PRIMARY KEY REFERENCES "CustomerOrder",
 "createdBy" uuid NOT NULL REFERENCES "User",
 "createdAt" timestamptz NOT NULL DEFAULT now(), "dueDate" date, note text, "cancelReason" text
);
REVOKE ALL ON "PreorderIntake" FROM PUBLIC;
CREATE INDEX crm_customer_order_point ON "CustomerOrder"("storeId","customerId");
CREATE INDEX crm_customer_receipt_point ON "Receipt"("storeId","customerId");

CREATE FUNCTION wf_customer_desk_access(s uuid,p_cash boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" sr JOIN "Store" st ON st.id=sr."storeId" AND st.active
  JOIN "User" u ON u.id=sr."userId" AND u.active
  WHERE sr."storeId"=s AND u.id=wf_actor() AND (sr.role IN ('OWNER','MANAGER','SELLER') OR (NOT p_cash AND sr.role='MASTER')))
$$;
REVOKE ALL ON FUNCTION wf_customer_desk_access(uuid,boolean) FROM PUBLIC;

CREATE FUNCTION wf_preorder_can_cancel(s uuid,order_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "CustomerOrder" o JOIN "PreorderIntake" m ON m."orderId"=o.id
  JOIN "StoreRole" sr ON sr."storeId"=s AND sr."userId"=wf_actor()
  WHERE o.id=order_id AND o."storeId"=s AND o.kind='PREORDER' AND o.state='WAITING'
   AND (sr.role IN ('OWNER','MANAGER') OR (sr.role='SELLER' AND m."createdBy"=wf_actor())))
 AND NOT EXISTS(SELECT FROM "Advance" WHERE "orderId"=order_id)
 AND NOT EXISTS(SELECT FROM "SerialReservation" WHERE "orderId"=order_id)
 AND NOT EXISTS(SELECT FROM "OrderLine" l LEFT JOIN "OrderBatchHold" h ON h."orderLineId"=l.id
   WHERE l."orderId"=order_id AND (h."orderLineId" IS NOT NULL OR l."serialId" IS NOT NULL))
$$;
REVOKE ALL ON FUNCTION wf_preorder_can_cancel(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_customer_desk(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE result jsonb; key uuid:=(p->>'id')::uuid; raw_phone text:=left(btrim(coalesce(p->>'phone','')),40); digits text;
  lim integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0)));
BEGIN
 IF NOT wf_customer_desk_access(p_store,p_view='clientPreorders')
  THEN RAISE EXCEPTION 'Нет доступа к карточкам этой точки' USING ERRCODE='42501'; END IF;
 CASE p_view
 WHEN 'clientContext' THEN
  IF key IS NULL THEN
   digits:=regexp_replace(raw_phone,'[^0-9]','','g');
   IF raw_phone !~ '^[+0-9() -]+$' OR digits !~ '^([78][0-9]{10}|[0-9]{10})$'
    THEN RAISE EXCEPTION 'Введите российский номер телефона из 10 или 11 цифр'; END IF;
  END IF;
  SELECT jsonb_build_object('id',c.id,'phone',c.phone,'name',c.name,'discountPct',c."discountPct",
   'bonusRub',(SELECT coalesce(sum(b.amount),0) FROM "BonusEntry" b WHERE b."customerId"=c.id),
   'devices',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name,x.code),'[]') FROM (
    SELECT h.code,max(h.name) name,bool_or(h.purchased) purchased,bool_or(NOT h.purchased) serviced FROM (
      SELECT upper(btrim(r."deviceCode")) code,r.device name,false purchased FROM "RepairOrder" r
        WHERE r."customerId"=c.id AND r."storeId"=p_store AND NOT r.internal AND nullif(btrim(r."deviceCode"),'') IS NOT NULL
      UNION ALL
      SELECT si.value,coalesce(v.name,l.name),true FROM "Receipt" r JOIN "ReceiptItem" l ON l."receiptId"=r.id
       JOIN "SerialIdentifier" si ON si."serialId"=l."serialId" LEFT JOIN "ModelVariant" v ON v.id=l."variantId"
       WHERE r."customerId"=c.id AND r."storeId"=p_store AND r.kind='CHECKOUT' AND r.state='POSTED'
    )h GROUP BY h.code ORDER BY max(h.name),h.code LIMIT 51
   )x),
   'repairs',(SELECT coalesce(jsonb_agg(x ORDER BY x.number),'[]') FROM (
    SELECT r.id,r.number,r.device,r.status FROM "RepairOrder" r WHERE r."customerId"=c.id AND r."storeId"=p_store AND NOT r.internal
     AND r.status NOT IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR') ORDER BY r.number LIMIT 51)x),
   'orders',(SELECT coalesce(jsonb_agg(x ORDER BY x.number),'[]') FROM (
    SELECT o.id,o.number,o.kind,o.state,m."dueDate" FROM "CustomerOrder" o LEFT JOIN "PreorderIntake" m ON m."orderId"=o.id
    WHERE o."customerId"=c.id AND o."storeId"=p_store AND o.state NOT IN ('COMPLETED','CANCELLED') ORDER BY o.number LIMIT 51)x)
  ) INTO result FROM "Customer" c WHERE (key IS NOT NULL AND c.id=key) OR (key IS NULL AND c.phone='+7'||right(digits,10));
 WHEN 'clientPreorders' THEN
  SELECT coalesce(jsonb_agg(x ORDER BY x."createdAt" DESC NULLS LAST,x.number DESC),'[]') INTO result FROM (
   SELECT o.id,o.number,o.state,c.name customer,m."dueDate",m."createdAt",
    (SELECT coalesce(sum(l.quantity*l."priceRub"),0) FROM "OrderLine" l WHERE l."orderId"=o.id) total
   FROM "CustomerOrder" o LEFT JOIN "Customer" c ON c.id=o."customerId" LEFT JOIN "PreorderIntake" m ON m."orderId"=o.id
   WHERE o."storeId"=p_store AND o.kind='PREORDER' ORDER BY m."createdAt" DESC NULLS LAST,o.number DESC LIMIT 51 OFFSET lim)x;
 WHEN 'clientPreorderDetail' THEN
  SELECT jsonb_build_object('id',o.id,'number',o.number,'state',o.state,'customerId',o."customerId",'customer',c.name,
    'dueDate',m."dueDate",'note',m.note,'cancelReason',m."cancelReason",'canCancel',wf_preorder_can_cancel(p_store,o.id),'total',sum(l.quantity*l."priceRub"),
    'lines',jsonb_agg(jsonb_build_object('name',v.name,'quantity',l.quantity,'price',l."priceRub") ORDER BY v.name,l.id))
   INTO result FROM "CustomerOrder" o JOIN "OrderLine" l ON l."orderId"=o.id JOIN "ModelVariant" v ON v.id=l."variantId"
   LEFT JOIN "PreorderIntake" m ON m."orderId"=o.id LEFT JOIN "Customer" c ON c.id=o."customerId"
   WHERE o."storeId"=p_store AND o.id=key AND o.kind='PREORDER'
   GROUP BY o.id,c.name,m."dueDate",m.note,m."cancelReason";
  IF NOT FOUND THEN RAISE EXCEPTION 'Предзаказ не найден на этой точке' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Неизвестный раздел клиента';
 END CASE;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_preorder_create(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text; c uuid; v uuid; id_new uuid; num text; qty integer;
 due date; note text; price numeric; st "Store"; result jsonb; expected text;
BEGIN
 IF NOT wf_customer_desk_access(p_store,true) THEN RAISE EXCEPTION 'Нет доступа к предзаказам точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 fingerprint:=wf_digest(p);
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'preorder_intake' OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF st.id IS NULL OR NOT(st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Рабочая точка не принимает предзаказы' USING ERRCODE='42501'; END IF;
 c:=(p->>'customerId')::uuid;v:=(p->>'variantId')::uuid;
 IF NOT EXISTS(SELECT FROM "Customer" WHERE id=c) THEN RAISE EXCEPTION 'Сначала выберите клиента'; END IF;
 IF coalesce(p->>'quantity','') !~ '^[1-9][0-9]{0,2}$' OR (p->>'quantity')::integer>100 THEN RAISE EXCEPTION 'Укажите от 1 до 100 единиц'; END IF;
 qty:=(p->>'quantity')::integer;expected:=coalesce(p->>'expectedPrice','');
 SELECT a."retailPrice" INTO price FROM "ModelVariant" a JOIN "ProductModel" m ON m.id=a."modelId"
 WHERE a.id=v AND a.active AND NOT a."awaitingApproval" AND m.tracking IN ('SERIALIZED','BATCH_FIFO') FOR SHARE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Выберите подтверждённый товар из каталога'; END IF;
 IF expected !~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' OR price IS DISTINCT FROM expected::numeric
  THEN RAISE EXCEPTION 'Цена товара изменилась. Выберите товар заново'; END IF;
 due:=nullif(p->>'dueDate','')::date;note:=nullif(btrim(p->>'note'),'');
 IF due IS NOT NULL AND (due<(now() AT TIME ZONE st."timeZone")::date OR due>(now() AT TIME ZONE st."timeZone")::date+365)
 THEN RAISE EXCEPTION 'Дата ожидания должна быть от сегодня до одного года'; END IF;
 IF length(note)>500 THEN RAISE EXCEPTION 'Комментарий должен быть не длиннее 500 символов'; END IF;

 num:=wf_number('ПЗ');
 INSERT INTO "CustomerOrder"(number,"storeId","customerId",kind,state) VALUES(num,p_store,c,'PREORDER','WAITING') RETURNING id INTO id_new;
 INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub") VALUES(id_new,v,qty,price);
 INSERT INTO "PreorderIntake"("orderId","createdBy","dueDate",note) VALUES(id_new,actor,due,note);
 result:=jsonb_build_object('id',id_new,'number',num,'state','WAITING','total',price*qty);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'preorder_intake',fingerprint,result);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 PERFORM wf_audit(p_store,'CustomerOrder',id_new,'PREORDER_INTAKE',null,null,result);
 RETURN result;
END $$;

CREATE FUNCTION public.icase_preorder_cancel(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text; st "Store";
 id_cancel uuid:=(p->>'id')::uuid; cancel_note text:=nullif(btrim(p->>'reason'),''); result jsonb;
BEGIN
 IF NOT wf_customer_desk_access(p_store,true) THEN RAISE EXCEPTION 'Нет доступа к предзаказам точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 fingerprint:=wf_digest(p);
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'preorder_cancel' OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF st.id IS NULL OR NOT(st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Рабочая точка не принимает изменения предзаказов' USING ERRCODE='42501'; END IF;
 IF cancel_note IS NULL OR length(cancel_note)>500 THEN RAISE EXCEPTION 'Укажите причину отмены (до 500 символов)'; END IF;
 PERFORM 1 FROM "CustomerOrder" WHERE id=id_cancel AND "storeId"=p_store AND kind='PREORDER' FOR UPDATE;
 IF NOT FOUND OR NOT wf_preorder_can_cancel(p_store,id_cancel)
  THEN RAISE EXCEPTION 'Так можно отменить только свой ожидающий заказ без оплаты и резерва. Управляющий может отменить заказ точки' USING ERRCODE='42501'; END IF;
 UPDATE "CustomerOrder" SET state='CANCELLED' WHERE id=id_cancel;
 UPDATE "PreorderIntake" SET "cancelReason"=cancel_note WHERE "orderId"=id_cancel;
 result:=jsonb_build_object('id',id_cancel,'state','CANCELLED');
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'preorder_cancel',fingerprint,result);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 PERFORM wf_audit(p_store,'CustomerOrder',id_cancel,'PREORDER_CANCEL',cancel_note,jsonb_build_object('state','WAITING'),result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_customer_desk(uuid,text,jsonb),public.icase_preorder_create(uuid,jsonb,uuid),public.icase_preorder_cancel(uuid,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_customer_desk(uuid,text,jsonb),public.icase_preorder_create(uuid,jsonb,uuid),public.icase_preorder_cancel(uuid,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

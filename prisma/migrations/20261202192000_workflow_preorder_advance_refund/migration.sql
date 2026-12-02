BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "PreorderCancellation" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "orderId" uuid NOT NULL REFERENCES "PreorderIntake"("orderId"),
 "openedBy" uuid NOT NULL REFERENCES "User",
 "openedAt" timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','ABORTED','COMPLETED')),
 "finishedAt" timestamptz,
 "abortReason" text
);
CREATE INDEX preorder_cancellation_order ON "PreorderCancellation"("orderId","openedAt" DESC);
CREATE UNIQUE INDEX preorder_one_cancellation ON "PreorderCancellation"("orderId") WHERE state='OPEN';

CREATE TABLE "PreorderAdvanceRefund" (
 "advanceId" uuid PRIMARY KEY REFERENCES "Advance",
 "caseId" uuid NOT NULL REFERENCES "PreorderCancellation",
 "receiptId" uuid NOT NULL UNIQUE REFERENCES "Receipt",
 "statementId" uuid UNIQUE REFERENCES "WorkflowEvidence",
 "referenceHash" text UNIQUE,
 CHECK(num_nonnulls("statementId","referenceHash")=1)
);
CREATE INDEX preorder_refund_case ON "PreorderAdvanceRefund"("caseId");
REVOKE ALL ON "PreorderCancellation","PreorderAdvanceRefund" FROM PUBLIC;

CREATE FUNCTION wf_preorder_refund_open(o uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "PreorderCancellation" x WHERE x."orderId"=o AND x.state='OPEN')
$$;
CREATE FUNCTION wf_preorder_cash_refund_binding(c uuid,a uuid,n numeric) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('purpose','PREORDER_ADVANCE_CASH_REFUND','caseId',c,'advanceId',a,'amountRub',n)
$$;
CREATE FUNCTION wf_preorder_refund_manager(s uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
  WHERE sr."storeId"=s AND u.id=wf_actor() AND sr.role IN ('OWNER','MANAGER'))
$$;
CREATE FUNCTION wf_preorder_refund_source(s uuid,c uuid,o uuid,a uuid)
RETURNS TABLE(amount numeric,method "PaymentMethod",wallet uuid,receipt uuid,line uuid,txn uuid)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT av."amountRub",p.method,p."walletId",r.id,l.id,f.id
 FROM "Advance" av JOIN "PaymentSplit" p ON p.id=av."paymentId" JOIN "Receipt" r ON r.id=p."receiptId"
 JOIN "Wallet" w ON w.id=p."walletId" AND w."storeId"=s AND w.currency='RUB' AND w.active
 JOIN "ReceiptItem" l ON l."receiptId"=r.id AND l."orderId"=o AND l.kind='PREPAYMENT' AND l."netRub"=av."amountRub"
 JOIN "FinancialTransaction" f ON f."receiptId"=r.id AND f."paymentId"=p.id AND f.kind='PREPAYMENT' AND f."amountRub"=av."amountRub"
 WHERE av.id=a AND av."orderId"=o AND av."usedBy" IS NULL AND av."amountRub">0
   AND p."amountRub"=av."amountRub" AND p.method IN ('CASH','ACQUIRING','SBP','TRANSFER')
   AND r."storeId"=s AND r."customerId"=c AND r.kind='CHECKOUT' AND r.state='POSTED' AND r.total=av."amountRub"
$$;
REVOKE ALL ON FUNCTION wf_preorder_refund_open(uuid),wf_preorder_cash_refund_binding(uuid,uuid,numeric),
 wf_preorder_refund_manager(uuid),wf_preorder_refund_source(uuid,uuid,uuid,uuid) FROM PUBLIC;

-- Other checkout and posting APIs must respect the same cancellation state as the new screen.
CREATE FUNCTION wf_preorder_refund_freeze() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE oid uuid;
BEGIN
 IF TG_TABLE_NAME='CustomerOrder' THEN
  oid:=NEW.id;
  IF NEW.state='CANCELLED' AND NOT EXISTS(SELECT FROM "Advance" WHERE "orderId"=oid AND "usedBy" IS NULL) THEN RETURN NEW; END IF;
 ELSIF TG_TABLE_NAME='OrderBatchHold' THEN
  SELECT l."orderId" INTO oid FROM "OrderLine" l WHERE l.id=NEW."orderLineId";
 ELSE
  oid:=NEW."orderId";
 END IF;
 IF wf_preorder_refund_open(oid) THEN RAISE EXCEPTION 'По предзаказу начат возврат аванса. Выдача и новые оплаты недоступны'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER preorder_refund_freeze_order BEFORE UPDATE OF state ON "CustomerOrder"
 FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.kind='PREORDER') EXECUTE FUNCTION wf_preorder_refund_freeze();
CREATE TRIGGER preorder_refund_freeze_advance BEFORE INSERT ON "Advance"
 FOR EACH ROW WHEN (NEW."orderId" IS NOT NULL) EXECUTE FUNCTION wf_preorder_refund_freeze();
CREATE TRIGGER preorder_refund_freeze_serial BEFORE INSERT OR UPDATE ON "SerialReservation"
 FOR EACH ROW EXECUTE FUNCTION wf_preorder_refund_freeze();
CREATE TRIGGER preorder_refund_freeze_qty BEFORE INSERT OR UPDATE ON "OrderBatchHold"
 FOR EACH ROW EXECUTE FUNCTION wf_preorder_refund_freeze();
REVOKE ALL ON FUNCTION wf_preorder_refund_freeze() FROM PUBLIC;

DO $patch$
DECLARE fn text; src text;
BEGIN
 fn:=pg_get_functiondef('icase_next.wf_preorder_reserve_state(uuid,uuid)'::regprocedure);
 src:=$old$'ready',coalesce(bool_and(coalesce(deadline>statement_timestamp(),false)),false)$old$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected preorder reserve state'; END IF;
 EXECUTE replace(fn,src,src||' AND NOT wf_preorder_refund_open(o)');
 fn:=pg_get_functiondef('icase_next.wf_purchase_needs(uuid,text,uuid[])'::regprocedure);
 src:=$old$WHERE o."storeId"=s AND o.kind='PREORDER' AND o.state IN ('WAITING','RESERVED','READY')$old$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected procurement reserve check'; END IF;
 EXECUTE replace(fn,src,src||' AND NOT wf_preorder_refund_open(o.id)');
 fn:=pg_get_functiondef('public.icase_preorder_lifecycle(uuid,text,jsonb,uuid)'::regprocedure);
 src:=$old$IF NOT FOUND THEN RAISE EXCEPTION 'Предзаказ не открыт на этой точке' USING ERRCODE='42501'; END IF;$old$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected preorder lifecycle guard'; END IF;
 EXECUTE replace(fn,src,src||' IF wf_preorder_refund_open(o.id) THEN RAISE EXCEPTION ''По предзаказу начат возврат аванса''; END IF;');
 fn:=pg_get_functiondef('public.icase_customer_desk(uuid,text,jsonb)'::regprocedure);
 src:=$old$c.name customer,m."dueDate",m."createdAt",$old$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected preorder list format'; END IF;
 EXECUTE replace(fn,src,src||'wf_preorder_refund_open(o.id) "refundOpen",');
 -- Do not confuse cash return with a sale return. Reject checkout before touching physical stock.
 fn:=pg_get_functiondef('icase_next.wf_checkout(uuid,uuid,jsonb)'::regprocedure);
 src:=$old$IF (o.kind='WEB')<>(k='SITE_ORDER_COMPLETE') THEN$old$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected checkout order guard'; END IF;
 EXECUTE replace(fn,src,'IF o.kind=''PREORDER'' AND wf_preorder_refund_open(o.id) THEN RAISE EXCEPTION ''По предзаказу начат возврат аванса''; END IF; '||src);
END
$patch$;

CREATE FUNCTION public.icase_preorder_cancellation_status(p_store uuid,p_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE c "PreorderCancellation"; o "CustomerOrder"; actor uuid:=wf_actor(); manager boolean; writable boolean; left_to_refund numeric; lines jsonb;
BEGIN
 IF NOT wf_customer_desk_access(p_store,false) THEN RAISE EXCEPTION 'Нет доступа к карточкам точки' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM "CustomerOrder" WHERE id=p_order AND "storeId"=p_store AND kind='PREORDER';
 IF NOT FOUND THEN RAISE EXCEPTION 'Предзаказ не найден на этой точке' USING ERRCODE='42501'; END IF;
 manager:=wf_preorder_refund_manager(p_store);
 writable:=wf_customer_desk_access(p_store,true) AND EXISTS(SELECT FROM "Store" WHERE id=p_store AND active AND ("isTest" OR "workflowUiEnabled"));
 SELECT * INTO c FROM "PreorderCancellation" x WHERE x."orderId"=o.id AND x.state IN ('OPEN','COMPLETED')
  ORDER BY (x.state='OPEN') DESC,x."openedAt" DESC,x.id LIMIT 1;
 SELECT coalesce(sum("amountRub"),0) INTO left_to_refund FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.number,x.id),'[]') INTO lines FROM (
  SELECT a.id,a."amountRub",p.method,w.name wallet,s.number,f.number "refundNumber",f.id "refundReceipt",
   src.amount IS NOT NULL "sourceReady",
   writable AND c.state='OPEN' AND a."usedBy" IS NULL AND p.method='CASH' AND manager AND c."openedBy"<>actor "canApprove",
   writable AND c.state='OPEN' AND a."usedBy" IS NULL AND src.amount IS NOT NULL AND CASE WHEN p.method='CASH' THEN EXISTS(
    SELECT FROM "WorkflowApproval" wa JOIN "StoreRole" sr ON sr."storeId"=p_store AND sr."userId"=wa."approvedBy" AND sr.role IN ('OWNER','MANAGER')
     JOIN "User" u ON u.id=wa."approvedBy" AND u.active
    WHERE wa."storeId"=p_store AND wa.purpose='CASH_REFUND' AND wa."usedAt" IS NULL AND wa."expiresAt">statement_timestamp()
     AND wa."approvedBy"<>actor AND wa.digest=wf_digest(wf_preorder_cash_refund_binding(c.id,a.id,a."amountRub"))
   ) ELSE manager END "canRecord"
  FROM "Advance" a JOIN "PaymentSplit" p ON p.id=a."paymentId" JOIN "Receipt" s ON s.id=p."receiptId"
  LEFT JOIN "Wallet" w ON w.id=p."walletId" LEFT JOIN "PreorderAdvanceRefund" ar ON ar."advanceId"=a.id AND ar."caseId"=c.id
  LEFT JOIN "Receipt" f ON f.id=ar."receiptId"
  LEFT JOIN LATERAL wf_preorder_refund_source(p_store,o."customerId",o.id,a.id) src ON true
  WHERE a."orderId"=o.id AND (a."usedBy" IS NULL OR ar."advanceId" IS NOT NULL)
 )x;
 RETURN jsonb_build_object('id',c.id,'state',c.state,'reason',c.reason,'customerId',o."customerId",'left',left_to_refund,'rows',lines,
   'canStart',writable AND c.id IS NULL AND o.state IN ('WAITING','RESERVED','READY') AND left_to_refund>0
    AND EXISTS(SELECT FROM "PreorderIntake" WHERE "orderId"=o.id),
   'canAbort',writable AND manager AND c.state='OPEN' AND NOT EXISTS(SELECT FROM "PreorderAdvanceRefund" ar WHERE ar."caseId"=c.id));
END $$;

CREATE FUNCTION public.icase_preorder_advance_refund(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE st "Store"; o "CustomerOrder"; c "PreorderCancellation"; a "Advance"; src record; prior "WorkflowRequest";
 actor uuid:=wf_actor(); fingerprint text; action_key text:='preorder_refund_'||p_action;
 note text:=nullif(btrim(p->>'reason'),''); manager boolean; auth2 boolean; req_order uuid:=(p->>'id')::uuid;
 shift_id uuid; ticket uuid; split uuid; num text; statement_id uuid; ref_hash text; refund_ref text; approval uuid; binding jsonb;
 h "SerialReservation"; unit "ProductSerialItem"; pending numeric; result jsonb;
BEGIN
 IF NOT wf_customer_desk_access(p_store,true) THEN RAISE EXCEPTION 'Нет доступа к операциям этой точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p_action,'') NOT IN ('start','abort','approve','record')
 THEN RAISE EXCEPTION 'Неверная операция возврата аванса'; END IF;
 manager:=wf_preorder_refund_manager(p_store);
 auth2:=coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')='aal2';
 fingerprint:=wf_digest(p);
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>action_key OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF st.id IS NULL OR NOT(st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Рабочая точка не принимает возвраты' USING ERRCODE='42501'; END IF;
 IF p_action='record' THEN
  SELECT id INTO shift_id FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL FOR SHARE;
  IF shift_id IS NULL THEN RAISE EXCEPTION 'Откройте смену перед отражением выплаты'; END IF;
  PERFORM 1 FROM "Customer" u JOIN "CustomerOrder" q ON q."customerId"=u.id WHERE q.id=req_order AND q."storeId"=p_store FOR KEY SHARE OF u;
 END IF;
 SELECT x.* INTO o FROM "CustomerOrder" x JOIN "PreorderIntake" m ON m."orderId"=x.id
  WHERE x.id=req_order AND x."storeId"=p_store AND x.kind='PREORDER' AND x.state IN ('WAITING','RESERVED','READY') AND x."customerId" IS NOT NULL FOR UPDATE OF x;
 IF NOT FOUND THEN RAISE EXCEPTION 'Открытый предзаказ не найден. После выдачи оформляется возврат товара' USING ERRCODE='42501'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 IF p_action='start' THEN
  IF note IS NULL OR length(note)>500 THEN RAISE EXCEPTION 'Укажите причину отмены (до 500 символов)'; END IF;
  IF wf_preorder_refund_open(o.id) THEN RAISE EXCEPTION 'Возврат по предзаказу уже открыт'; END IF;
  IF NOT EXISTS(SELECT FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL)
   THEN RAISE EXCEPTION 'Активных авансов нет'; END IF;
  IF EXISTS(SELECT FROM "Advance" x WHERE x."orderId"=o.id AND x."usedBy" IS NULL
    AND NOT EXISTS(SELECT FROM wf_preorder_refund_source(p_store,o."customerId",o.id,x.id)))
   THEN RAISE EXCEPTION 'Не найдена исходная оплата или её счёт отключён. Сначала нужна сверка'; END IF;
  INSERT INTO "PreorderCancellation"("orderId","openedBy",reason) VALUES(o.id,actor,note) RETURNING * INTO c;
  result:=jsonb_build_object('state','OPEN');
 ELSE
  SELECT * INTO c FROM "PreorderCancellation" x WHERE x.id=(p->>'caseId')::uuid AND x."orderId"=o.id AND x.state='OPEN' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Возврат уже закрыт или не относится к этому заказу'; END IF;
  IF p_action='abort' THEN
   IF NOT manager OR NOT auth2 THEN RAISE EXCEPTION 'Закрыть заявку без выплат может управляющий со вторым фактором' USING ERRCODE='42501'; END IF;
   IF note IS NULL OR length(note)>500 OR (p->'noPaymentMade') IS DISTINCT FROM 'true'::jsonb
    OR EXISTS(SELECT FROM "PreorderAdvanceRefund" WHERE "caseId"=c.id)
    THEN RAISE EXCEPTION 'Нужны причина и подтверждение, что ни одной выплаты не было'; END IF;
   UPDATE "PreorderCancellation" SET state='ABORTED',"finishedAt"=clock_timestamp(),"abortReason"=note WHERE id=c.id;
   result:=jsonb_build_object('state','ABORTED');
  ELSE
   SELECT * INTO a FROM "Advance" WHERE id=(p->>'advanceId')::uuid AND "orderId"=o.id AND "usedBy" IS NULL FOR UPDATE;
   IF NOT FOUND OR EXISTS(SELECT FROM "PreorderAdvanceRefund" WHERE "advanceId"=a.id) THEN RAISE EXCEPTION 'Этот аванс уже обработан или не найден'; END IF;
   SELECT * INTO STRICT src FROM wf_preorder_refund_source(p_store,o."customerId",o.id,a.id);
   binding:=wf_preorder_cash_refund_binding(c.id,a.id,src.amount);
   IF p_action='approve' THEN
    IF NOT manager OR NOT auth2 OR c."openedBy"=actor OR src.method<>'CASH' THEN
     RAISE EXCEPTION 'Наличный возврат согласует другой управляющий со вторым фактором' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS(SELECT FROM "WorkflowApproval" x WHERE x."storeId"=p_store AND x.purpose='CASH_REFUND' AND x.digest=wf_digest(binding)
      AND x."approvedBy"=actor AND x."expiresAt">clock_timestamp() AND x."usedAt" IS NULL) THEN
     INSERT INTO "WorkflowApproval"("storeId","approvedBy",purpose,digest,"expiresAt")
      VALUES(p_store,actor,'CASH_REFUND',wf_digest(binding),clock_timestamp()+interval '10 minutes');
    END IF;
    result:=jsonb_build_object('state','APPROVED');
   ELSE
    IF (p->'confirm') IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Подтвердите, что выплата уже выполнена'; END IF;
    IF src.method='CASH' THEN
     statement_id:=(p->>'statementId')::uuid;
     PERFORM wf_evidence(p_store,o."customerId",statement_id,'return_statement');
     IF EXISTS(SELECT FROM "PreorderAdvanceRefund" WHERE "statementId"=statement_id) THEN RAISE EXCEPTION 'Это вложение уже использовано'; END IF;
     SELECT x.id INTO approval FROM "WorkflowApproval" x JOIN "StoreRole" sr ON sr."storeId"=p_store AND sr."userId"=x."approvedBy" AND sr.role IN ('OWNER','MANAGER')
      JOIN "User" u ON u.id=x."approvedBy" AND u.active
      WHERE x."storeId"=p_store AND x.purpose='CASH_REFUND' AND x.digest=wf_digest(binding)
        AND x."approvedBy"<>actor AND x."expiresAt">clock_timestamp() AND x."usedAt" IS NULL
      ORDER BY x."expiresAt" DESC,x.id LIMIT 1;
     PERFORM wf_approval(p_store,'CASH_REFUND',binding||jsonb_build_object('approvalId',approval));
    ELSE
     IF NOT manager OR NOT auth2 THEN RAISE EXCEPTION 'Безналичный возврат отражает управляющий со вторым фактором' USING ERRCODE='42501'; END IF;
     refund_ref:=nullif(btrim(p->>'reference'),'');
     IF refund_ref IS NULL OR length(refund_ref)>120 THEN RAISE EXCEPTION 'Укажите номер выполненной операции возврата'; END IF;
     ref_hash:=wf_digest(jsonb_build_array(src.wallet,src.method,lower(refund_ref)));
     IF EXISTS(SELECT FROM "PreorderAdvanceRefund" WHERE "referenceHash"=ref_hash) THEN RAISE EXCEPTION 'Эта операция возврата уже учтена'; END IF;
    END IF;
    INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash","reversesId",reason)
     VALUES(p_store,shift_id,wf_number('ВА'),actor,o."customerId",'RETURN',-src.amount,p_request,fingerprint,src.receipt,c.reason)
     RETURNING id,number INTO ticket,num;
    INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","orderId",quantity,"unitPriceRub","netRub","originalLineId")
     VALUES(ticket,1,'PREPAYMENT','Возврат аванса по предзаказу',actor,o.id,1,src.amount,-src.amount,src.line);
    split:=wf_payment(p_store,ticket,o."customerId",jsonb_build_object('amount',-src.amount,'method',src.method,'walletId',src.wallet,'reference',refund_ref));
    INSERT INTO "FinancialTransaction"(kind,"receiptId","paymentId","userId","amountRub","reversesId",reason)
     VALUES('PREPAYMENT',ticket,split,actor,-src.amount,src.txn,'Возврат аванса по предзаказу');
    INSERT INTO "PreorderAdvanceRefund"("advanceId","caseId","receiptId","statementId","referenceHash") VALUES(a.id,c.id,ticket,statement_id,ref_hash);
    UPDATE "Advance" SET "usedBy"=ticket WHERE id=a.id;
    UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
    SELECT coalesce(sum("amountRub"),0) INTO pending FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL;
    IF pending=0 THEN
     FOR h IN SELECT * FROM "SerialReservation" WHERE "orderId"=o.id ORDER BY "serialId" LOOP
      SELECT * INTO STRICT unit FROM "ProductSerialItem" WHERE id=h."serialId" FOR UPDATE;
      DELETE FROM "SerialReservation" WHERE "serialId"=unit.id AND "orderId"=o.id RETURNING * INTO h;
      IF FOUND THEN
       IF h."storeId"<>p_store OR unit."warehouseId" IS DISTINCT FROM wf_wh(p_store,'RESERVED') OR unit.state<>'RESERVED'
        THEN RAISE EXCEPTION 'Состояние серийного резерва не соответствует точке'; END IF;
       PERFORM wf_move_serial(p_store,unit.id,h."previousState",wf_wh(p_store,'SHOWROOM'),'Отмена предзаказа с возвратом аванса');
      END IF;
     END LOOP;
     DELETE FROM "OrderBatchHold" b USING "OrderLine" l WHERE b."orderLineId"=l.id AND l."orderId"=o.id;
     UPDATE "CustomerOrder" SET state='CANCELLED' WHERE id=o.id;
     UPDATE "PreorderIntake" SET "cancelReason"=c.reason WHERE "orderId"=o.id;
     UPDATE "PreorderCancellation" SET state='COMPLETED',"finishedAt"=clock_timestamp() WHERE id=c.id;
    END IF;
    result:=jsonb_build_object('state',CASE WHEN pending=0 THEN 'COMPLETED' ELSE 'OPEN' END,
     'receiptId',ticket,'number',num,'refundRub',src.amount,'left',pending);
   END IF;
  END IF;
 END IF;
 result:=result||jsonb_build_object('id',o.id,'caseId',c.id);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,action_key,fingerprint,result);
 PERFORM wf_audit(p_store,'CustomerOrder',o.id,upper(action_key),note,null,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_preorder_cancellation_status(uuid,uuid),public.icase_preorder_advance_refund(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_preorder_cancellation_status(uuid,uuid),public.icase_preorder_advance_refund(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

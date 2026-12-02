BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "WooAdvanceRefund" (
 "orderId" uuid PRIMARY KEY REFERENCES "WooPaymentConfirmation",
 "referenceHash" text NOT NULL UNIQUE,
 "requestId" uuid NOT NULL UNIQUE,
 "receiptId" uuid NOT NULL UNIQUE REFERENCES "Receipt",
 "recordedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION wf_woo_guard_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.state IN ('COMPLETED','CANCELLED') AND NEW.state IS DISTINCT FROM OLD.state AND NEW.kind='WEB'
 AND EXISTS(SELECT FROM "WooOrderLink" w JOIN "WooPaymentObservation" p ON p."externalId"=w."externalId" AND p."storeId"=NEW."storeId"
    WHERE w."orderId"=NEW.id)
 AND NOT (NEW.state='COMPLETED'
   AND EXISTS(SELECT FROM "WooPaymentConfirmation" c JOIN "Advance" a ON a.id=c."advanceId"
     JOIN "Receipt" r ON r.id=a."usedBy"
     WHERE c."orderId"=NEW.id AND c."storeId"=NEW."storeId"
       AND r.state='DRAFT' AND r."storeId"=NEW."storeId" AND r."requestKey"=nullif(current_setting('icase.workflow_request',true),'')::uuid
       AND a."amountRub"=(SELECT sum(round(l.quantity*l."priceRub",2)) FROM "OrderLine" l WHERE l."orderId"=NEW.id))
   AND NOT EXISTS(SELECT FROM "WooOrderLink" w JOIN "WooPaymentObservation" p ON p."externalId"=w."externalId" AND p."storeId"=NEW."storeId"
      WHERE w."orderId"=NEW.id AND (p.report->>'kind'<>'payment_reported' OR p.report->>'currency'<>'RUB'
        OR (p.report->>'siteOrderTotal')::numeric IS DISTINCT FROM
          (SELECT sum(round(l.quantity*l."priceRub",2)) FROM "OrderLine" l WHERE l."orderId"=NEW.id))))
 AND NOT (NEW.state='CANCELLED' AND EXISTS(
    SELECT FROM "WooAdvanceRefund" x JOIN "WooPaymentConfirmation" c ON c."orderId"=x."orderId"
    JOIN "Advance" a ON a.id=c."advanceId" JOIN "Receipt" r ON r.id=x."receiptId" AND r.id=a."usedBy"
    WHERE x."orderId"=NEW.id AND c."storeId"=NEW."storeId" AND r."storeId"=NEW."storeId" AND r.state='DRAFT'
      AND r.kind='RETURN' AND x."requestId"=r."requestKey" AND r."requestKey"=nullif(current_setting('icase.workflow_request',true),'')::uuid))
 THEN RAISE EXCEPTION 'По интернет-заказу есть сообщение об оплате или возврате. Сначала требуется сверка.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION wf_woo_guard_wallet() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE dedicated boolean:=false;
BEGIN
 IF NEW."walletId" IS NOT NULL AND to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
   EXECUTE $q$SELECT EXISTS(SELECT FROM vault.decrypted_secrets WHERE name='icase_workflow_woo_online_wallet' AND decrypted_secret=$1)$q$
   INTO dedicated USING NEW."walletId"::text;
 END IF;
 IF dedicated AND NOT EXISTS(SELECT FROM "Receipt" r JOIN "WooPaymentConfirmation" c ON c."requestId"=r."requestKey"
   WHERE r.id=NEW."receiptId" AND r."storeId"=c."storeId" AND c."advanceId" IS NULL)
 AND NOT EXISTS(SELECT FROM "WooAdvanceRefund" x JOIN "WooPaymentConfirmation" c ON c."orderId"=x."orderId"
   JOIN "Advance" a ON a.id=c."advanceId" JOIN "PaymentSplit" source ON source.id=a."paymentId"
   JOIN "Receipt" r ON r.id=x."receiptId" AND r."storeId"=c."storeId"
   WHERE r.id=NEW."receiptId" AND r.kind='RETURN' AND r."requestKey"=x."requestId"
    AND source."walletId"=NEW."walletId" AND source.method=NEW.method AND NEW."amountRub"=-a."amountRub")
 THEN RAISE EXCEPTION 'Этот кошелёк используется только для сверенных онлайн-авансов.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.icase_woo_refund_advance(p_store uuid,p_task uuid,p_request uuid,p_reference text,p_amount numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); task "WorkflowTask"; o "CustomerOrder"; conf "WooPaymentConfirmation";
 a "Advance"; pay "PaymentSplit"; prior "WorkflowRequest"; outcome jsonb; ref_hash text; fingerprint text;
 external_id text; order_id uuid; client uuid; shift_id uuid; ticket uuid; num text; split uuid;
 source_txn uuid; source_line uuid; instance uuid; previous "SerialState"; from_state "OrderState";
 old_req text:=current_setting('icase.workflow_request',true);
BEGIN
 IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2' OR NOT EXISTS(
  SELECT FROM "Store" s JOIN "StoreRole" r ON r."storeId"=s.id AND r."userId"=actor
  JOIN "User" u ON u.id=actor AND u.active WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest"
  AND r.role IN ('OWNER','MANAGER'))
 THEN RAISE EXCEPTION 'Для возврата нужен владелец или управляющий этой точки со вторым фактором' USING ERRCODE='42501'; END IF;
 IF p_task IS NULL OR p_request IS NULL OR coalesce(p_reference,'') !~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{5,119}$'
  OR p_amount IS NULL OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<=0 OR p_amount<>round(p_amount,2)
  OR p_amount>99999999999999.99
 THEN RAISE EXCEPTION 'Укажите сумму и отдельный идентификатор возврата у провайдера' USING ERRCODE='23514'; END IF;
 ref_hash:=wf_digest(to_jsonb(p_reference));
 fingerprint:=wf_digest(jsonb_build_object('taskId',p_task,'referenceHash',ref_hash,'amount',round(p_amount,2)));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'woo_refund_advance' OR prior.digest<>fingerprint
  THEN RAISE EXCEPTION 'Ключ запроса уже привязан к другой операции' USING ERRCODE='23514'; END IF;
  RETURN prior.result;
 END IF;

 SELECT * INTO task FROM "WorkflowTask" WHERE id=p_task AND "storeId"=p_store AND key LIKE 'woo-payment-refund_reported-%';
 IF NOT FOUND THEN RAISE EXCEPTION 'Задача сверки возврата не найдена' USING ERRCODE='23514'; END IF;
 external_id:=task.detail->>'externalId';
 PERFORM pg_advisory_xact_lock(hashtextextended('woo-order:'||external_id,0));
 SELECT id INTO shift_id FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL FOR SHARE;
 IF shift_id IS NULL THEN RAISE EXCEPTION 'Откройте смену для отражения возврата' USING ERRCODE='23514'; END IF;
 SELECT ord.id,ord."customerId" INTO order_id,client FROM "WooOrderLink" link JOIN "CustomerOrder" ord ON ord.id=link."orderId"
  WHERE link."externalId"=external_id AND ord."storeId"=p_store AND ord.kind='WEB';
 IF client IS NULL THEN RAISE EXCEPTION 'Нет связанного заказа с клиентом' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM "Customer" WHERE id=client FOR UPDATE;
 SELECT * INTO STRICT o FROM "CustomerOrder" WHERE id=order_id FOR UPDATE;
 SELECT * INTO STRICT task FROM "WorkflowTask" WHERE id=p_task FOR UPDATE;
 SELECT * INTO conf FROM "WooPaymentConfirmation" WHERE "orderId"=o.id AND "storeId"=p_store;
 SELECT * INTO a FROM "Advance" WHERE id=conf."advanceId" AND "orderId"=o.id FOR UPDATE;
 IF o.state NOT IN ('WAITING','RESERVED','READY') OR o."customerId" IS DISTINCT FROM client OR a.id IS NULL OR a."usedBy" IS NOT NULL
  OR a."amountRub" IS DISTINCT FROM p_amount
  OR EXISTS(SELECT FROM "WooAdvanceRefund" x WHERE x."orderId"=o.id OR x."referenceHash"=ref_hash)
  OR EXISTS(SELECT FROM "WooPaymentConfirmation" x WHERE x."referenceHash"=ref_hash)
  OR task.detail->>'currency' IS DISTINCT FROM 'RUB' OR NOT EXISTS(
    SELECT FROM "WooPaymentObservation" e WHERE e."storeId"=p_store AND e."externalId"=external_id
     AND e.report->>'kind'='refund_reported' AND e.report->>'currency'='RUB')
 THEN RAISE EXCEPTION 'Допустим только полный возврат ранее отражённого онлайн-аванса до выдачи' USING ERRCODE='23514'; END IF;
 SELECT ps.* INTO pay FROM "PaymentSplit" ps JOIN "Receipt" r ON r.id=ps."receiptId"
 WHERE ps.id=a."paymentId" AND ps.method IN ('ACQUIRING','SBP') AND ps."amountRub"=a."amountRub"
  AND ps."feeRub"=0 AND r."storeId"=p_store AND r."customerId"=client AND r.state='POSTED' AND r.kind='CHECKOUT';
 IF pay.id IS NULL THEN RAISE EXCEPTION 'Исходная оплата не найдена' USING ERRCODE='23514'; END IF;
 SELECT l.id INTO STRICT source_line FROM "ReceiptItem" l WHERE l."receiptId"=pay."receiptId" AND l."orderId"=o.id AND l.kind='PREPAYMENT';
 SELECT x.id INTO STRICT source_txn FROM "FinancialTransaction" x WHERE x."receiptId"=pay."receiptId" AND x."paymentId"=pay.id
  AND x.kind='PREPAYMENT' AND x."amountRub"=p_amount;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash","reversesId",reason)
 VALUES(p_store,shift_id,wf_number('ВА'),actor,client,'RETURN',-p_amount,p_request,fingerprint,pay."receiptId",'Подтверждённый возврат онлайн-аванса')
 RETURNING id,number INTO ticket,num;
 INSERT INTO "WooAdvanceRefund"("orderId","referenceHash","requestId","receiptId") VALUES(o.id,ref_hash,p_request,ticket);
 -- This is a reversal of a liability, not a merchandise return or negative sale.
 INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","orderId",quantity,"unitPriceRub","netRub","originalLineId")
 VALUES(ticket,1,'PREPAYMENT','Возврат онлайн-аванса',actor,o.id,1,p_amount,-p_amount,source_line);
 split:=wf_payment(p_store,ticket,client,jsonb_build_object('amount',-p_amount,'method',pay.method,'walletId',pay."walletId"));
 INSERT INTO "FinancialTransaction"(kind,"receiptId","paymentId","userId","amountRub","reversesId",reason)
 VALUES('PREPAYMENT',ticket,split,actor,-p_amount,source_txn,'Возврат онлайн-аванса');

 FOR instance IN SELECT "serialId" FROM "SerialReservation" WHERE "orderId"=o.id AND "storeId"=p_store ORDER BY "serialId" LOOP
  PERFORM 1 FROM "ProductSerialItem" WHERE id=instance FOR UPDATE;
  DELETE FROM "SerialReservation" WHERE "serialId"=instance AND "orderId"=o.id RETURNING "previousState" INTO previous;
  IF FOUND THEN PERFORM wf_move_serial(p_store,instance,previous,wf_wh(p_store,'SHOWROOM'),'Возврат аванса до выдачи'); END IF;
 END LOOP;
 DELETE FROM "OrderBatchHold" h USING "OrderLine" l WHERE h."orderLineId"=l.id AND l."orderId"=o.id;
 UPDATE "Advance" SET "usedBy"=ticket WHERE id=a.id AND "usedBy" IS NULL;
 from_state:=o.state;
 UPDATE "CustomerOrder" SET state='CANCELLED' WHERE id=o.id;
 UPDATE "WooOrderLink" SET cancelled=true WHERE "externalId"=external_id AND "orderId"=o.id;
 UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
 UPDATE "WorkflowTask" SET "closedAt"=clock_timestamp()
  WHERE "storeId"=p_store AND key IN ('woo-payment-refund_reported-'||external_id,'woo-payment-cancel_after_payment-'||external_id);
 PERFORM wf_audit(p_store,'CustomerOrder',o.id,'WOO_ADVANCE_REFUNDED',null,jsonb_build_object('state',from_state),
   jsonb_build_object('state','CANCELLED','receiptId',ticket,'refundRub',p_amount,'referenceHash',ref_hash));
 outcome:=jsonb_build_object('receiptId',ticket,'number',num,'refundRub',p_amount,'state','CANCELLED');
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result)
 VALUES(p_request,p_store,actor,'woo_refund_advance',fingerprint,outcome);
 PERFORM set_config('icase.workflow_request',coalesce(old_req,''),true);
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.icase_woo_refund_advance(uuid,uuid,uuid,text,numeric) FROM PUBLIC;
DO $access$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON FUNCTION public.icase_woo_refund_advance(uuid,uuid,uuid,text,numeric) FROM anon; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN GRANT EXECUTE ON FUNCTION public.icase_woo_refund_advance(uuid,uuid,uuid,text,numeric) TO authenticated; END IF;
END $access$;
COMMIT;

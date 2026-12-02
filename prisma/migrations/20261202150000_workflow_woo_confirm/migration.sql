BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "WooPaymentConfirmation" (
 "orderId" uuid PRIMARY KEY REFERENCES "CustomerOrder",
 "storeId" uuid NOT NULL REFERENCES "Store",
 "referenceHash" text NOT NULL UNIQUE, "requestId" uuid NOT NULL UNIQUE,
 "advanceId" uuid UNIQUE REFERENCES "Advance",
 "confirmedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION wf_woo_guard_advance() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE s uuid;
BEGIN
 SELECT o."storeId" INTO s FROM "CustomerOrder" o WHERE o.id=NEW."orderId" FOR UPDATE;
 IF EXISTS(SELECT FROM "WooOrderLink" w JOIN "WooPaymentObservation" p ON p."externalId"=w."externalId" AND p."storeId"=s
    WHERE w."orderId"=NEW."orderId")
 AND NOT EXISTS(SELECT FROM "WooPaymentConfirmation" c
    JOIN "PaymentSplit" ps ON ps.id=NEW."paymentId" JOIN "Receipt" r ON r.id=ps."receiptId"
    WHERE c."orderId"=NEW."orderId" AND c."storeId"=s AND c."advanceId" IS NULL
      AND r."storeId"=s AND r."requestKey"=c."requestId")
 THEN RAISE EXCEPTION 'По интернет-заказу есть сообщение об оплате или возврате. Сначала требуется сверка.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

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
 THEN RAISE EXCEPTION 'По интернет-заказу есть сообщение об оплате или возврате. Сначала требуется сверка.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION wf_woo_guard_return() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.kind='REFUND' AND EXISTS(SELECT FROM "ReceiptItem" src JOIN "WooPaymentConfirmation" c ON c."orderId"=src."orderId"
   WHERE src.id=NEW."originalLineId" AND c."advanceId" IS NOT NULL)
 THEN RAISE EXCEPTION 'Возврат подтверждённой онлайн-оплаты оформляется отдельно.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_woo_guard_return() FROM PUBLIC;
CREATE TRIGGER woo_return_guard BEFORE INSERT ON "ReceiptItem" FOR EACH ROW EXECUTE FUNCTION wf_woo_guard_return();

CREATE FUNCTION wf_woo_holds_live(p_store uuid,p_order uuid,p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "OrderLine" l WHERE l."orderId"=p_order)
 AND NOT EXISTS(SELECT FROM "OrderLine" l WHERE l."orderId"=p_order AND NOT (
  EXISTS(SELECT FROM "SerialReservation" sr WHERE sr."orderId"=p_order AND sr."storeId"=p_store AND sr."serialId"=l."serialId" AND sr."expiresAt">p_at)
  OR EXISTS(SELECT FROM "OrderBatchHold" h WHERE h."orderLineId"=l.id AND h."warehouseId"=wf_wh(p_store,'SHOWROOM')
    AND h.quantity=l.quantity AND h."expiresAt">p_at)))
$$;
REVOKE ALL ON FUNCTION wf_woo_holds_live(uuid,uuid,timestamptz) FROM PUBLIC;

CREATE FUNCTION wf_woo_guard_wallet() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE dedicated boolean:=false;
BEGIN
 IF NEW."walletId" IS NOT NULL AND to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
   EXECUTE $q$SELECT EXISTS(SELECT FROM vault.decrypted_secrets WHERE name='icase_workflow_woo_online_wallet' AND decrypted_secret=$1)$q$
   INTO dedicated USING NEW."walletId"::text;
 END IF;
 IF dedicated AND NOT EXISTS(SELECT FROM "Receipt" r JOIN "WooPaymentConfirmation" c ON c."requestId"=r."requestKey"
   WHERE r.id=NEW."receiptId" AND r."storeId"=c."storeId" AND c."advanceId" IS NULL)
 THEN RAISE EXCEPTION 'Этот кошелёк используется только для сверенных онлайн-авансов.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_woo_guard_wallet() FROM PUBLIC;
CREATE TRIGGER woo_wallet_guard BEFORE INSERT ON "PaymentSplit" FOR EACH ROW EXECUTE FUNCTION wf_woo_guard_wallet();

CREATE FUNCTION wf_woo_confirm(p_store uuid,p_task uuid,p_request uuid,p_reference text,p_wallet uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); task "WorkflowTask"; o "CustomerOrder"; w "Wallet"; prior "WorkflowRequest"; end_result jsonb;
 ref_hash text; fingerprint text; client uuid; order_id uuid; external_id text; total numeric;
 ticket uuid; advance_id uuid; method text; old_req text:=current_setting('icase.workflow_request',true);
BEGIN
 IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2'
 THEN RAISE EXCEPTION 'Подтвердите вход вторым фактором' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM "Store" s JOIN "StoreRole" r ON r."storeId"=s.id AND r."userId"=actor
  JOIN "User" u ON u.id=actor AND u.active WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest"
  AND r.role IN ('OWNER','MANAGER')) THEN RAISE EXCEPTION 'Нет доступа к сверке оплаты этой точки' USING ERRCODE='42501'; END IF;
 IF p_task IS NULL OR p_request IS NULL OR coalesce(p_reference,'') !~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{5,119}$'
 THEN RAISE EXCEPTION 'Укажите идентификатор операции из кабинета платёжного провайдера' USING ERRCODE='23514'; END IF;
 ref_hash:=wf_digest(to_jsonb(p_reference));
 fingerprint:=wf_digest(jsonb_build_object('taskId',p_task,'referenceHash',ref_hash));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'woo_confirm_payment' OR prior.digest<>fingerprint
  THEN RAISE EXCEPTION 'Ключ запроса уже привязан к другой операции' USING ERRCODE='23514'; END IF;
  RETURN prior.result;
 END IF;
 IF p_wallet IS NULL OR NOT EXISTS(SELECT FROM "Wallet" WHERE id=p_wallet AND "storeId"=p_store AND active AND currency='RUB'
   AND kind IN ('ACQUIRING','SBP') AND "feeBps"=0)
 THEN RAISE EXCEPTION 'Настройте отдельный кошелёк онлайн-оплат без расчётной комиссии' USING ERRCODE='23514'; END IF;
 SELECT * INTO task FROM "WorkflowTask" WHERE id=p_task AND "storeId"=p_store AND key LIKE 'woo-payment-payment_reported-%';
 IF NOT FOUND THEN RAISE EXCEPTION 'Задача сверки не найдена' USING ERRCODE='23514'; END IF;
 external_id:=task.detail->>'externalId';
 PERFORM pg_advisory_xact_lock(hashtextextended('woo-order:'||external_id,0));
 PERFORM 1 FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Откройте смену для отражения подтверждённого аванса' USING ERRCODE='23514'; END IF;
 SELECT ord.id,ord."customerId" INTO order_id,client FROM "WooOrderLink" link JOIN "CustomerOrder" ord ON ord.id=link."orderId"
  WHERE link."externalId"=external_id AND ord."storeId"=p_store AND ord.kind='WEB';
 IF client IS NULL THEN RAISE EXCEPTION 'Нет связанного заказа с клиентом' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM "Customer" WHERE id=client FOR UPDATE;
 SELECT * INTO STRICT o FROM "CustomerOrder" WHERE id=order_id FOR UPDATE;
 SELECT * INTO STRICT task FROM "WorkflowTask" WHERE id=p_task FOR UPDATE;
 SELECT * INTO STRICT w FROM "Wallet" WHERE id=p_wallet AND "storeId"=p_store AND active AND currency='RUB'
  AND kind IN ('ACQUIRING','SBP') AND "feeBps"=0 FOR UPDATE;
 method:=w.kind::text;
 SELECT sum(round(l.quantity*l."priceRub",2)) INTO total FROM "OrderLine" l WHERE l."orderId"=o.id;
 IF o.state NOT IN ('READY','RESERVED') OR o."customerId" IS DISTINCT FROM client OR total IS NULL OR total<=0
    OR task.detail->>'reason' IS DISTINCT FROM 'matches_order' OR task.detail->>'currency' IS DISTINCT FROM 'RUB'
    OR (task.detail->>'siteOrderTotal')::numeric IS DISTINCT FROM total
    OR EXISTS(SELECT FROM "WooPaymentObservation" e WHERE e."storeId"=p_store AND e."externalId"=external_id
       AND (e.report->>'kind'<>'payment_reported' OR e.report->>'currency'<>'RUB'
         OR (e.report->>'siteOrderTotal')::numeric IS DISTINCT FROM total))
    OR EXISTS(SELECT FROM "Advance" WHERE "orderId"=o.id)
    OR EXISTS(SELECT FROM "WooPaymentConfirmation" c WHERE c."orderId"=o.id OR c."referenceHash"=ref_hash)
 THEN RAISE EXCEPTION 'Оплату нельзя провести: проверьте заказ, выписку, расхождения и прежние авансы' USING ERRCODE='23514'; END IF;
 IF NOT wf_woo_holds_live(p_store,o.id,clock_timestamp()) THEN
   RAISE EXCEPTION 'Проверьте действующие резервы всех позиций' USING ERRCODE='23514';
 END IF;
 INSERT INTO "WooPaymentConfirmation"("orderId","storeId","referenceHash","requestId") VALUES(o.id,p_store,ref_hash,p_request);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 end_result:=wf_advance(p_store,p_request,jsonb_build_object('orderId',o.id,'payment',jsonb_build_object(
    'amount',total,'method',method,'walletId',w.id)));
 IF NOT wf_woo_holds_live(p_store,o.id,clock_timestamp()) THEN
   RAISE EXCEPTION 'Резерв изменился во время сверки, аванс не проведён' USING ERRCODE='23514';
 END IF;
 ticket:=(end_result->>'receiptId')::uuid;
 SELECT a.id INTO STRICT advance_id FROM "Advance" a JOIN "PaymentSplit" ps ON ps.id=a."paymentId"
  WHERE a."orderId"=o.id AND ps."receiptId"=ticket;
 UPDATE "WooPaymentConfirmation" SET "advanceId"=advance_id WHERE "orderId"=o.id;
 UPDATE "WorkflowTask" SET "closedAt"=clock_timestamp() WHERE id=p_task;
 PERFORM wf_audit(p_store,'CustomerOrder',o.id,'WOO_PAYMENT_CONFIRMED',null,null,
   jsonb_build_object('receiptId',ticket,'amountRub',total,'referenceHash',ref_hash));
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result)
 VALUES(p_request,p_store,actor,'woo_confirm_payment',fingerprint,end_result);
 PERFORM set_config('icase.workflow_request',coalesce(old_req,''),true);
 RETURN end_result;
END $$;
REVOKE ALL ON FUNCTION wf_woo_confirm(uuid,uuid,uuid,text,uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_woo_confirm_payment(p_store uuid,p_task uuid,p_request uuid,p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE wallet_id uuid;
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
  EXECUTE $q$SELECT decrypted_secret::uuid FROM vault.decrypted_secrets WHERE name='icase_workflow_woo_online_wallet'$q$ INTO wallet_id;
 END IF;
 RETURN wf_woo_confirm(p_store,p_task,p_request,p_reference,wallet_id);
END $$;
REVOKE ALL ON FUNCTION public.icase_woo_confirm_payment(uuid,uuid,uuid,text) FROM PUBLIC;
DO $access$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON FUNCTION public.icase_woo_confirm_payment(uuid,uuid,uuid,text) FROM anon; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN GRANT EXECUTE ON FUNCTION public.icase_woo_confirm_payment(uuid,uuid,uuid,text) TO authenticated; END IF;
END $access$;
CREATE OR REPLACE FUNCTION wf_woo_receive(p_store uuid,p_actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE external_id text:=p->>'externalId'; op text:=p->>'operation';
 o "CustomerOrder"; kind text:=p->>'kind'; currency text:=p->>'currency'; total numeric; expected numeric;
 refunds int; paid_utc text:=p->>'paidAtUtc'; reason text; observation jsonb; fingerprint text;
BEGIN
 IF external_id IS NULL OR external_id !~ '^[1-9][0-9]{0,18}$' THEN
   RAISE EXCEPTION 'Invalid WooCommerce order' USING ERRCODE='23514';
 END IF;
 IF NOT EXISTS(SELECT FROM "Store" s JOIN "StoreRole" r ON r."storeId"=s.id AND r."userId"=p_actor
   JOIN "User" u ON u.id=r."userId" AND u.active JOIN "RolePermission" perm ON perm.role=r.role AND perm.permission='reserve'
   WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest" AND s.name !~* '^QA-')
 THEN RAISE EXCEPTION 'Store or integration account unavailable' USING ERRCODE='42501'; END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('woo-order:'||external_id,0));
 IF op IS DISTINCT FROM 'observe_payment' THEN
   IF op NOT IN ('reserve','cancel') OR op IS NULL THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='23514'; END IF;
   SELECT e.report INTO observation FROM "WooPaymentObservation" e WHERE e."storeId"=p_store AND e."externalId"=external_id
    ORDER BY e."seenAt",e.digest LIMIT 1;
   IF NOT FOUND THEN RETURN wf_woo_intake(p_store,p_actor,p); END IF;
   IF op<>'cancel' THEN RETURN jsonb_build_object('state','PAYMENT_REVIEW','reviewRequired',true); END IF;
   -- A cancellation payload sometimes no longer carries the original payment timestamp.
   kind:='cancel_after_payment';
   currency:=observation->>'currency';
   paid_utc:=observation->>'paidAtUtc';
   p:=jsonb_build_object('total',observation->>'siteOrderTotal','refundCount',observation->'refundCount');
 END IF;

 IF kind IS NULL OR kind NOT IN ('payment_reported','refund_reported','cancel_after_payment')
   OR currency IS NULL OR currency !~ '^[A-Z]{3}$'
   OR coalesce(p->>'total','') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
   OR coalesce(p->>'refundCount','') !~ '^[0-9]{1,4}$'
   OR (paid_utc IS NOT NULL AND paid_utc !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$')
 THEN RAISE EXCEPTION 'Invalid payment observation' USING ERRCODE='23514'; END IF;
 total:=(p->>'total')::numeric; refunds:=(p->>'refundCount')::int;
 fingerprint:=wf_digest(jsonb_build_object('kind',kind,'currency',currency,'total',round(total,2),'paidAtUtc',paid_utc,'refundCount',refunds));
 SELECT ord.* INTO o FROM "WooOrderLink" w JOIN "CustomerOrder" ord ON ord.id=w."orderId"
 WHERE w."externalId"=external_id AND ord."storeId"=p_store FOR UPDATE OF ord;
 IF o.id IS NOT NULL THEN
   SELECT sum(round(quantity*"priceRub",2)) INTO expected FROM "OrderLine" WHERE "orderId"=o.id;
 END IF;
 reason:=CASE
  WHEN kind='refund_reported' THEN 'refund_reported'
  WHEN kind='cancel_after_payment' THEN 'cancel_after_payment'
  WHEN o.id IS NULL THEN 'order_missing'
  WHEN o.state IN ('COMPLETED','CANCELLED') THEN 'order_closed'
  WHEN currency<>'RUB' THEN 'currency_mismatch'
  WHEN expected IS DISTINCT FROM total THEN 'amount_mismatch'
  ELSE 'matches_order' END;
 observation:=jsonb_build_object('externalId',external_id,'kind',kind,'currency',currency,'siteOrderTotal',round(total,2),
    'expectedRub',expected,'crmOrderNumber',o.number,'reason',reason,'paidAtUtc',paid_utc,'refundCount',refunds);
 INSERT INTO "WooPaymentObservation"("storeId","externalId",digest,report) VALUES(p_store,external_id,fingerprint,observation)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
   RETURN jsonb_build_object('state','PAYMENT_REVIEW','reviewRequired',true,'replayed',true);
 END IF;
 PERFORM wf_task(p_store,'woo-payment-'||kind||'-'||external_id,'Сверить интернет-заказ №'||external_id,observation);
 RETURN jsonb_build_object('state','PAYMENT_REVIEW','reviewRequired',true,'replayed',false);
END $$;

COMMIT;

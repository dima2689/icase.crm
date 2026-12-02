BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
ALTER TABLE "WooAdvanceRefund" DROP CONSTRAINT "WooAdvanceRefund_pkey", DROP CONSTRAINT "WooAdvanceRefund_receiptId_key", ADD PRIMARY KEY ("receiptId");
CREATE INDEX woo_refund_order ON "WooAdvanceRefund"("orderId");

CREATE FUNCTION wf_woo_receipt_incremental(p_receipt uuid,p_order uuid,p_amount numeric) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "Receipt" r WHERE r.id=p_receipt AND r.state='POSTED'
  AND r.kind='CHECKOUT' AND r.total>=0
  AND r.total=(SELECT coalesce(sum(i."netRub"),0) FROM "ReceiptItem" i WHERE i."receiptId"=r.id AND i.kind='SALE_ITEM')
  AND r.total=(SELECT coalesce(sum(p."amountRub"),0) FROM "PaymentSplit" p WHERE p."receiptId"=r.id))
 AND NOT EXISTS(SELECT FROM "PaymentSplit" p WHERE p."receiptId"=p_receipt
   AND (p.method NOT IN ('CASH','ACQUIRING','SBP','TRANSFER') OR p."amountRub"<=0))
 AND NOT EXISTS(SELECT FROM "ReceiptItem" i WHERE i."receiptId"=p_receipt AND NOT (
   (i.kind='SITE_ORDER_COMPLETE' AND i."orderId" IS NOT DISTINCT FROM p_order AND i."netRub"=0)
   OR (i.kind='SALE_ITEM' AND i."netRub">=0 AND i."prepaidRub"=0 AND i."orderId" IS NULL)))
 AND coalesce((SELECT sum(i."prepaidRub") FROM "ReceiptItem" i
   WHERE i."receiptId"=p_receipt AND i.kind='SITE_ORDER_COMPLETE' AND i."orderId"=p_order)=p_amount,false)
 AND NOT EXISTS(SELECT FROM "ReceiptItem" original JOIN "ReceiptItem" refunded ON refunded."originalLineId"=original.id
   WHERE original."receiptId"=p_receipt AND original."orderId"=p_order AND original.kind='SITE_ORDER_COMPLETE'
    AND NOT EXISTS(SELECT FROM "WooAdvanceRefund" x JOIN "Receipt" rr ON rr.id=x."receiptId"
     WHERE x."orderId"=p_order AND rr.id=refunded."receiptId" AND rr.state='POSTED' AND rr."reversesId"=p_receipt))
 AND NOT EXISTS(SELECT FROM "Receipt" r WHERE r."reversesId"=p_receipt AND r.state='POSTED' AND r.kind<>'RETURN')
$$;
REVOKE ALL ON FUNCTION wf_woo_receipt_incremental(uuid,uuid,numeric) FROM PUBLIC;

CREATE FUNCTION wf_woo_refund_balance(p_receipt uuid,p_order uuid)
RETURNS TABLE("lineId" uuid, quantity numeric, amount numeric, cost numeric)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT original.id,coalesce(sum(refunded.quantity),0),coalesce(sum(-refunded."netRub"),0),coalesce(sum(refunded."costRub"),0)
 FROM "ReceiptItem" original LEFT JOIN "ReceiptItem" refunded
  ON refunded."originalLineId"=original.id AND refunded.kind='REFUND'
  AND EXISTS(SELECT FROM "WooAdvanceRefund" x JOIN "Receipt" r ON r.id=x."receiptId"
   WHERE x."orderId"=p_order AND r.id=refunded."receiptId" AND r.state='POSTED' AND r."reversesId"=p_receipt)
 WHERE original."receiptId"=p_receipt AND original."orderId"=p_order AND original.kind='SITE_ORDER_COMPLETE'
 GROUP BY original.id
$$;
REVOKE ALL ON FUNCTION wf_woo_refund_balance(uuid,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.icase_woo_pickup_refund_lines(p_store uuid,p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE answer jsonb;
BEGIN
 IF NOT wf_woo_pickup_refund_allowed(p_store)
 THEN RAISE EXCEPTION 'Нет доступа к возврату этой точки' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('orderNumber',o.number,'receiptNumber',r.number,
  'mixed',EXISTS(SELECT FROM "ReceiptItem" extra WHERE extra."receiptId"=r.id AND extra.kind='SALE_ITEM'),'lines',
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'quantity',l.quantity-bal.quantity,'serial',l."serialId" IS NOT NULL) ORDER BY l.position)
    FROM "ReceiptItem" l JOIN wf_woo_refund_balance(r.id,o.id) bal ON bal."lineId"=l.id
    WHERE l.quantity>bal.quantity),'[]'::jsonb)) INTO answer
 FROM "WorkflowTask" t JOIN "WooOrderLink" w ON w."externalId"=t.detail->>'externalId'
 JOIN "CustomerOrder" o ON o.id=w."orderId" AND o."storeId"=p_store AND o.state='COMPLETED'
 JOIN "WooPaymentConfirmation" c ON c."orderId"=o.id
 JOIN "Advance" a ON a.id=c."advanceId" AND a."orderId"=o.id
 JOIN "Receipt" r ON r.id=a."usedBy" AND r."storeId"=p_store AND r.state='POSTED' AND r.kind='CHECKOUT'
 WHERE t.id=p_task AND t."storeId"=p_store AND t.key LIKE 'woo-payment-refund_reported-%'
 AND wf_woo_receipt_incremental(r.id,o.id,a."amountRub")
 AND EXISTS(SELECT FROM wf_woo_refund_balance(r.id,o.id) b JOIN "ReceiptItem" i ON i.id=b."lineId" AND i.quantity>b.quantity);
 IF answer IS NULL AND EXISTS(SELECT FROM "WorkflowTask" t JOIN "WooOrderLink" w ON w."externalId"=t.detail->>'externalId'
  JOIN "CustomerOrder" o ON o.id=w."orderId" AND o."storeId"=p_store AND o.state='COMPLETED'
  WHERE t.id=p_task AND t."storeId"=p_store AND t.key LIKE 'woo-payment-refund_reported-%')
 THEN RETURN '{"unsupported":true}'::jsonb; END IF;
 RETURN answer;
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
    AND source."walletId"=NEW."walletId" AND source.method=NEW.method
    AND NEW."amountRub"=r.total AND NEW."amountRub"<0 AND NEW."amountRub">=-a."amountRub")
 THEN RAISE EXCEPTION 'Этот кошелёк используется только для сверенных онлайн-авансов.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.icase_woo_refund_selected(p_store uuid,p_task uuid,p_request uuid,p_reference text,p_amount numeric,p_selection jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); task "WorkflowTask"; o "CustomerOrder"; conf "WooPaymentConfirmation"; a "Advance"; pay "PaymentSplit";
 prior "WorkflowRequest"; src "Receipt"; l "ReceiptItem"; track "Tracking";
 ref_hash text; fingerprint text; external_id text; order_id uuid; client uuid; shift_id uuid;
 ticket uuid; num text; split uuid; doc uuid; row_id uuid; warehouse uuid; lot uuid; position_no int:=0;
 qty numeric; prior_qty numeric; prior_amount numeric; prior_cost numeric; part numeric; cost_part numeric;
 calculated numeric:=0; remaining boolean; outcome jsonb; old_req text:=current_setting('icase.workflow_request',true);
BEGIN
 IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2' OR NOT wf_woo_pickup_refund_allowed(p_store)
 THEN RAISE EXCEPTION 'Для возврата нужен владелец или управляющий этой точки со вторым фактором' USING ERRCODE='42501'; END IF;
 IF p_task IS NULL OR p_request IS NULL OR coalesce(p_reference,'') !~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{5,119}$'
  OR p_amount IS NULL OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<=0 OR p_amount<>round(p_amount,2)
  OR p_amount>9999999999.99 OR jsonb_typeof(p_selection) IS DISTINCT FROM 'object' OR octet_length(p_selection::text)>24000 OR p_selection='{}'::jsonb
 THEN RAISE EXCEPTION 'Укажите сумму, идентификатор возврата и принятые позиции' USING ERRCODE='23514'; END IF;
 ref_hash:=wf_digest(to_jsonb(p_reference));
 fingerprint:=wf_digest(jsonb_build_object('taskId',p_task,'referenceHash',ref_hash,'amount',round(p_amount,2),'selection',p_selection));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'woo_refund_selected' OR prior.digest<>fingerprint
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
 IF o.state<>'COMPLETED' OR o."customerId" IS DISTINCT FROM client OR a."usedBy" IS NULL OR a."amountRub" IS NULL OR p_amount>a."amountRub"
  OR EXISTS(SELECT FROM "WooAdvanceRefund" x WHERE x."referenceHash"=ref_hash)
  OR EXISTS(SELECT FROM "WooPaymentConfirmation" x WHERE x."referenceHash"=ref_hash)
  OR task.detail->>'currency' IS DISTINCT FROM 'RUB' OR NOT EXISTS(
    SELECT FROM "WooPaymentObservation" e WHERE e."storeId"=p_store AND e."externalId"=external_id
     AND e.report->>'kind'='refund_reported' AND e.report->>'currency'='RUB')
 THEN RAISE EXCEPTION 'Допустим только возврат выданного онлайн-заказа с подтверждённой оплатой' USING ERRCODE='23514'; END IF;
 SELECT * INTO src FROM "Receipt" r WHERE r.id=a."usedBy" AND r."storeId"=p_store AND r.state='POSTED'
  AND r.kind='CHECKOUT' AND r."customerId"=client FOR UPDATE;
 IF src.id IS NULL OR NOT wf_woo_receipt_incremental(src.id,o.id,a."amountRub")
 THEN RAISE EXCEPTION 'Состав чека, способ расчёта или история возвратов требуют отдельной сверки' USING ERRCODE='23514'; END IF;
 SELECT ps.* INTO pay FROM "PaymentSplit" ps JOIN "Receipt" r ON r.id=ps."receiptId"
 WHERE ps.id=a."paymentId" AND ps.method IN ('ACQUIRING','SBP') AND ps."amountRub"=a."amountRub" AND ps."feeRub"=0
  AND r."storeId"=p_store AND r."customerId"=client AND r.state='POSTED' AND r.kind='CHECKOUT';
 IF pay.id IS NULL THEN RAISE EXCEPTION 'Исходная онлайн-оплата не найдена' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT FROM jsonb_each(p_selection) x WHERE NOT EXISTS(SELECT FROM wf_woo_refund_balance(src.id,o.id) b WHERE b."lineId"::text=x.key)
    OR jsonb_typeof(x.value)<>'object' OR coalesce(x.value->>'quantity','') !~ '^[1-9][0-9]{0,8}$'
    OR length(coalesce(x.value->>'code',''))>80)
 THEN RAISE EXCEPTION 'Проверьте выбранные позиции и количество' USING ERRCODE='23514'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash","reversesId",reason)
 VALUES(p_store,shift_id,wf_number('ВЗ'),actor,client,'RETURN',-p_amount,p_request,fingerprint,src.id,'Подтверждённый возврат выданного онлайн-заказа')
 RETURNING id,number INTO ticket,num;
 INSERT INTO "WooAdvanceRefund"("orderId","referenceHash","requestId","receiptId") VALUES(o.id,ref_hash,p_request,ticket);
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","shiftId")
 VALUES(p_store,wf_number('Д'),'RETURN',actor,shift_id) RETURNING id INTO doc;
 FOR l IN SELECT * FROM "ReceiptItem"
  WHERE "receiptId"=src.id AND "orderId"=o.id AND kind='SITE_ORDER_COMPLETE' AND p_selection ? id::text
  ORDER BY "variantId", "serialId", id LOOP
  SELECT m.tracking INTO STRICT track FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId" WHERE v.id=l."variantId";
  SELECT b.quantity,b.amount,b.cost INTO STRICT prior_qty,prior_amount,prior_cost
   FROM wf_woo_refund_balance(src.id,o.id) b WHERE b."lineId"=l.id;
  qty:=(p_selection->(l.id::text)->>'quantity')::numeric;
  IF prior_qty+qty>l.quantity OR track NOT IN ('SERIALIZED','BATCH_FIFO') OR (track='SERIALIZED' AND qty<>1)
  THEN RAISE EXCEPTION 'Количество превышает остаток по исходному чеку' USING ERRCODE='23514'; END IF;
  part:=round(l."prepaidRub"*(prior_qty+qty)/l.quantity,2)-prior_amount;
  cost_part:=round(l."costRub"*(prior_qty+qty)/l.quantity,2)-prior_cost;
  IF part<0 OR cost_part<0 THEN RAISE EXCEPTION 'История возвратов требует отдельной сверки' USING ERRCODE='23514'; END IF;
  calculated:=calculated+part;
  position_no:=position_no+1; lot:=null;
  INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","orderId","variantId","serialId","originalLineId",quantity,"unitPriceRub","netRub","costRub")
  VALUES(ticket,position_no,'REFUND',l.name,actor,o.id,l."variantId",l."serialId",l.id,qty,l."unitPriceRub",-part,cost_part)
  RETURNING id INTO row_id;
  IF track='SERIALIZED' THEN
    IF NOT EXISTS(SELECT FROM "SerialIdentifier" WHERE "serialId"=l."serialId" AND value=wf_identifier(p_selection->(l.id::text)->>'code'))
    THEN RAISE EXCEPTION 'IMEI или серийный номер не совпадает с исходным чеком' USING ERRCODE='23514'; END IF;
    warehouse:=wf_wh(p_store,'QUARANTINE_USED');
    PERFORM wf_move_serial(p_store,l."serialId",'RETURNED',warehouse,'Возврат выданного онлайн-заказа');
    PERFORM wf_move_serial(p_store,l."serialId",'QUARANTINE',warehouse,'Проверка возвращённого устройства');
  ELSE
    warehouse:=wf_wh(p_store,'SHOWROOM');
    PERFORM wf_lock_variant(warehouse,l."variantId");
    INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
    VALUES(l."variantId",warehouse,doc,clock_timestamp(),qty,qty,cost_part,'RUB',1,cost_part/qty,cost_part) RETURNING id INTO lot;
  END IF;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId","batchId","receiptLineId",quantity,"costRub")
  VALUES(doc,warehouse,l."variantId",l."serialId",lot,row_id,qty,cost_part);
 END LOOP;
 IF calculated<>p_amount THEN RAISE EXCEPTION 'Сумма возврата по выбранным позициям % ₽',calculated USING ERRCODE='23514'; END IF;
 split:=wf_payment(p_store,ticket,client,jsonb_build_object('amount',-p_amount,'method',pay.method,'walletId',pay."walletId"));
 INSERT INTO "FinancialTransaction"(kind,"receiptId","documentId","paymentId","userId","amountRub",reason)
 VALUES('REFUND',ticket,doc,split,actor,-p_amount,'Возврат выданного онлайн-заказа');
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=clock_timestamp() WHERE id=doc;
 UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
 UPDATE "WorkflowTask" SET "closedAt"=clock_timestamp()
  WHERE "storeId"=p_store AND key IN ('woo-payment-refund_reported-'||external_id,'woo-payment-cancel_after_payment-'||external_id);
 PERFORM wf_audit(p_store,'CustomerOrder',o.id,'WOO_PICKUP_REFUNDED',null,null,
   jsonb_build_object('receiptId',ticket,'stockDocumentId',doc,'refundRub',p_amount,'referenceHash',ref_hash));
 SELECT EXISTS(SELECT FROM wf_woo_refund_balance(src.id,o.id) b JOIN "ReceiptItem" i ON i.id=b."lineId" AND i.quantity>b.quantity) INTO remaining;
 outcome:=jsonb_build_object('receiptId',ticket,'number',num,'refundRub',p_amount,'stockDocumentId',doc,
   'state',CASE WHEN remaining THEN 'PARTIALLY_REFUNDED' ELSE 'REFUNDED' END);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result)
 VALUES(p_request,p_store,actor,'woo_refund_selected',fingerprint,outcome);
 PERFORM set_config('icase.workflow_request',coalesce(old_req,''),true);
 RETURN outcome;
END $$;

REVOKE ALL ON FUNCTION public.icase_woo_refund_selected(uuid,uuid,uuid,text,numeric,jsonb) FROM PUBLIC;
DO $access$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON FUNCTION public.icase_woo_refund_selected(uuid,uuid,uuid,text,numeric,jsonb) FROM anon; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN GRANT EXECUTE ON FUNCTION public.icase_woo_refund_selected(uuid,uuid,uuid,text,numeric,jsonb) TO authenticated; END IF;
END $access$;

CREATE OR REPLACE FUNCTION wf_woo_status(p_store uuid,p_external text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',w."externalId",'fulfillment',
  CASE WHEN o.state='COMPLETED' AND EXISTS(SELECT FROM "WooAdvanceRefund" x JOIN "Receipt" r ON r.id=x."receiptId"
        WHERE x."orderId"=o.id AND r.state='POSTED') THEN
        CASE WHEN EXISTS(SELECT FROM "WooPaymentConfirmation" c JOIN "Advance" a ON a.id=c."advanceId"
         JOIN LATERAL wf_woo_refund_balance(a."usedBy",o.id) b ON true
         JOIN "ReceiptItem" i ON i.id=b."lineId" WHERE c."orderId"=o.id AND i.quantity>b.quantity)
         THEN 'partially_refunded' ELSE 'refunded' END
       WHEN o.state='COMPLETED' THEN 'collected'
       WHEN o.state='CANCELLED' THEN 'cancelled'
       WHEN o.state IN ('READY','RESERVED') AND EXISTS(SELECT FROM "OrderLine" WHERE "orderId"=o.id)
        AND NOT EXISTS(SELECT FROM "OrderLine" l WHERE l."orderId"=o.id
         AND NOT (EXISTS(SELECT FROM "SerialReservation" sr WHERE sr."orderId"=o.id AND sr."storeId"=p_store AND sr."serialId"=l."serialId" AND sr."expiresAt">statement_timestamp())
           OR EXISTS(SELECT FROM "OrderBatchHold" h WHERE h."orderLineId"=l.id AND h."warehouseId"=wf_wh(p_store,'SHOWROOM') AND h.quantity=l.quantity AND h."expiresAt">statement_timestamp())))
        THEN CASE WHEN o.state='READY' THEN 'ready' ELSE 'reserved' END
       ELSE 'awaiting_confirmation' END)
 FROM "WooOrderLink" w JOIN "CustomerOrder" o ON o.id=w."orderId"
 JOIN "Store" s ON s.id=o."storeId" AND s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest"
 WHERE w."externalId"=p_external AND o.kind='WEB'
$$;

COMMIT;

BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE OR REPLACE FUNCTION wf_woo_guard_return() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.kind='REFUND' AND EXISTS(SELECT FROM "ReceiptItem" src JOIN "WooPaymentConfirmation" c ON c."orderId"=src."orderId"
   WHERE src.id=NEW."originalLineId" AND c."advanceId" IS NOT NULL)
 AND NOT EXISTS(SELECT FROM "WooAdvanceRefund" x JOIN "Receipt" r ON r.id=x."receiptId"
   JOIN "ReceiptItem" src ON src.id=NEW."originalLineId" AND src."receiptId"=r."reversesId" AND src."orderId"=x."orderId"
   WHERE r.id=NEW."receiptId" AND r.state='DRAFT' AND r.kind='RETURN'
    AND x."requestId"=r."requestKey" AND r."requestKey"=nullif(current_setting('icase.workflow_request',true),'')::uuid)
 THEN RAISE EXCEPTION 'Возврат подтверждённой онлайн-оплаты оформляется отдельно.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION wf_woo_pickup_refund_allowed(p_store uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "Store" s JOIN "StoreRole" r ON r."storeId"=s.id
  JOIN "User" u ON u.id=r."userId" AND u.active WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest"
  AND r."userId"=wf_actor() AND r.role IN ('OWNER','MANAGER'))
$$;
REVOKE ALL ON FUNCTION wf_woo_pickup_refund_allowed(uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_woo_pickup_refund_lines(p_store uuid,p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE answer jsonb;
BEGIN
 IF NOT wf_woo_pickup_refund_allowed(p_store)
 THEN RAISE EXCEPTION 'Нет доступа к возврату этой точки' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('orderNumber',o.number,'receiptNumber',r.number,'lines',
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'quantity',l.quantity,'serial',l."serialId" IS NOT NULL) ORDER BY l.position)
    FROM "ReceiptItem" l WHERE l."receiptId"=r.id AND l."orderId"=o.id AND l.kind='SITE_ORDER_COMPLETE'),'[]'::jsonb)) INTO answer
 FROM "WorkflowTask" t JOIN "WooOrderLink" w ON w."externalId"=t.detail->>'externalId'
 JOIN "CustomerOrder" o ON o.id=w."orderId" AND o."storeId"=p_store AND o.state='COMPLETED'
 JOIN "WooPaymentConfirmation" c ON c."orderId"=o.id
 JOIN "Advance" a ON a.id=c."advanceId" AND a."orderId"=o.id
 JOIN "Receipt" r ON r.id=a."usedBy" AND r."storeId"=p_store AND r.state='POSTED' AND r.kind='CHECKOUT'
 WHERE t.id=p_task AND t."storeId"=p_store AND t.key LIKE 'woo-payment-refund_reported-%'
 AND NOT EXISTS(SELECT FROM "WooAdvanceRefund" x WHERE x."orderId"=o.id)
 AND NOT EXISTS(SELECT FROM "ReceiptItem" l WHERE l."receiptId"=r.id
   AND (l.kind<>'SITE_ORDER_COMPLETE' OR l."orderId" IS DISTINCT FROM o.id));
 IF answer IS NULL AND EXISTS(SELECT FROM "WorkflowTask" t JOIN "WooOrderLink" w ON w."externalId"=t.detail->>'externalId'
  JOIN "CustomerOrder" o ON o.id=w."orderId" AND o."storeId"=p_store AND o.state='COMPLETED'
  WHERE t.id=p_task AND t."storeId"=p_store AND t.key LIKE 'woo-payment-refund_reported-%')
 THEN RETURN '{"unsupported":true}'::jsonb; END IF;
 RETURN answer;
END $$;

CREATE FUNCTION public.icase_woo_refund_pickup(p_store uuid,p_task uuid,p_request uuid,p_reference text,p_amount numeric,p_codes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); task "WorkflowTask"; o "CustomerOrder"; conf "WooPaymentConfirmation"; a "Advance"; pay "PaymentSplit";
 prior "WorkflowRequest"; src "Receipt"; l "ReceiptItem"; track "Tracking";
 ref_hash text; fingerprint text; external_id text; order_id uuid; client uuid; shift_id uuid;
 ticket uuid; num text; split uuid; doc uuid; row_id uuid; warehouse uuid; lot uuid; position_no int:=0;
 due numeric; settled numeric; outcome jsonb; old_req text:=current_setting('icase.workflow_request',true);
BEGIN
 IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2' OR NOT wf_woo_pickup_refund_allowed(p_store)
 THEN RAISE EXCEPTION 'Для возврата нужен владелец или управляющий этой точки со вторым фактором' USING ERRCODE='42501'; END IF;
 IF p_task IS NULL OR p_request IS NULL OR coalesce(p_reference,'') !~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{5,119}$'
  OR p_amount IS NULL OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<=0 OR p_amount<>round(p_amount,2)
  OR p_amount>9999999999.99 OR jsonb_typeof(p_codes) IS DISTINCT FROM 'object' OR octet_length(p_codes::text)>24000
 THEN RAISE EXCEPTION 'Укажите полную сумму, идентификатор возврата и данные принятых позиций' USING ERRCODE='23514'; END IF;
 ref_hash:=wf_digest(to_jsonb(p_reference));
 fingerprint:=wf_digest(jsonb_build_object('taskId',p_task,'referenceHash',ref_hash,'amount',round(p_amount,2),'serialCodes',p_codes));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'woo_refund_pickup' OR prior.digest<>fingerprint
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
 IF o.state<>'COMPLETED' OR o."customerId" IS DISTINCT FROM client OR a."usedBy" IS NULL OR a."amountRub" IS DISTINCT FROM p_amount
  OR EXISTS(SELECT FROM "WooAdvanceRefund" x WHERE x."orderId"=o.id OR x."referenceHash"=ref_hash)
  OR EXISTS(SELECT FROM "WooPaymentConfirmation" x WHERE x."referenceHash"=ref_hash)
  OR task.detail->>'currency' IS DISTINCT FROM 'RUB' OR NOT EXISTS(
    SELECT FROM "WooPaymentObservation" e WHERE e."storeId"=p_store AND e."externalId"=external_id
     AND e.report->>'kind'='refund_reported' AND e.report->>'currency'='RUB')
 THEN RAISE EXCEPTION 'Допустим только полный возврат выданного онлайн-заказа с подтверждённой оплатой' USING ERRCODE='23514'; END IF;
 SELECT * INTO src FROM "Receipt" r WHERE r.id=a."usedBy" AND r."storeId"=p_store AND r.state='POSTED'
  AND r.kind='CHECKOUT' AND r."customerId"=client AND r.total=0 FOR UPDATE;
 IF src.id IS NULL OR EXISTS(SELECT FROM "PaymentSplit" WHERE "receiptId"=src.id)
  OR EXISTS(SELECT FROM "Receipt" r WHERE r."reversesId"=src.id AND r.state='POSTED')
  OR EXISTS(SELECT FROM "ReceiptItem" x WHERE x."receiptId"=src.id AND
     (x.kind<>'SITE_ORDER_COMPLETE' OR x."orderId" IS DISTINCT FROM o.id OR x."netRub"<>0))
 THEN RAISE EXCEPTION 'Смешанный, изменённый или ранее возвращённый чек требует отдельной сверки' USING ERRCODE='23514'; END IF;
 SELECT sum("netRub"+"prepaidRub"),sum("prepaidRub") INTO due,settled FROM "ReceiptItem" WHERE "receiptId"=src.id;
 IF due IS DISTINCT FROM p_amount OR settled IS DISTINCT FROM p_amount
 THEN RAISE EXCEPTION 'Сумма исходного чека не совпадает с авансом' USING ERRCODE='23514'; END IF;
 SELECT ps.* INTO pay FROM "PaymentSplit" ps JOIN "Receipt" r ON r.id=ps."receiptId"
 WHERE ps.id=a."paymentId" AND ps.method IN ('ACQUIRING','SBP') AND ps."amountRub"=p_amount AND ps."feeRub"=0
  AND r."storeId"=p_store AND r."customerId"=client AND r.state='POSTED' AND r.kind='CHECKOUT';
 IF pay.id IS NULL THEN RAISE EXCEPTION 'Исходная онлайн-оплата не найдена' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT FROM jsonb_each(p_codes) x WHERE NOT EXISTS(SELECT FROM "ReceiptItem" sold
   WHERE sold."receiptId"=src.id AND sold."serialId" IS NOT NULL AND sold.id::text=x.key) OR jsonb_typeof(x.value)<>'string')
 THEN RAISE EXCEPTION 'Проверьте список серийных номеров' USING ERRCODE='23514'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash","reversesId",reason)
 VALUES(p_store,shift_id,wf_number('ВЗ'),actor,client,'RETURN',-p_amount,p_request,fingerprint,src.id,'Подтверждённый возврат выданного онлайн-заказа')
 RETURNING id,number INTO ticket,num;
 INSERT INTO "WooAdvanceRefund"("orderId","referenceHash","requestId","receiptId") VALUES(o.id,ref_hash,p_request,ticket);
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy","shiftId")
 VALUES(p_store,wf_number('Д'),'RETURN',actor,shift_id) RETURNING id INTO doc;
 FOR l IN SELECT * FROM "ReceiptItem" WHERE "receiptId"=src.id ORDER BY "variantId", "serialId", id LOOP
  SELECT m.tracking INTO STRICT track FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId" WHERE v.id=l."variantId";
  IF EXISTS(SELECT FROM "ReceiptItem" r WHERE r."originalLineId"=l.id) OR track NOT IN ('SERIALIZED','BATCH_FIFO')
  THEN RAISE EXCEPTION 'Позиция уже возвращена или не поддерживается' USING ERRCODE='23514'; END IF;
  position_no:=position_no+1; lot:=null;
  INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","orderId","variantId","serialId","originalLineId",quantity,"unitPriceRub","netRub","costRub")
  VALUES(ticket,position_no,'REFUND',l.name,actor,o.id,l."variantId",l."serialId",l.id,l.quantity,l."unitPriceRub",-l."prepaidRub",l."costRub")
  RETURNING id INTO row_id;
  IF track='SERIALIZED' THEN
    IF NOT EXISTS(SELECT FROM "SerialIdentifier" WHERE "serialId"=l."serialId" AND value=wf_identifier(p_codes->>l.id::text))
    THEN RAISE EXCEPTION 'IMEI или серийный номер не совпадает с исходным чеком' USING ERRCODE='23514'; END IF;
    warehouse:=wf_wh(p_store,'QUARANTINE_USED');
    PERFORM wf_move_serial(p_store,l."serialId",'RETURNED',warehouse,'Возврат выданного онлайн-заказа');
    PERFORM wf_move_serial(p_store,l."serialId",'QUARANTINE',warehouse,'Проверка возвращённого устройства');
  ELSE
    warehouse:=wf_wh(p_store,'SHOWROOM');
    PERFORM wf_lock_variant(warehouse,l."variantId");
    INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
    VALUES(l."variantId",warehouse,doc,clock_timestamp(),l.quantity,l.quantity,l."costRub",'RUB',1,l."costRub"/l.quantity,l."costRub") RETURNING id INTO lot;
  END IF;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","serialId","batchId","receiptLineId",quantity,"costRub")
  VALUES(doc,warehouse,l."variantId",l."serialId",lot,row_id,l.quantity,l."costRub");
 END LOOP;
 split:=wf_payment(p_store,ticket,client,jsonb_build_object('amount',-p_amount,'method',pay.method,'walletId',pay."walletId"));
 INSERT INTO "FinancialTransaction"(kind,"receiptId","documentId","paymentId","userId","amountRub",reason)
 VALUES('REFUND',ticket,doc,split,actor,-p_amount,'Возврат выданного онлайн-заказа');
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=clock_timestamp() WHERE id=doc;
 UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
 UPDATE "WorkflowTask" SET "closedAt"=clock_timestamp()
  WHERE "storeId"=p_store AND key IN ('woo-payment-refund_reported-'||external_id,'woo-payment-cancel_after_payment-'||external_id);
 PERFORM wf_audit(p_store,'CustomerOrder',o.id,'WOO_PICKUP_REFUNDED',null,null,
   jsonb_build_object('receiptId',ticket,'stockDocumentId',doc,'refundRub',p_amount,'referenceHash',ref_hash));
 outcome:=jsonb_build_object('receiptId',ticket,'number',num,'refundRub',p_amount,'stockDocumentId',doc,'state','REFUNDED');
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result)
 VALUES(p_request,p_store,actor,'woo_refund_pickup',fingerprint,outcome);
 PERFORM set_config('icase.workflow_request',coalesce(old_req,''),true);
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.icase_woo_refund_pickup(uuid,uuid,uuid,text,numeric,jsonb),public.icase_woo_pickup_refund_lines(uuid,uuid) FROM PUBLIC;
DO $access$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON FUNCTION public.icase_woo_refund_pickup(uuid,uuid,uuid,text,numeric,jsonb),public.icase_woo_pickup_refund_lines(uuid,uuid) FROM anon; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN GRANT EXECUTE ON FUNCTION public.icase_woo_refund_pickup(uuid,uuid,uuid,text,numeric,jsonb),public.icase_woo_pickup_refund_lines(uuid,uuid) TO authenticated; END IF;
END $access$;
CREATE OR REPLACE FUNCTION wf_woo_status(p_store uuid,p_external text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',w."externalId",'fulfillment',
  CASE WHEN o.state='COMPLETED' AND EXISTS(SELECT FROM "WooAdvanceRefund" x JOIN "Receipt" r ON r.id=x."receiptId"
        WHERE x."orderId"=o.id AND r.state='POSTED') THEN 'refunded'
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

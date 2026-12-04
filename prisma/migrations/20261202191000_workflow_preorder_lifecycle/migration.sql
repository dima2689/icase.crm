BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE FUNCTION wf_preorder_reserve_state(s uuid,o uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 WITH expiry AS (
  SELECT l.id,l."serialId",
   CASE WHEN m.tracking='SERIALIZED' THEN (
     SELECT r."expiresAt" FROM "SerialReservation" r JOIN "ProductSerialItem" u ON u.id=r."serialId"
     WHERE r."orderId"=o AND r."storeId"=s AND r."serialId"=l."serialId"
       AND u."warehouseId"=wf_wh(s,'RESERVED') AND u.state='RESERVED'
    ) ELSE (SELECT h."expiresAt" FROM "OrderBatchHold" h WHERE h."orderLineId"=l.id AND h."warehouseId"=wf_wh(s,'SHOWROOM')
         AND h."variantId"=l."variantId" AND h.quantity=l.quantity) END deadline,
   EXISTS(SELECT FROM "OrderBatchHold" h WHERE h."orderLineId"=l.id) held
  FROM "OrderLine" l JOIN "ModelVariant" v ON v.id=l."variantId" JOIN "ProductModel" m ON m.id=v."modelId" WHERE l."orderId"=o
 )
 SELECT jsonb_build_object('ready',coalesce(bool_and(coalesce(deadline>statement_timestamp(),false)),false),
   'until',min(deadline) FILTER(WHERE deadline>statement_timestamp()),
   'hasAssignments',coalesce(bool_or("serialId" IS NOT NULL OR held),false))
 FROM expiry
$$;
REVOKE ALL ON FUNCTION wf_preorder_reserve_state(uuid,uuid) FROM PUBLIC;

-- A serial reserve binds exactly one physical unit per OrderLine.
DO $patch$
DECLARE fn text; from_text text:='INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub") VALUES(id_new,v,qty,price);';
BEGIN
 fn:=pg_get_functiondef('public.icase_preorder_create(uuid,jsonb,uuid)'::regprocedure);
 IF strpos(fn,from_text)=0 THEN RAISE EXCEPTION 'Unexpected preorder create definition'; END IF;
 EXECUTE replace(fn,from_text,$sql$
  INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub")
  SELECT id_new,v,CASE WHEN m.tracking='SERIALIZED' THEN 1 ELSE qty END,price
   FROM "ModelVariant" mv JOIN "ProductModel" m ON m.id=mv."modelId"
   CROSS JOIN LATERAL generate_series(1,CASE WHEN m.tracking='SERIALIZED' THEN qty ELSE 1 END)
   WHERE mv.id=v;
 $sql$);
END
$patch$;

-- Support unpaid or prepaid orders entered during the previous release without changing their amounts.
DO $split$
DECLARE l record;
BEGIN
 FOR l IN SELECT ol.id,ol."orderId",ol."variantId",ol.quantity,ol."priceRub"
  FROM "OrderLine" ol JOIN "PreorderIntake" m ON m."orderId"=ol."orderId"
  JOIN "CustomerOrder" o ON o.id=m."orderId" AND o.state='WAITING'
  JOIN "ModelVariant" v ON v.id=ol."variantId" JOIN "ProductModel" p ON p.id=v."modelId" AND p.tracking='SERIALIZED'
  WHERE ol."serialId" IS NULL AND ol.quantity>1 AND ol.quantity=trunc(ol.quantity)
 LOOP
  UPDATE "OrderLine" SET quantity=1 WHERE id=l.id;
  INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub")
   SELECT l."orderId",l."variantId",1,l."priceRub" FROM generate_series(2,l.quantity::integer);
 END LOOP;
END
$split$;

-- Enforce a live batch reservation during checkout for new preorders, even for direct API calls.
-- The existing WooCommerce and imported legacy handling is left intact.
DO $patch$
DECLARE fn text; src text:='IF NOT FOUND AND o.kind=''WEB'' THEN';
BEGIN
 fn:=pg_get_functiondef('icase_next.wf_checkout(uuid,uuid,jsonb)'::regprocedure);
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected checkout reservation check'; END IF;
 EXECUTE replace(fn,src,
  'IF NOT FOUND AND (o.kind=''WEB'' OR EXISTS(SELECT FROM "PreorderIntake" pi WHERE pi."orderId"=o.id)) THEN');
END
$patch$;

-- Procurement treats expired holds as unfulfilled demand, including serial lines already assigned a code.
DO $patch$
DECLARE fn text; src text:=$old$  SELECT l."variantId",sum(greatest(l.quantity-coalesce(h.quantity,0),0)) quantity
  FROM "CustomerOrder" o JOIN "OrderLine" l ON l."orderId"=o.id
  LEFT JOIN "OrderBatchHold" h ON h."orderLineId"=l.id AND h."expiresAt">now()
  WHERE o."storeId"=s AND o.kind='PREORDER' AND o.state='WAITING' AND l."serialId" IS NULL$old$;
BEGIN
 fn:=pg_get_functiondef('icase_next.wf_purchase_needs(uuid,text,uuid[])'::regprocedure);
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected procurement demand definition'; END IF;
 EXECUTE replace(fn,src,$new$  SELECT l."variantId",sum(CASE WHEN r."serialId" IS NOT NULL THEN 0 ELSE greatest(l.quantity-coalesce(h.quantity,0),0) END) quantity
  FROM "CustomerOrder" o JOIN "OrderLine" l ON l."orderId"=o.id
  LEFT JOIN "OrderBatchHold" h ON h."orderLineId"=l.id AND h."expiresAt">statement_timestamp()
   AND h."warehouseId"=wf_wh(s,'SHOWROOM') AND h."variantId"=l."variantId"
  LEFT JOIN "SerialReservation" r ON r."serialId"=l."serialId" AND r."orderId"=o.id AND r."storeId"=s AND r."expiresAt">statement_timestamp()
  WHERE o."storeId"=s AND o.kind='PREORDER' AND o.state IN ('WAITING','RESERVED','READY')$new$);
END
$patch$;

-- One effective reserve status for client history, the preorder list and the ready-to-issue queue.
DO $patch$
DECLARE fn text; src text; effective text:=$status$CASE WHEN o.kind='PREORDER' AND m."orderId" IS NOT NULL AND o.state IN ('RESERVED','READY')
 AND NOT ((wf_preorder_reserve_state(p_store,o.id)->>'ready')::boolean) THEN 'WAITING'::"OrderState" ELSE o.state END state$status$;
BEGIN
 fn:=pg_get_functiondef('public.icase_customer_desk(uuid,text,jsonb)'::regprocedure);
 IF strpos(fn,'o.number,o.kind,o.state,m."dueDate"')=0 OR strpos(fn,'o.number,o.state,c.name customer')=0
 THEN RAISE EXCEPTION 'Unexpected customer desk list definitions'; END IF;
 fn:=replace(fn,'o.number,o.kind,o.state,m."dueDate"','o.number,o.kind,'||effective||',m."dueDate"');
 EXECUTE replace(fn,'o.number,o.state,c.name customer','o.number,'||effective||',c.name customer');

 fn:=pg_get_functiondef('public.icase_workspace(uuid,text,jsonb)'::regprocedure);
 src:=$ready$UNION ALL SELECT number,'order' kind FROM "CustomerOrder" WHERE "storeId"=p_store AND state IN ('READY','RESERVED')$ready$;
 IF strpos(fn,src)=0 THEN RAISE EXCEPTION 'Unexpected workspace ready queue'; END IF;
 EXECUTE replace(fn,src,$r$UNION ALL SELECT oo.number,'order' kind FROM "CustomerOrder" oo
   WHERE oo."storeId"=p_store AND oo.state IN ('READY','RESERVED') AND (
    oo.kind<>'PREORDER' OR NOT EXISTS(SELECT FROM "PreorderIntake" i WHERE i."orderId"=oo.id)
     OR (wf_preorder_reserve_state(p_store,oo.id)->>'ready')::boolean)$r$);
END
$patch$;

CREATE FUNCTION public.icase_preorder_status(p_store uuid,p_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE o "CustomerOrder"; order_open boolean; managed boolean; held jsonb; total numeric; paid numeric; balance numeric; result jsonb;
BEGIN
 IF NOT wf_customer_desk_access(p_store,false) THEN RAISE EXCEPTION 'Нет доступа к предзаказам точки' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM "CustomerOrder" WHERE id=p_order AND "storeId"=p_store AND kind='PREORDER';
 IF NOT FOUND THEN RAISE EXCEPTION 'Предзаказ не найден на этой точке' USING ERRCODE='42501'; END IF;
 managed:=EXISTS(SELECT FROM "PreorderIntake" WHERE "orderId"=o.id);order_open:=o.state IN ('WAITING','RESERVED','READY');
 held:=wf_preorder_reserve_state(p_store,o.id);
 SELECT coalesce(sum(l.quantity*l."priceRub"),0) INTO total FROM "OrderLine" l WHERE l."orderId"=o.id;
 SELECT coalesce(sum(a."amountRub"),0) INTO paid FROM "Advance" a WHERE a."orderId"=o.id AND (a."usedBy" IS NULL OR o.state='COMPLETED');
 balance:=CASE WHEN order_open THEN greatest(total-paid,0) ELSE 0 END;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'serial',x.serial,'code',x.code)
   ORDER BY x.name,x.id),'[]') INTO result FROM (
  SELECT l.id,v.name,m.tracking='SERIALIZED' serial,
    (SELECT si.value FROM "SerialIdentifier" si WHERE si."serialId"=l."serialId" ORDER BY si.kind LIMIT 1) code
  FROM "OrderLine" l JOIN "ModelVariant" v ON v.id=l."variantId" JOIN "ProductModel" m ON m.id=v."modelId"
  WHERE l."orderId"=o.id
 )x;
 RETURN jsonb_build_object('id',o.id,'number',o.number,'active',order_open,'managed',managed,'held',held,
  'canEdit',wf_customer_desk_access(p_store,true) AND EXISTS(SELECT FROM "Store" WHERE id=p_store AND active AND ("workflowUiEnabled" OR "isTest")),
  'paid',paid,'due',balance,'lines',result,
  'advances',(SELECT coalesce(jsonb_agg(jsonb_build_object('receiptId',t.id,'number',t.number,'amount',a."amountRub") ORDER BY t."createdAt",t.id),'[]')
    FROM "Advance" a JOIN "PaymentSplit" p ON p.id=a."paymentId" JOIN "Receipt" t ON t.id=p."receiptId" AND t.state='POSTED'
    WHERE a."orderId"=o.id));
END $$;

CREATE FUNCTION public.icase_preorder_lifecycle(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text; st "Store"; o "CustomerOrder"; l record;
 u "ProductSerialItem"; h "SerialReservation"; req_action text:='preorder_'||p_action; chosen uuid[]:='{}';
 wh uuid; code text; expiry timestamptz; result jsonb; amount_text text; payment jsonb; receipt_id uuid;
BEGIN
 IF NOT wf_customer_desk_access(p_store,true) THEN RAISE EXCEPTION 'Нет доступа к предзаказам точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p_action,'') NOT IN ('reserve','release','advance')
 THEN RAISE EXCEPTION 'Неверная операция предзаказа'; END IF;
 fingerprint:=wf_digest(p);
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>req_action OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF st.id IS NULL OR NOT(st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Рабочая точка не принимает изменения предзаказов' USING ERRCODE='42501'; END IF;
 IF p_action='advance' THEN
  PERFORM 1 FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Откройте смену перед внесением аванса'; END IF;
  PERFORM 1 FROM "Customer" c JOIN "CustomerOrder" q ON q."customerId"=c.id
   WHERE q.id=(p->>'id')::uuid AND q."storeId"=p_store FOR KEY SHARE OF c;
 END IF;
 SELECT x.* INTO o FROM "CustomerOrder" x JOIN "PreorderIntake" m ON m."orderId"=x.id
  WHERE x.id=(p->>'id')::uuid AND x."storeId"=p_store AND x.kind='PREORDER' AND x.state IN ('WAITING','RESERVED','READY') FOR UPDATE OF x;
 IF NOT FOUND THEN RAISE EXCEPTION 'Предзаказ не открыт на этой точке' USING ERRCODE='42501'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 wh:=wf_wh(p_store,'SHOWROOM');
 CASE p_action
 WHEN 'advance' THEN
  payment:=p->'payment';amount_text:=payment->>'amount';
  IF jsonb_typeof(payment) IS DISTINCT FROM 'object' OR coalesce(payment->>'method','') NOT IN ('CASH','ACQUIRING','SBP','TRANSFER')
   OR coalesce(amount_text,'') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' OR (amount_text)::numeric<=0
   OR nullif(payment->>'walletId','') IS NULL THEN RAISE EXCEPTION 'Укажите сумму аванса, способ оплаты и кассу'; END IF;
  result:=wf_advance(p_store,p_request,jsonb_build_object('orderId',o.id,'payment',payment));
  receipt_id:=(result->>'receiptId')::uuid;
  result:=result||jsonb_build_object('number',(SELECT number FROM "Receipt" WHERE id=receipt_id));
 WHEN 'release' THEN
  FOR h IN SELECT sr.* FROM "SerialReservation" sr WHERE sr."orderId"=o.id ORDER BY sr."serialId" LOOP
   SELECT * INTO STRICT u FROM "ProductSerialItem" WHERE id=h."serialId" FOR UPDATE;
   DELETE FROM "SerialReservation" WHERE "serialId"=u.id AND "orderId"=o.id RETURNING * INTO h;
   IF FOUND THEN
    IF h."storeId"<>p_store OR u."warehouseId" IS DISTINCT FROM wf_wh(p_store,'RESERVED') OR u.state<>'RESERVED' THEN
     RAISE EXCEPTION 'Состояние серийного резерва не соответствует точке';
    END IF;
    PERFORM wf_move_serial(p_store,u.id,h."previousState",wh,'Резерв предзаказа снят');
   END IF;
  END LOOP;
  DELETE FROM "OrderBatchHold" b USING "OrderLine" ol WHERE ol.id=b."orderLineId" AND ol."orderId"=o.id;
  UPDATE "OrderLine" SET "serialId"=NULL WHERE "orderId"=o.id AND "serialId" IS NOT NULL;
  UPDATE "CustomerOrder" SET state='WAITING' WHERE id=o.id;
  result:=jsonb_build_object('state','WAITING');
 WHEN 'reserve' THEN
  IF NOT EXISTS(SELECT FROM "OrderLine" WHERE "orderId"=o.id) THEN RAISE EXCEPTION 'Предзаказ пуст'; END IF;
  -- Keep serial and FIFO locks in a consistent order across concurrent reservations.
  PERFORM 1 FROM "ProductSerialItem" x JOIN "SubWarehouse" w ON w.id=x."warehouseId"
   WHERE w."storeId"=p_store AND (x.id IN (SELECT a."serialId" FROM "OrderLine" a WHERE a."orderId"=o.id)
    OR x.id IN (SELECT a."serialId" FROM jsonb_each_text(CASE WHEN jsonb_typeof(p->'scans')='object' THEN p->'scans' ELSE '{}' END) z
       JOIN "SerialIdentifier" a ON a.value=wf_identifier(z.value))) ORDER BY x.id FOR UPDATE OF x;
  FOR l IN SELECT ol.*,m.tracking,v.active FROM "OrderLine" ol JOIN "ModelVariant" v ON v.id=ol."variantId"
    JOIN "ProductModel" m ON m.id=v."modelId" WHERE ol."orderId"=o.id ORDER BY ol."variantId",ol.id
  LOOP
   IF NOT l.active THEN RAISE EXCEPTION 'Товар предзаказа больше не активен'; END IF;
   IF l.tracking='SERIALIZED' THEN
    IF l.quantity<>1 THEN RAISE EXCEPTION 'Каждый серийный экземпляр должен быть отдельной строкой'; END IF;
    code:=wf_identifier(p->'scans'->>l.id::text);
    SELECT x.* INTO u FROM "SerialIdentifier" si JOIN "ProductSerialItem" x ON x.id=si."serialId"
      WHERE si.value=code AND x."variantId"=l."variantId" AND x."warehouseId" IN (wh,wf_wh(p_store,'RESERVED')) FOR UPDATE OF x;
    IF NOT FOUND OR u.id=ANY(chosen) THEN RAISE EXCEPTION 'Введите разные IMEI / серийные номера нужной модели на этой точке'; END IF;
    chosen:=array_append(chosen,u.id);
    IF l."serialId" IS NOT NULL AND l."serialId"<>u.id THEN
     IF EXISTS(SELECT FROM "SerialReservation" WHERE "serialId"=l."serialId" AND "orderId"=o.id AND "expiresAt">clock_timestamp())
      THEN RAISE EXCEPTION 'Для замены действующего серийного резерва сначала снимите резерв'; END IF;
     IF EXISTS(SELECT FROM "SerialReservation" WHERE "serialId"=l."serialId" AND "orderId"=o.id)
      THEN PERFORM wf_release_expired(l."serialId"); END IF;
    END IF;
    PERFORM wf_release_expired(u.id);
    SELECT * INTO u FROM "ProductSerialItem" WHERE id=u.id;
    SELECT * INTO h FROM "SerialReservation" WHERE "serialId"=u.id AND "orderId"=o.id AND "storeId"=p_store AND "expiresAt">clock_timestamp();
    IF FOUND AND u.state='RESERVED' AND u."warehouseId"=wf_wh(p_store,'RESERVED') THEN
     IF l."serialId" IS DISTINCT FROM u.id THEN RAISE EXCEPTION 'Этот экземпляр закреплён за другой строкой предзаказа'; END IF;
     expiry:=clock_timestamp()+CASE WHEN EXISTS(SELECT FROM "Advance" WHERE "orderId"=o.id AND "usedBy" IS NULL) THEN interval '2 hours' ELSE interval '15 minutes' END;
     UPDATE "SerialReservation" SET "expiresAt"=expiry WHERE "serialId"=u.id;
    ELSE
     IF u."warehouseId" IS DISTINCT FROM wh OR u.state NOT IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX')
      THEN RAISE EXCEPTION 'Экземпляр уже зарезервирован или недоступен'; END IF;
     UPDATE "OrderLine" SET "serialId"=u.id WHERE id=l.id;
     PERFORM wf_reserve(p_store,jsonb_build_object('orderId',o.id,'code',code));
    END IF;
   ELSIF l.tracking='BATCH_FIFO' THEN
    PERFORM wf_reserve_quantity(p_store,jsonb_build_object('orderId',o.id,'orderLineId',l.id));
   ELSE RAISE EXCEPTION 'Неподдерживаемый товар предзаказа';
   END IF;
  END LOOP;
  UPDATE "CustomerOrder" SET state='RESERVED' WHERE id=o.id;
  result:=jsonb_build_object('state','RESERVED','held',wf_preorder_reserve_state(p_store,o.id));
 END CASE;
 result:=result||jsonb_build_object('id',o.id);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,req_action,fingerprint,result);
 PERFORM wf_audit(p_store,'CustomerOrder',o.id,upper(req_action),null,to_jsonb(o.state),result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_preorder_status(uuid,uuid),public.icase_preorder_lifecycle(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_preorder_status(uuid,uuid),public.icase_preorder_lifecycle(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;

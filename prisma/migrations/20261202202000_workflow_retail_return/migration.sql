BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

-- This workstation flow handles physical retail receipts with one original electronic tender.
CREATE FUNCTION wf_retail_return_tender(s uuid,t uuid) RETURNS "PaymentSplit"
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 SELECT p.* FROM "Receipt" r JOIN "PaymentSplit" p ON p."receiptId"=r.id
 WHERE r.id=t AND r."storeId"=s AND r.kind='CHECKOUT' AND r.state='POSTED'
 AND r.total>0 AND p."amountRub"=r.total AND p."walletId" IS NOT NULL
 AND p.method IN ('ACQUIRING','SBP','TRANSFER')
 AND NOT EXISTS(SELECT FROM "PaymentSplit" other WHERE other."receiptId"=r.id AND other.id<>p.id)
 AND NOT EXISTS(
   SELECT FROM "ReceiptItem" l LEFT JOIN "ModelVariant" v ON v.id=l."variantId"
    LEFT JOIN "ProductModel" m ON m.id=v."modelId"
   WHERE l."receiptId"=r.id AND (l.kind<>'SALE_ITEM' OR l."prepaidRub"<>0
    OR m.tracking IS NULL OR m.tracking NOT IN ('SERIALIZED','BATCH_FIFO')
    OR (m.tracking='SERIALIZED' AND l."serialId" IS NULL)));
$$;

CREATE FUNCTION wf_retail_return_lines(t uuid) RETURNS TABLE(
 id uuid,name text,line_position integer,qty numeric,returned numeric,net numeric,refunded numeric,serial uuid)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 SELECT l.id,l.name,l.position,l.quantity,coalesce(x.qty,0),l."netRub",coalesce(x.net,0),l."serialId"
 FROM "ReceiptItem" l
 LEFT JOIN LATERAL (
  SELECT sum(i.quantity) qty,-sum(i."netRub") net FROM "ReceiptItem" i
  JOIN "Receipt" rr ON rr.id=i."receiptId" AND rr.state='POSTED'
  WHERE i."originalLineId"=l.id AND i.kind='REFUND'
 ) x ON true WHERE l."receiptId"=t ORDER BY l.position;
$$;

CREATE FUNCTION wf_retail_return_selection(t uuid,p jsonb, OUT lines jsonb, OUT amount numeric)
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog AS $$
DECLARE x jsonb; a record; q numeric; seen uuid[]:='{}'; code text;
BEGIN
 lines:='[]'; amount:=0;
 IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'Выберите от 1 до 100 позиций'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p) LOOP
  SELECT * INTO a FROM wf_retail_return_lines(t) l WHERE l.id=(x->>'id')::uuid;
  IF NOT FOUND OR a.id=ANY(seen) THEN RAISE EXCEPTION 'В чеке нет позиции или она повторяется'; END IF;
  seen:=array_append(seen,a.id);
  IF coalesce(x->>'qty','') !~ '^[0-9]{1,9}$' THEN RAISE EXCEPTION 'Проверьте количество'; END IF;
  q:=(x->>'qty')::numeric;
  IF q<=0 OR a.returned+q>a.qty THEN RAISE EXCEPTION 'Доступное количество изменилось. Откройте возврат заново'; END IF;
  code:=wf_identifier(x->>'code');
  IF a.serial IS NOT NULL AND (q<>1 OR NOT EXISTS(
   SELECT FROM "SerialIdentifier" c JOIN "ProductSerialItem" u ON u.id=c."serialId" AND u.state='SOLD'
   WHERE c."serialId"=a.serial AND c.value=code)) THEN RAISE EXCEPTION 'Сканируйте IMEI или серийный номер из чека'; END IF;
  amount:=amount+round(a.net*(a.returned+q)/a.qty,2)-a.refunded;
  lines:=lines||jsonb_build_object('kind','REFUND','originalLineId',a.id,'qty',q,'code',code);
 END LOOP;
 IF amount<=0 THEN RAISE EXCEPTION 'Выбранные позиции не образуют сумму к возврату'; END IF;
END $$;

CREATE FUNCTION public.icase_retail_return(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE t uuid:=(p->>'id')::uuid; tender "PaymentSplit"; payable numeric; number text; wallet text;
BEGIN
 IF NOT wf_management_permission(p_store) THEN RAISE EXCEPTION 'Нет доступа к возврату' USING ERRCODE='42501'; END IF;
 SELECT r.number INTO number FROM "Receipt" r WHERE r.id=t AND r."storeId"=p_store AND r.state='POSTED';
 IF NOT FOUND THEN RETURN NULL; END IF;
 tender:=wf_retail_return_tender(p_store,t);
 IF tender.id IS NULL THEN RETURN NULL; END IF;
 SELECT w.name INTO wallet FROM "Wallet" w WHERE w.id=tender."walletId" AND w."storeId"=p_store AND w.currency='RUB';
 IF p_view='retailReturn' THEN
  RETURN jsonb_build_object('number',number,'method',tender.method,'wallet',wallet,'lines',
   (SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'available',l.qty-l.returned,
     'scan',l.serial IS NOT NULL) ORDER BY l.line_position),'[]') FROM wf_retail_return_lines(t) l WHERE l.returned<l.qty),
   'returns',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number',r.number,'amount',-r.total)
     ORDER BY r."createdAt" DESC,r.id),'[]') FROM "Receipt" r WHERE r."reversesId"=t AND r.state='POSTED' AND r.kind='RETURN'),
   'writable',EXISTS(SELECT FROM "Store" s JOIN "CashShift" sh ON sh."storeId"=s.id AND sh."closedAt" IS NULL
    JOIN "Wallet" w ON w.id=tender."walletId" AND w."storeId"=s.id AND w.active AND w.currency='RUB'
    WHERE s.id=p_store AND s.active AND (s."workflowUiEnabled" OR s."isTest")));
 ELSIF p_view='retailReturnEstimate' THEN
  SELECT a.amount INTO STRICT payable FROM wf_retail_return_selection(t,p->'lines') a;
  RETURN jsonb_build_object('amount',payable,'method',tender.method,'wallet',wallet);
 END IF;
 RAISE EXCEPTION 'Неизвестный запрос возврата';
END $$;

-- The generic checkout must not accept these receipts with a client-selected cash/bank wallet.
-- On this path only the scoped command below sets the execution marker.
CREATE FUNCTION wf_retail_return_path() RETURNS trigger LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE r "Receipt";
BEGIN
 SELECT * INTO STRICT r FROM "Receipt" WHERE id=NEW."receiptId";
 IF (wf_retail_return_tender(r."storeId",r."reversesId")).id IS NOT NULL
    AND current_setting('icase.retail_return',true) IS DISTINCT FROM r."requestKey"::text THEN
  RAISE EXCEPTION 'Оформите безналичный возврат из карточки исходного чека';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER retail_return_path BEFORE INSERT ON "ReceiptItem" FOR EACH ROW
 WHEN(NEW.kind='REFUND') EXECUTE FUNCTION wf_retail_return_path();

CREATE FUNCTION public.icase_record_retail_return(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text:=wf_digest(p);
 t uuid:=(p->>'id')::uuid; customer uuid; sh uuid; tender "PaymentSplit"; reason text:=btrim(p->>'reason');
 ref text:=btrim(p->>'reference'); confirmed numeric; info record; result jsonb; writable boolean;
BEGIN
 IF NOT wf_management_permission(p_store) THEN RAISE EXCEPTION 'Нет доступа к возврату' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Некорректный запрос возврата'; END IF;
 SELECT (s."workflowUiEnabled" OR s."isTest") INTO writable FROM "Store" s WHERE s.id=p_store AND s.active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>'retail_return' OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF writable IS DISTINCT FROM true THEN RAISE EXCEPTION 'Новый учёт на точке не включён' USING ERRCODE='42501'; END IF;
 IF coalesce(length(reason),0) NOT BETWEEN 1 AND 500 OR coalesce(length(ref),0) NOT BETWEEN 1 AND 100
    OR ref ~ '[[:cntrl:]]' OR p->'confirmed' IS DISTINCT FROM 'true'::jsonb
    OR coalesce(p->>'amount','') !~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' THEN
  RAISE EXCEPTION 'Укажите причину, номер и сумму подтверждённого возврата';
 END IF;
 confirmed:=(p->>'amount')::numeric;
 SELECT id INTO sh FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL FOR SHARE;
 IF sh IS NULL THEN RAISE EXCEPTION 'Откройте кассовую смену'; END IF;
 SELECT "customerId" INTO customer FROM "Receipt" WHERE id=t AND "storeId"=p_store AND state='POSTED';
 IF NOT FOUND THEN RAISE EXCEPTION 'Исходный чек не найден на этой точке'; END IF;
 IF customer IS NOT NULL THEN PERFORM 1 FROM "Customer" WHERE id=customer FOR UPDATE; END IF;
 PERFORM 1 FROM "Receipt" WHERE id=t FOR UPDATE;
 tender:=wf_retail_return_tender(p_store,t);
 IF tender.id IS NULL OR NOT EXISTS(SELECT FROM "Wallet" w WHERE w.id=tender."walletId" AND w."storeId"=p_store AND w.active AND w.currency='RUB')
  THEN RAISE EXCEPTION 'Нет доступного исходного способа оплаты'; END IF;
 SELECT * INTO STRICT info FROM wf_retail_return_selection(t,p->'lines');
 IF confirmed<>info.amount THEN RAISE EXCEPTION 'Сумма не совпадает с расчётом по исходному чеку'; END IF;
 IF confirmed+(SELECT coalesce(-sum(x.total),0) FROM "Receipt" x WHERE x."reversesId"=t AND x.state='POSTED')>tender."amountRub"
  THEN RAISE EXCEPTION 'Возврат превышает исходную оплату'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(tender."walletId"::text||lower(ref),303));
 IF EXISTS(SELECT FROM "PaymentSplit" x WHERE x."walletId"=tender."walletId" AND x."amountRub"<0 AND lower(btrim(x.reference))=lower(ref))
  THEN RAISE EXCEPTION 'Этот номер безналичного возврата уже учтён'; END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 PERFORM set_config('icase.retail_return',p_request::text,true);
 result:=wf_checkout(p_store,p_request,jsonb_build_object('refundReceiptId',t,'customerId',customer,'reason',reason,'lines',info.lines,'payments',
   jsonb_build_array(jsonb_build_object('walletId',tender."walletId",'method',tender.method,'amount',-confirmed,'reference',ref))));
 PERFORM set_config('icase.retail_return','',true);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result)
 VALUES(p_request,p_store,actor,'retail_return',fingerprint,result);
 PERFORM wf_audit(p_store,'WorkflowRequest',p_request,'RETAIL_RETURN',reason,NULL,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION wf_retail_return_tender(uuid,uuid),wf_retail_return_lines(uuid),wf_retail_return_selection(uuid,jsonb),wf_retail_return_path(),
 public.icase_retail_return(uuid,text,jsonb),public.icase_record_retail_return(uuid,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.icase_retail_return(uuid,text,jsonb),public.icase_record_retail_return(uuid,jsonb,uuid) TO authenticated;
COMMIT;

BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "RetailReturnCase" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "receiptId" uuid NOT NULL REFERENCES "Receipt",
 "openedBy" uuid NOT NULL REFERENCES "User", "openedAt" timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','POSTED','CANCELLED')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 selection jsonb NOT NULL CHECK(jsonb_typeof(selection)='array'),
 allocation jsonb NOT NULL CHECK(jsonb_typeof(allocation)='array'),
 "amountRub" numeric(16,2) NOT NULL CHECK("amountRub">0),
 "proofKey" text UNIQUE, "approvedBy" uuid REFERENCES "User", "approvedUntil" timestamptz,
 "postedId" uuid UNIQUE REFERENCES "Receipt",
 CHECK(("approvedBy" IS NULL)=("approvedUntil" IS NULL)),
 CHECK("approvedBy" IS NULL OR "approvedBy"<>"openedBy"), CHECK((state='POSTED')=("postedId" IS NOT NULL))
);
CREATE UNIQUE INDEX retail_return_one_open ON "RetailReturnCase"("receiptId") WHERE state='OPEN';
CREATE INDEX retail_return_case_history ON "RetailReturnCase"("receiptId","openedAt");
CREATE TRIGGER forbid_delete BEFORE DELETE ON "RetailReturnCase" FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE TRIGGER forbid_truncate BEFORE TRUNCATE ON "RetailReturnCase" FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
ALTER TABLE "RetailReturnCase" ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION wf_return_case_access(s uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
  JOIN "Store" st ON st.id=sr."storeId" AND st.active
  WHERE st.id=s AND sr."userId"=wf_actor() AND sr.role IN ('OWNER','MANAGER','SELLER'));
$$;

CREATE FUNCTION wf_return_case_supported(s uuid,t uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 SELECT EXISTS(SELECT FROM "Receipt" r WHERE r.id=t AND r."storeId"=s AND r.state='POSTED' AND r.kind='CHECKOUT' AND r.total>0
  AND r.total=(SELECT sum(p."amountRub") FROM "PaymentSplit" p WHERE p."receiptId"=r.id)
  AND NOT EXISTS(SELECT FROM "PaymentSplit" p WHERE p."receiptId"=r.id AND
    (p."amountRub"<=0 OR p."walletId" IS NULL OR p.method NOT IN ('CASH','ACQUIRING','SBP','TRANSFER')))
  AND (EXISTS(SELECT FROM "PaymentSplit" p WHERE p."receiptId"=r.id AND p.method='CASH')
    OR (SELECT count(*) FROM "PaymentSplit" p WHERE p."receiptId"=r.id)>1)
  AND NOT EXISTS(SELECT FROM "ReceiptItem" l LEFT JOIN "ModelVariant" v ON v.id=l."variantId"
    LEFT JOIN "ProductModel" m ON m.id=v."modelId"
   WHERE l."receiptId"=r.id AND (l.kind<>'SALE_ITEM' OR l."prepaidRub"<>0
    OR m.tracking IS NULL OR m.tracking NOT IN ('SERIALIZED','BATCH_FIFO')
    OR (m.tracking='SERIALIZED' AND l."serialId" IS NULL))));
$$;

CREATE FUNCTION wf_return_case_sources(s uuid,t uuid) RETURNS TABLE(wallet uuid,method "PaymentMethod",name text,available numeric,usable boolean)
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog AS $$
 WITH initial AS (
  SELECT p."walletId" wallet,p.method,sum(p."amountRub") n FROM "PaymentSplit" p WHERE p."receiptId"=t GROUP BY 1,2
 ), restored AS (
  SELECT p."walletId" wallet,p.method,-sum(p."amountRub") n FROM "Receipt" r
  JOIN "PaymentSplit" p ON p."receiptId"=r.id WHERE r."reversesId"=t AND r.kind='RETURN' AND r.state='POSTED' GROUP BY 1,2
 ), checked AS (
  SELECT i.wallet,i.method,i.n-coalesce(r.n,0) available FROM initial i LEFT JOIN restored r USING(wallet,method)
  WHERE NOT EXISTS(SELECT FROM restored x LEFT JOIN initial y USING(wallet,method) WHERE y.wallet IS NULL OR x.n>y.n OR x.n<0)
 )
 SELECT q.wallet,q.method,w.name,q.available,coalesce(w.active AND w.currency='RUB' AND w."storeId"=s AND
  w.kind=(CASE q.method WHEN 'CASH' THEN 'KKT_CASH' WHEN 'ACQUIRING' THEN 'ACQUIRING' WHEN 'SBP' THEN 'SBP' ELSE 'BANK_ACCOUNT' END)::"WalletKind",false)
 FROM checked q LEFT JOIN "Wallet" w ON w.id=q.wallet ORDER BY q.method,q.wallet;
$$;

CREATE FUNCTION wf_return_case_allocation(s uuid,t uuid,p jsonb,expected numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog AS $$
DECLARE a record; x jsonb; n numeric; total numeric:=0; result jsonb:='[]'; seen uuid[]:='{}';
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Укажите суммы по исходным счетам'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p) ORDER BY value->>'walletId' LOOP
  SELECT * INTO a FROM wf_return_case_sources(s,t) q WHERE q.wallet=(x->>'walletId')::uuid;
  IF NOT FOUND OR NOT a.usable OR a.wallet=ANY(seen) THEN RAISE EXCEPTION 'Счёт не относится к исходной оплате, повторяется или отключён'; END IF;
  seen:=array_append(seen,a.wallet);
  IF coalesce(x->>'amount','') !~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'Укажите сумму с точностью до копейки'; END IF;
  n:=(x->>'amount')::numeric;
  IF n<=0 OR n>a.available THEN RAISE EXCEPTION 'Сумма выше остатка возврата по исходному счёту'; END IF;
  total:=total+n;
  result:=result||jsonb_build_object('walletId',a.wallet,'method',a.method,'name',a.name,'amount',n);
 END LOOP;
 IF total<>expected THEN RAISE EXCEPTION 'Суммы по счетам должны совпасть с расчётом по чеку'; END IF;
 RETURN result;
END $$;

-- The case-specific path does not need a client profile and is never readable by another store.
CREATE FUNCTION public.icase_retail_proof_allowed(object_name text,writing boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT object_name ~ '^[0-9a-f-]{36}/retail-[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png)$'
 AND EXISTS(SELECT FROM "RetailReturnCase" c JOIN "Receipt" r ON r.id=c."receiptId" JOIN "Store" s ON s.id=r."storeId"
 WHERE ('retail-'||c.id::text)=split_part(object_name,'/',2) AND s.id::text=split_part(object_name,'/',1)
  AND c."openedBy"::text=split_part(object_name,'/',3) AND wf_return_case_access(s.id)
  AND CASE WHEN writing THEN (s."workflowUiEnabled" OR s."isTest") AND c.state='OPEN'
   AND c."openedBy"=wf_actor() AND c."proofKey" IS NULL AND c.allocation @> '[{"method":"CASH"}]'
   ELSE c."proofKey"=object_name AND wf_management_permission(s.id) END);
$$;

CREATE FUNCTION wf_return_case_proof(path text,who uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog AS $$
DECLARE ok boolean;
BEGIN
 IF path IS NULL OR to_regclass('storage.objects') IS NULL THEN RETURN false; END IF;
 EXECUTE 'SELECT EXISTS(SELECT FROM storage.objects WHERE bucket_id=$1 AND name=$2 AND owner_id::text=$3)'
   INTO ok USING 'icase-workflow-evidence',path,who::text;
 RETURN ok;
END $$;

DO $$
BEGIN
 IF to_regclass('storage.objects') IS NOT NULL THEN
  CREATE POLICY icase_retail_proof_upload ON storage.objects FOR INSERT TO authenticated
   WITH CHECK(bucket_id='icase-workflow-evidence' AND owner_id::text=split_part(name,'/',3) AND public.icase_retail_proof_allowed(name,true));
  CREATE POLICY icase_retail_proof_review ON storage.objects FOR SELECT TO authenticated
   USING(bucket_id='icase-workflow-evidence' AND public.icase_retail_proof_allowed(name,false));
 END IF;
END $$;

CREATE OR REPLACE FUNCTION wf_evidence(store_id uuid,customer uuid,evidence_id uuid,category text) RETURNS text
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE path text;
BEGIN
 IF category='return_statement' AND evidence_id::text=current_setting('icase.retail_return_case',true) THEN
  SELECT c."proofKey" INTO path FROM "RetailReturnCase" c JOIN "Receipt" r ON r.id=c."receiptId"
   WHERE c.id=evidence_id AND c.state='OPEN' AND c."openedBy"=wf_actor() AND r."storeId"=store_id
    AND r."customerId" IS NOT DISTINCT FROM customer AND wf_return_case_proof(c."proofKey",c."openedBy");
 ELSE
  SELECT "objectKey" INTO path FROM "WorkflowEvidence" e WHERE id=evidence_id AND e."storeId"=store_id AND e."customerId"=customer AND kind=category;
 END IF;
 IF path IS NULL THEN RAISE EXCEPTION 'Отсутствует подтверждённое вложение %',category; END IF;
 RETURN path;
END $$;

CREATE OR REPLACE FUNCTION wf_retail_return_path() RETURNS trigger LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE r "Receipt";
BEGIN
 SELECT * INTO STRICT r FROM "Receipt" WHERE id=NEW."receiptId";
 IF current_setting('icase.retail_return',true) IS DISTINCT FROM r."requestKey"::text THEN
  IF wf_return_case_supported(r."storeId",r."reversesId") THEN
   RAISE EXCEPTION 'Откройте заявку на возврат из карточки исходного чека';
  ELSIF (wf_retail_return_tender(r."storeId",r."reversesId")).id IS NOT NULL THEN
   RAISE EXCEPTION 'Оформите безналичный возврат из карточки исходного чека';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.icase_retail_return_case(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE t uuid:=(p->>'id')::uuid; r "Receipt"; c "RetailReturnCase"; quote record;
 actor uuid:=wf_actor(); manager boolean; cash boolean; approved boolean; writable boolean; sources jsonb;
BEGIN
 IF NOT wf_return_case_access(p_store) THEN RAISE EXCEPTION 'Нет доступа к возврату на этой точке' USING ERRCODE='42501'; END IF;
 IF NOT wf_return_case_supported(p_store,t) THEN RETURN NULL; END IF;
 SELECT * INTO STRICT r FROM "Receipt" WHERE id=t;
 manager:=wf_management_permission(p_store);
 SELECT * INTO c FROM "RetailReturnCase" WHERE "receiptId"=t AND state='OPEN';
 cash:=coalesce(c.allocation @> '[{"method":"CASH"}]',false);
 approved:=coalesce(c."approvedUntil">statement_timestamp(),false) AND EXISTS(
  SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active WHERE sr."storeId"=p_store
  AND sr."userId"=c."approvedBy" AND sr.role IN ('OWNER','MANAGER'));
 writable:=EXISTS(SELECT FROM "Store" s JOIN "CashShift" sh ON sh."storeId"=s.id AND sh."closedAt" IS NULL
  WHERE s.id=p_store AND (s."workflowUiEnabled" OR s."isTest"));
 IF NOT manager AND c.id IS NOT NULL AND c."openedBy"<>actor THEN
  RETURN jsonb_build_object('number',r.number,'blocked',true);
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('walletId',q.wallet,'method',q.method,'name',q.name,'available',q.available)
  ORDER BY q.method,q.wallet),'[]') INTO sources FROM wf_return_case_sources(p_store,t) q WHERE q.usable AND q.available>0;
 IF p_view='estimate' THEN
  IF NOT writable OR c.id IS NOT NULL THEN RAISE EXCEPTION 'Нужна открытая смена без другой заявки по чеку'; END IF;
  SELECT * INTO STRICT quote FROM wf_retail_return_selection(t,p->'lines');
  RETURN jsonb_build_object('amount',quote.amount,'sources',sources);
 ELSIF p_view='detail' THEN
  RETURN jsonb_build_object('number',r.number,'writable',writable,'sources',sources,'manager',manager,
   'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'available',l.qty-l.returned,'scan',l.serial IS NOT NULL)
     ORDER BY l.line_position),'[]') FROM wf_retail_return_lines(t) l WHERE l.returned<l.qty),
   'returns',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'number',x.number,'amount',-x.total) ORDER BY x."createdAt" DESC,x.id),'[]')
     FROM "Receipt" x WHERE x."reversesId"=t AND x.kind='RETURN' AND x.state='POSTED'),
   'case',CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id',c.id,'reason',c.reason,'amount',c."amountRub",
     'allocation',c.allocation,'cash',cash,'proof',c."proofKey" IS NOT NULL,
     'proofKey',CASE WHEN manager THEN c."proofKey" END,'approved',approved,'approvedUntil',c."approvedUntil",
     'needsMfa',coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')<>'aal2',
     'canAttach',writable AND c."openedBy"=actor AND cash AND c."proofKey" IS NULL,
     'canApprove',writable AND manager AND c."openedBy"<>actor AND cash AND c."proofKey" IS NOT NULL AND NOT approved,
     'canPost',writable AND c."openedBy"=actor AND (CASE WHEN cash THEN approved ELSE manager END),
     'canCancel',manager AND (NOT cash OR c."openedBy"<>actor OR c."approvedBy" IS NULL),
     'items',(SELECT jsonb_agg(jsonb_build_object('name',l.name,'quantity',y->'qty','serial',l."serialId" IS NOT NULL) ORDER BY l.position)
       FROM jsonb_array_elements(c.selection) y JOIN "ReceiptItem" l ON l.id=(y->>'id')::uuid)
    ) END);
 END IF;
 RAISE EXCEPTION 'Неизвестный запрос возврата';
END $$;

CREATE FUNCTION public.icase_retail_return_case_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text:=wf_digest(p); action_key text:='retail_case_'||p_action;
 t uuid:=(p->>'id')::uuid; r "Receipt"; c "RetailReturnCase"; sh uuid; writable boolean; manager boolean; aal2 boolean;
 note text:=btrim(p->>'reason'); path text:=p->>'proofKey'; quote record; allocation jsonb; selection jsonb; cash boolean;
 entry jsonb; ref text; payload jsonb; payments jsonb:='[]'; refs jsonb:=p->'references'; paid jsonb:=p->'paid'; approval uuid; reference_count integer:=0; result jsonb;
BEGIN
 IF NOT wf_return_case_access(p_store) THEN RAISE EXCEPTION 'Нет доступа к возврату на этой точке' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p_action,'') NOT IN ('start','attach','approve','record','cancel')
  THEN RAISE EXCEPTION 'Неверная команда заявки'; END IF;
 SELECT (s."workflowUiEnabled" OR s."isTest") INTO writable FROM "Store" s WHERE s.id=p_store AND s.active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF (prior."userId",prior."storeId",prior.action,prior.digest) IS DISTINCT FROM (actor,p_store,action_key,fingerprint)
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF writable IS DISTINCT FROM true THEN RAISE EXCEPTION 'Новый учёт на точке не включён' USING ERRCODE='42501'; END IF;
 IF p_action<>'cancel' THEN
  SELECT id INTO sh FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL FOR SHARE;
  IF sh IS NULL THEN RAISE EXCEPTION 'Откройте кассовую смену'; END IF;
 END IF;
 IF NOT wf_return_case_supported(p_store,t) THEN RAISE EXCEPTION 'Чек не подходит для этого возврата'; END IF;
 SELECT * INTO STRICT r FROM "Receipt" WHERE id=t;
 IF r."customerId" IS NOT NULL THEN PERFORM 1 FROM "Customer" WHERE id=r."customerId" FOR UPDATE; END IF;
 PERFORM 1 FROM "Receipt" WHERE id=t FOR UPDATE;
 SELECT * INTO c FROM "RetailReturnCase" WHERE "receiptId"=t AND state='OPEN' FOR UPDATE;
 manager:=wf_management_permission(p_store);
 aal2:=coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')='aal2';
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 IF p_action='start' THEN
  IF c.id IS NOT NULL THEN RAISE EXCEPTION 'По этому чеку уже есть открытая заявка'; END IF;
  IF coalesce(length(note),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Укажите причину возврата'; END IF;
  SELECT * INTO STRICT quote FROM wf_retail_return_selection(t,p->'lines');
  SELECT jsonb_agg(jsonb_build_object('id',l->'originalLineId','qty',l->'qty','code',l->'code') ORDER BY l->>'originalLineId')
   INTO selection FROM jsonb_array_elements(quote.lines) l;
  allocation:=wf_return_case_allocation(p_store,t,p->'allocation',quote.amount);
  IF NOT manager AND NOT (allocation @> '[{"method":"CASH"}]') THEN
   RAISE EXCEPTION 'Возврат без наличных оформляет управляющий' USING ERRCODE='42501'; END IF;
  INSERT INTO "RetailReturnCase"("receiptId","openedBy",reason,selection,allocation,"amountRub")
   VALUES(t,actor,note,selection,allocation,quote.amount) RETURNING * INTO c;
 ELSE
  IF c.id IS NULL OR c.id IS DISTINCT FROM (p->>'caseId')::uuid THEN RAISE EXCEPTION 'Открытая заявка не найдена'; END IF;
  cash:=c.allocation @> '[{"method":"CASH"}]';
  IF p_action='cancel' THEN
   IF NOT manager OR NOT aal2 OR (cash AND c."approvedBy" IS NOT NULL AND c."openedBy"=actor) THEN
    RAISE EXCEPTION 'Заявку закрывает управляющий со вторым фактором' USING ERRCODE='42501'; END IF;
   IF coalesce(length(note),0) NOT BETWEEN 1 AND 500 OR p->'noPaymentMade' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Укажите причину и подтвердите, что не было ни одного возврата денег'; END IF;
   UPDATE "RetailReturnCase" SET state='CANCELLED' WHERE id=c.id RETURNING * INTO c;
  ELSIF p_action='attach' THEN
   IF c."openedBy"<>actor OR NOT cash OR NOT coalesce(public.icase_retail_proof_allowed(path,true),false)
    OR NOT wf_return_case_proof(path,actor) THEN RAISE EXCEPTION 'Загрузка заявления не подтверждена' USING ERRCODE='42501'; END IF;
   UPDATE "RetailReturnCase" SET "proofKey"=path WHERE id=c.id RETURNING * INTO c;
  ELSIF p_action='approve' THEN
   IF NOT manager OR NOT aal2 OR c."openedBy"=actor OR NOT cash THEN
    RAISE EXCEPTION 'Нужен другой управляющий со вторым фактором' USING ERRCODE='42501'; END IF;
   IF NOT wf_return_case_proof(c."proofKey",c."openedBy") OR p->'reviewed' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Проверьте приложенное заявление и подтвердите согласование'; END IF;
   SELECT * INTO STRICT quote FROM wf_retail_return_selection(t,c.selection);
   IF quote.amount<>c."amountRub" THEN RAISE EXCEPTION 'Расчёт по чеку изменился'; END IF;
   PERFORM wf_return_case_allocation(p_store,t,c.allocation,quote.amount);
   IF EXISTS(SELECT FROM jsonb_array_elements(c.allocation) x JOIN "Wallet" w ON w.id=(x->>'walletId')::uuid
     WHERE x->>'method'='CASH' AND w."openingBalance"+(SELECT coalesce(sum(e."amountRub"),0) FROM "LedgerEntry" e WHERE e."walletId"=w.id)<(x->>'amount')::numeric)
    THEN RAISE EXCEPTION 'В кассе недостаточно наличных'; END IF;
   IF c."approvedUntil">clock_timestamp() AND EXISTS(
    SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active WHERE sr."storeId"=p_store
     AND sr."userId"=c."approvedBy" AND sr.role IN ('OWNER','MANAGER'))
    THEN RAISE EXCEPTION 'Для заявки уже есть действующее согласование'; END IF;
   UPDATE "RetailReturnCase" SET "approvedBy"=actor,"approvedUntil"=clock_timestamp()+interval '10 minutes'
    WHERE id=c.id RETURNING * INTO c;
  ELSIF p_action='record' THEN
   IF c."openedBy"<>actor OR (NOT cash AND NOT manager) THEN RAISE EXCEPTION 'Выплату отражает автор заявки' USING ERRCODE='42501'; END IF;
   IF p->'confirmed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(refs) IS DISTINCT FROM 'object' OR jsonb_typeof(paid) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Подтвердите фактически выполненный возврат по каждому счёту'; END IF;
   IF cash AND (c."approvedUntil" IS NULL OR c."approvedUntil"<=clock_timestamp()
    OR NOT wf_return_case_proof(c."proofKey",c."openedBy") OR NOT EXISTS(
     SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active WHERE sr."storeId"=p_store
       AND sr."userId"=c."approvedBy" AND sr.role IN ('OWNER','MANAGER'))) THEN
    RAISE EXCEPTION 'Требуется действующее согласование другого управляющего и заявление';
   END IF;
   SELECT * INTO STRICT quote FROM wf_retail_return_selection(t,c.selection);
   IF quote.amount<>c."amountRub" THEN RAISE EXCEPTION 'Расчёт по чеку изменился'; END IF;
   allocation:=wf_return_case_allocation(p_store,t,c.allocation,quote.amount);
   IF (SELECT count(*) FROM jsonb_object_keys(paid))<>jsonb_array_length(allocation) THEN RAISE EXCEPTION 'Укажите фактическую сумму по каждому согласованному счёту'; END IF;
   FOR entry IN SELECT value FROM jsonb_array_elements(allocation) ORDER BY value->>'walletId' LOOP
    IF coalesce(paid->>(entry->>'walletId'),'') !~ '^[0-9]{1,14}(\.[0-9]{1,2})?$'
      THEN RAISE EXCEPTION 'Укажите фактическую сумму по каждому согласованному счёту'; END IF;
    IF (paid->>(entry->>'walletId'))::numeric<>(entry->>'amount')::numeric
      THEN RAISE EXCEPTION 'Фактическая сумма не совпадает с заявкой'; END IF;
    ref:=null;
    IF entry->>'method'<>'CASH' THEN
     reference_count:=reference_count+1; ref:=btrim(refs->>(entry->>'walletId'));
     IF coalesce(length(ref),0) NOT BETWEEN 1 AND 100 OR ref ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Укажите номера всех безналичных операций'; END IF;
     PERFORM pg_advisory_xact_lock(hashtextextended((entry->>'walletId')||lower(ref),303));
     IF EXISTS(SELECT FROM "PaymentSplit" x WHERE x."walletId"=(entry->>'walletId')::uuid AND x."amountRub"<0 AND lower(btrim(x.reference))=lower(ref))
      THEN RAISE EXCEPTION 'Этот номер безналичного возврата уже учтён'; END IF;
    END IF;
    payments:=payments||jsonb_build_object('walletId',entry->'walletId','method',entry->'method','amount',-(entry->>'amount')::numeric,'reference',ref);
   END LOOP;
   IF reference_count<>(SELECT count(*) FROM jsonb_object_keys(refs)) THEN RAISE EXCEPTION 'Есть лишние номера операций'; END IF;
   payload:=jsonb_build_object('refundReceiptId',t,'customerId',r."customerId",'reason',c.reason,'lines',quote.lines,'payments',payments);
   PERFORM set_config('icase.retail_return',p_request::text,true);
   IF cash THEN
    PERFORM set_config('icase.retail_return_case',c.id::text,true);
    payload:=payload||jsonb_build_object('statementId',c.id);
    INSERT INTO "WorkflowApproval"("storeId","approvedBy",purpose,digest,"expiresAt")
     VALUES(p_store,c."approvedBy",'CASH_REFUND',wf_digest(payload),c."approvedUntil") RETURNING id INTO approval;
    payload:=payload||jsonb_build_object('approvalId',approval);
   END IF;
   result:=wf_checkout(p_store,p_request,payload);
   PERFORM set_config('icase.retail_return_case','',true);
   PERFORM set_config('icase.retail_return','',true);
   UPDATE "RetailReturnCase" SET state='POSTED',"postedId"=(result->>'receiptId')::uuid WHERE id=c.id RETURNING * INTO c;
  END IF;
 END IF;
 result:=coalesce(result,'{}'::jsonb)||jsonb_build_object('caseId',c.id,'state',c.state);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,action_key,fingerprint,result);
 PERFORM wf_audit(p_store,'RetailReturnCase',c.id,upper(action_key),CASE WHEN p_action IN ('start','cancel') THEN note END,NULL,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION wf_return_case_access(uuid),wf_return_case_supported(uuid,uuid),wf_return_case_sources(uuid,uuid),
 wf_return_case_allocation(uuid,uuid,jsonb,numeric),wf_return_case_proof(text,uuid),
 public.icase_retail_proof_allowed(text,boolean),public.icase_retail_return_case(uuid,text,jsonb),
 public.icase_retail_return_case_command(uuid,text,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.icase_retail_proof_allowed(text,boolean),public.icase_retail_return_case(uuid,text,jsonb),
 public.icase_retail_return_case_command(uuid,text,jsonb,uuid) TO authenticated;
COMMIT;

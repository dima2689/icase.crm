BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

-- Bindings are provisioned by a trusted CRM administrator after verifying
-- both identities. Receiving a Telegram username cannot create a binding.
CREATE TABLE "TelegramApprover" (
  "userId" uuid PRIMARY KEY REFERENCES "User",
  "telegramUserId" text NOT NULL UNIQUE CHECK ("telegramUserId" ~ '^[1-9][0-9]{0,19}$'),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE "TelegramApprovalRequest" (
  id uuid PRIMARY KEY, "storeId" uuid NOT NULL REFERENCES "Store",
  "requestedBy" uuid NOT NULL REFERENCES "User", "assignedTo" uuid NOT NULL REFERENCES "User",
  purpose text NOT NULL CHECK (purpose='DISCOUNT'), digest text NOT NULL,
  "expiresAt" timestamptz NOT NULL, "decidedAt" timestamptz, accepted boolean,
  "approvalId" uuid UNIQUE REFERENCES "WorkflowApproval",
  summary jsonb NOT NULL,
  CHECK ("requestedBy" <> "assignedTo"),
  CHECK (("decidedAt" IS NULL) = (accepted IS NULL)),
  CHECK (("approvalId" IS NOT NULL) = coalesce(accepted,false))
);

CREATE FUNCTION public.icase_request_telegram_discount(p_store uuid,p_manager uuid,p_request uuid,p_line jsonb,p_customer uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); v "ModelVariant"; limit_pct numeric; qty numeric; discount numeric; price numeric; binding text; h text; prior "TelegramApprovalRequest";
BEGIN
 SELECT s."discountLimitPct" INTO limit_pct FROM "Store" s WHERE s.id=p_store AND s.active AND s."workflowUiEnabled";
 IF NOT FOUND OR NOT EXISTS (
   SELECT FROM "StoreRole" sr JOIN "RolePermission" rp ON rp.role=sr.role AND rp.permission='checkout'
   JOIN "User" u ON u.id=sr."userId" AND u.active WHERE sr."storeId"=p_store AND sr."userId"=actor
 ) THEN RAISE EXCEPTION 'Нет доступа к кассе точки' USING ERRCODE='42501'; END IF;
 SELECT t."telegramUserId" INTO binding FROM "TelegramApprover" t JOIN "User" u ON u.id=t."userId" AND u.active
 WHERE t."userId"=p_manager AND t.active AND p_manager<>actor AND EXISTS (
   SELECT FROM "StoreRole" sr WHERE sr."userId"=p_manager AND sr."storeId"=p_store AND sr.role IN ('OWNER','MANAGER')
 );
 IF binding IS NULL THEN RAISE EXCEPTION 'Нет независимого согласующего на этой точке'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p_line) IS DISTINCT FROM 'object' OR p_line->>'kind' IS DISTINCT FROM 'SALE_ITEM'
     OR p_line ? 'approvalId' OR pg_column_size(p_line)>4096 THEN RAISE EXCEPTION 'Неверная позиция согласования'; END IF;
 SELECT * INTO STRICT v FROM "ModelVariant" WHERE id=(p_line->>'variantId')::uuid AND active;
 price:=v."retailPrice";
 IF EXISTS (SELECT FROM "ProductModel" m WHERE m.id=v."modelId" AND m.tracking='SERIALIZED') THEN
  SELECT coalesce(i."retailPriceRub",v."retailPrice") INTO STRICT price
  FROM "SerialIdentifier" c JOIN "ProductSerialItem" i ON i.id=c."serialId"
  WHERE c.value=wf_identifier(p_line->>'code') AND i."variantId"=v.id AND i."warehouseId"=wf_wh(p_store,'SHOWROOM');
 END IF;
 IF (p_line->>'expectedPriceRub')::numeric IS DISTINCT FROM price THEN RAISE EXCEPTION 'Цена изменилась'; END IF;
 qty:=(p_line->>'qty')::numeric;
 discount:=(p_line->>'discountRub')::numeric;
 IF qty IS NULL OR discount IS NULL OR qty::text IN ('NaN','Infinity','-Infinity') OR discount::text IN ('NaN','Infinity','-Infinity')
   OR qty<=0 OR qty<>round(qty,3) OR discount<=0 OR discount<>round(discount,2)
   OR discount>qty*price OR discount*100<=limit_pct*qty*price THEN
  RAISE EXCEPTION 'Скидка не соответствует правилам согласования';
 END IF;
 h:=wf_digest(p_line||jsonb_build_object('customerId',p_customer));
 INSERT INTO "TelegramApprovalRequest"(id,"storeId","requestedBy","assignedTo",purpose,digest,"expiresAt",summary)
 VALUES(p_request,p_store,actor,p_manager,'DISCOUNT',h,clock_timestamp()+interval '5 minutes',
  jsonb_build_object('product',v.name,'quantity',qty,'discountRub',discount,'totalRub',qty*price-discount))
 ON CONFLICT(id) DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO STRICT prior FROM "TelegramApprovalRequest" WHERE id=p_request;
  IF (prior."storeId",prior."requestedBy",prior."assignedTo",prior.digest) IS DISTINCT FROM (p_store,actor,p_manager,h) THEN
   RAISE EXCEPTION 'Идентификатор уже занят другим согласованием';
  END IF;
 ELSE
  PERFORM wf_audit(p_store,'TelegramApprovalRequest',p_request,'TELEGRAM_APPROVAL_REQUESTED',null,null,jsonb_build_object('purpose','DISCOUNT'));
 END IF;
 RETURN p_request;
END $$;

CREATE FUNCTION public.icase_telegram_approval_status(p_request uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('status',CASE WHEN a.accepted IS FALSE THEN 'REJECTED'
   WHEN a."expiresAt"<=statement_timestamp() OR w."usedAt" IS NOT NULL THEN 'EXPIRED'
   WHEN a.accepted THEN 'APPROVED' ELSE 'PENDING' END,
   'approvalId',CASE WHEN a.accepted AND w."expiresAt">statement_timestamp() AND w."usedAt" IS NULL THEN a."approvalId" END)
 FROM "TelegramApprovalRequest" a LEFT JOIN "WorkflowApproval" w ON w.id=a."approvalId"
 WHERE a.id=p_request AND a."requestedBy"=wf_actor()
   AND EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
    WHERE sr."storeId"=a."storeId" AND sr."userId"=wf_actor())
$$;

CREATE FUNCTION public.bot_workflow_approval_decide(p_request uuid,p_telegram_user text,p_approve boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE a "TelegramApprovalRequest"; who uuid; approval uuid;
BEGIN
 SELECT * INTO a FROM "TelegramApprovalRequest" WHERE id=p_request FOR UPDATE;
 IF NOT FOUND OR p_approve IS NULL THEN RETURN 'unavailable'; END IF;
 SELECT t."userId" INTO who FROM "TelegramApprover" t JOIN "User" u ON u.id=t."userId" AND u.active
 JOIN "Store" s ON s.id=a."storeId" AND s.active AND s."workflowUiEnabled"
 WHERE t."telegramUserId"=p_telegram_user AND t.active AND t."userId"=a."assignedTo" AND t."userId"<>a."requestedBy"
   AND EXISTS(SELECT FROM "StoreRole" sr WHERE sr."storeId"=a."storeId" AND sr."userId"=t."userId" AND sr.role IN ('OWNER','MANAGER'));
 IF NOT FOUND THEN RETURN 'unavailable'; END IF;
 IF a."decidedAt" IS NOT NULL THEN RETURN 'already_decided'; END IF;
 IF a."expiresAt"<=clock_timestamp() THEN RETURN 'unavailable'; END IF;
 IF p_approve THEN
   INSERT INTO "WorkflowApproval"("storeId","approvedBy",purpose,digest,"expiresAt")
   VALUES(a."storeId",who,a.purpose,a.digest,a."expiresAt") RETURNING id INTO approval;
 END IF;
 UPDATE "TelegramApprovalRequest" SET accepted=p_approve,"decidedAt"=clock_timestamp(),"approvalId"=approval WHERE id=a.id;
 INSERT INTO "AuditLog"("storeId","userId",entity,"entityId",action,"afterData")
 VALUES(a."storeId",who,'TelegramApprovalRequest',a.id::text,
   CASE WHEN p_approve THEN 'TELEGRAM_APPROVED' ELSE 'TELEGRAM_REJECTED' END,jsonb_build_object('purpose',a.purpose));
 RETURN CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
END $$;

-- Telegram approval tokens additionally bind the original employee.
CREATE OR REPLACE FUNCTION wf_approval(store_id uuid,purpose text,p jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
BEGIN
 UPDATE "WorkflowApproval" a SET "usedAt"=now()
 WHERE a.id=(p->>'approvalId')::uuid AND a."storeId"=store_id AND a.purpose=$2
   AND a."approvedBy"<>wf_actor() AND a.digest=wf_digest(p-'approvalId') AND a."usedAt" IS NULL AND a."expiresAt">clock_timestamp()
   AND EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
       WHERE sr."userId"=a."approvedBy" AND sr."storeId"=store_id AND sr.role IN ('MANAGER','OWNER'))
   AND NOT EXISTS(SELECT FROM "TelegramApprovalRequest" t WHERE t."approvalId"=a.id
     AND (t."requestedBy"<>wf_actor() OR NOT EXISTS(SELECT FROM "TelegramApprover" b WHERE b."userId"=t."assignedTo" AND b.active)));
 IF NOT FOUND THEN RAISE EXCEPTION 'Требуется действующее согласование для этой операции'; END IF;
END $$;

CREATE FUNCTION public.bot_workflow_approval_webhook_valid(p_secret text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE configured text;
BEGIN
 IF p_secret IS NULL OR length(p_secret) NOT BETWEEN 32 AND 256 OR to_regclass('vault.decrypted_secrets') IS NULL THEN
   RETURN false;
 END IF;
 EXECUTE $sql$SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='icase_telegram_approval_webhook_secret'$sql$ INTO configured;
 RETURN coalesce(length(configured) BETWEEN 32 AND 256 AND sha256(convert_to(p_secret,'UTF8'))=sha256(convert_to(configured,'UTF8')),false);
END $$;
REVOKE ALL ON FUNCTION public.bot_workflow_approval_webhook_valid(text) FROM PUBLIC;
DO $webhook_privileges$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
  REVOKE ALL ON FUNCTION public.bot_workflow_approval_webhook_valid(text) FROM anon;
 END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  REVOKE ALL ON FUNCTION public.bot_workflow_approval_webhook_valid(text) FROM authenticated;
 END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
  GRANT EXECUTE ON FUNCTION public.bot_workflow_approval_webhook_valid(text) TO service_role;
 END IF;
END
$webhook_privileges$;

REVOKE ALL ON FUNCTION public.icase_request_telegram_discount(uuid,uuid,uuid,jsonb,uuid),
 public.icase_telegram_approval_status(uuid),public.bot_workflow_approval_decide(uuid,text,boolean) FROM PUBLIC;
DO $privileges$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN
  REVOKE ALL ON FUNCTION public.icase_request_telegram_discount(uuid,uuid,uuid,jsonb,uuid),
   public.icase_telegram_approval_status(uuid),public.bot_workflow_approval_decide(uuid,text,boolean) FROM anon;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_request_telegram_discount(uuid,uuid,uuid,jsonb,uuid),
   public.icase_telegram_approval_status(uuid) TO authenticated;
  REVOKE ALL ON FUNCTION public.bot_workflow_approval_decide(uuid,text,boolean) FROM authenticated;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN
  GRANT EXECUTE ON FUNCTION public.bot_workflow_approval_decide(uuid,text,boolean) TO service_role;
 END IF;
END
$privileges$;
COMMIT;

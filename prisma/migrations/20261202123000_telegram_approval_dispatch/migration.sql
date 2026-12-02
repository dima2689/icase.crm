BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

ALTER TABLE "TelegramApprovalRequest"
 ADD COLUMN "notificationState" text NOT NULL DEFAULT 'PENDING'
   CHECK ("notificationState" IN ('PENDING','SENDING','SENT','FAILED','UNKNOWN')),
 ADD COLUMN "notifyAfter" timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN "notificationAttempt" uuid,
 ADD COLUMN "notificationStartedAt" timestamptz;
CREATE INDEX telegram_approval_notify ON "TelegramApprovalRequest"("notificationState","notifyAfter");

CREATE FUNCTION public.icase_telegram_discount_managers(p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(m ORDER BY m.name,m.id),'[]'::jsonb) FROM (
   SELECT DISTINCT u.id,u.name FROM "StoreRole" sr
   JOIN "Store" s ON s.id=sr."storeId" AND s.active AND s."workflowUiEnabled"
   JOIN "User" u ON u.id=sr."userId" AND u.active
   JOIN "TelegramApprover" a ON a."userId"=u.id AND a.active
   WHERE sr."storeId"=p_store AND sr.role IN ('OWNER','MANAGER') AND u.id<>wf_actor()
   AND EXISTS (
     SELECT FROM "StoreRole" my JOIN "RolePermission" perm ON perm.role=my.role AND perm.permission='checkout'
     JOIN "User" me ON me.id=my."userId" AND me.active WHERE my."storeId"=p_store AND my."userId"=wf_actor()
   )
 ) m
$$;

CREATE OR REPLACE FUNCTION public.icase_telegram_approval_status(p_request uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('status',CASE WHEN a.accepted IS FALSE THEN 'REJECTED'
   WHEN a."expiresAt"<=statement_timestamp() OR w."usedAt" IS NOT NULL THEN 'EXPIRED'
   WHEN a.accepted THEN 'APPROVED' ELSE 'PENDING' END,
   'notification',a."notificationState",
   'approvalId',CASE WHEN s."workflowUiEnabled" AND a.accepted AND w."expiresAt">statement_timestamp() AND w."usedAt" IS NULL THEN a."approvalId" END)
 FROM "TelegramApprovalRequest" a JOIN "Store" s ON s.id=a."storeId" AND s.active
 LEFT JOIN "WorkflowApproval" w ON w.id=a."approvalId"
 WHERE a.id=p_request AND a."requestedBy"=wf_actor()
   AND EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
    WHERE sr."storeId"=a."storeId" AND sr."userId"=wf_actor())
$$;

CREATE FUNCTION public.bot_workflow_approval_sender_token() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE token text;
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN NULL; END IF;
 EXECUTE $q$SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='icase_telegram_approval_bot_token'
 AND EXISTS(SELECT FROM vault.decrypted_secrets WHERE name='icase_telegram_approval_webhook_secret' AND length(decrypted_secret) BETWEEN 32 AND 256)$q$
 INTO token;
 RETURN token;
END $$;

CREATE FUNCTION public.bot_workflow_approval_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE r record;
BEGIN
 UPDATE "TelegramApprovalRequest" SET "notificationState"='UNKNOWN'
 WHERE "notificationState"='SENDING' AND "notificationStartedAt"<statement_timestamp()-interval '40 seconds';
 WITH candidate AS (
  SELECT a.id, b."telegramUserId" AS chat,s.name AS point,u.name AS employee
  FROM "TelegramApprovalRequest" a JOIN "Store" s ON s.id=a."storeId" AND s.active AND s."workflowUiEnabled"
  JOIN "TelegramApprover" b ON b."userId"=a."assignedTo" AND b.active
  JOIN "User" u ON u.id=a."requestedBy" AND u.active
  JOIN "User" manager ON manager.id=a."assignedTo" AND manager.active
  WHERE a."notificationState"='PENDING' AND a."notifyAfter"<=statement_timestamp()
   AND a."expiresAt">statement_timestamp() AND a."decidedAt" IS NULL
   AND EXISTS (SELECT FROM "StoreRole" x WHERE x."storeId"=a."storeId" AND x."userId"=a."assignedTo" AND x.role IN ('OWNER','MANAGER'))
  ORDER BY a."expiresAt",a.id LIMIT 1 FOR UPDATE OF a SKIP LOCKED
 )
 UPDATE "TelegramApprovalRequest" a SET "notificationState"='SENDING',"notificationAttempt"=gen_random_uuid(),
  "notificationStartedAt"=statement_timestamp()
 FROM candidate c WHERE a.id=c.id RETURNING a.id,a."notificationAttempt",a.summary,c.chat,c.point,c.employee INTO r;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('id',r.id,'attempt',r."notificationAttempt",'chatId',r.chat,'point',r.point,'employee',r.employee,'summary',r.summary);
END $$;

CREATE FUNCTION public.bot_workflow_approval_finish(p_id uuid,p_attempt uuid,p_state text,p_delay integer DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('SENT','FAILED','UNKNOWN','PENDING')
   OR (p_state='PENDING' AND (p_delay IS NULL OR p_delay<1)) THEN RAISE EXCEPTION 'Invalid notification outcome'; END IF;
 UPDATE "TelegramApprovalRequest" SET "notificationState"=p_state,
   "notifyAfter"=CASE WHEN p_state='PENDING' THEN statement_timestamp()+make_interval(secs=>p_delay) ELSE "notifyAfter" END
 WHERE id=p_id AND "notificationAttempt"=p_attempt AND "notificationState"='SENDING';
 RETURN FOUND;
END $$;

DO $grants$
DECLARE signature text; role_name text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['icase_telegram_discount_managers(uuid)','bot_workflow_approval_sender_token()',
   'bot_workflow_approval_claim()','bot_workflow_approval_finish(uuid,uuid,text,integer)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION public.'||signature||' FROM PUBLIC';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.'||signature||' FROM '||quote_ident(role_name);
   END IF;
  END LOOP;
  IF signature LIKE 'bot_%' AND EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN
   EXECUTE 'GRANT EXECUTE ON FUNCTION public.'||signature||' TO service_role';
  ELSIF signature LIKE 'icase_%' AND EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
   EXECUTE 'GRANT EXECUTE ON FUNCTION public.'||signature||' TO authenticated';
  END IF;
 END LOOP;
END $grants$;
COMMIT;

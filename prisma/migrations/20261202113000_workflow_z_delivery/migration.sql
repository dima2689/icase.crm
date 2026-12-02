BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "ZDigestDelivery" (
  "storeId" uuid NOT NULL REFERENCES "Store", day date NOT NULL, payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','SENT','UNKNOWN','FAILED')),
  "attemptId" uuid, "attemptedAt" timestamptz, "retryAt" timestamptz NOT NULL DEFAULT now(),
  "messageId" text, PRIMARY KEY ("storeId",day)
);
CREATE INDEX z_digest_due ON "ZDigestDelivery"(status,"retryAt");

CREATE FUNCTION public.bot_workflow_z_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN '{}'::jsonb; END IF;
 EXECUTE $query$SELECT coalesce(jsonb_object_agg(name,decrypted_secret),'{}'::jsonb)
 FROM vault.decrypted_secrets WHERE name IN ('icase_z_telegram_token','icase_z_telegram_chat_id')$query$ INTO result;
 RETURN result;
END $$;

CREATE FUNCTION public.bot_workflow_z_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE entry "ZDigestDelivery"; now_at timestamptz := statement_timestamp();
BEGIN
 -- Telegram has no caller-supplied idempotency key. Never resend an ambiguous attempt.
 UPDATE "ZDigestDelivery" SET status='UNKNOWN'
 WHERE status='SENDING' AND "attemptedAt"<now_at-interval '10 minutes';

 INSERT INTO "ZDigestDelivery"("storeId",day,payload)
 SELECT (r.report->>'storeId')::uuid,(r.report->>'day')::date,r.report
 FROM (
  SELECT DISTINCT (now_at AT TIME ZONE s."timeZone")::date-offset_days AS business_day
  FROM "Store" s CROSS JOIN (VALUES (0),(1)) d(offset_days)
  WHERE s.active AND s."workflowUiEnabled" AND NOT s."isTest" AND s.name !~* '^QA-'
 ) d CROSS JOIN LATERAL jsonb_array_elements(wf_z_digest(d.business_day,now_at)) r(report)
 JOIN "Store" s ON s.id=(r.report->>'storeId')::uuid
 WHERE d.business_day BETWEEN (now_at AT TIME ZONE s."timeZone")::date-1 AND (now_at AT TIME ZONE s."timeZone")::date
 ON CONFLICT ("storeId",day) DO NOTHING;

 WITH next AS (
  SELECT d."storeId",d.day FROM "ZDigestDelivery" d JOIN "Store" s ON s.id=d."storeId"
  WHERE d.status='PENDING' AND d."retryAt"<=now_at AND s.active AND s."workflowUiEnabled"
   AND NOT s."isTest" AND s.name !~* '^QA-'
  ORDER BY d.day,d."storeId" LIMIT 1 FOR UPDATE OF d SKIP LOCKED
 )
 UPDATE "ZDigestDelivery" d SET status='SENDING',"attemptId"=gen_random_uuid(),"attemptedAt"=now_at
 FROM next n WHERE d."storeId"=n."storeId" AND d.day=n.day RETURNING d.* INTO entry;

 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('attemptId',entry."attemptId",'storeId',entry."storeId",'day',entry.day,'report',entry.payload);
END $$;

CREATE FUNCTION public.bot_workflow_z_finish(p_store uuid,p_day date,p_attempt uuid,p_status text,
 p_message text DEFAULT NULL,p_retry integer DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('SENT','FAILED','UNKNOWN','PENDING')
 OR (p_status='SENT' AND (p_message IS NULL OR p_message !~ '^[0-9]+$'))
 OR (p_status='PENDING' AND (p_retry IS NULL OR p_retry<1)) THEN
  RAISE EXCEPTION 'Invalid Z digest delivery outcome';
 END IF;
 UPDATE "ZDigestDelivery" SET status=p_status,
  "messageId"=CASE WHEN p_status='SENT' THEN p_message END,
  "retryAt"=CASE WHEN p_status='PENDING' THEN statement_timestamp()+make_interval(secs=>p_retry) ELSE "retryAt" END
 WHERE "storeId"=p_store AND day=p_day AND "attemptId"=p_attempt AND status='SENDING';
 RETURN FOUND;
END $$;

DO $access$
DECLARE signature text; actor text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['bot_workflow_z_settings()','bot_workflow_z_claim()','bot_workflow_z_finish(uuid,date,uuid,text,text,integer)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION public.'||signature||' FROM PUBLIC';
  FOREACH actor IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF EXISTS (SELECT FROM pg_roles WHERE rolname=actor) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.'||signature||' FROM '||quote_ident(actor);
   END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
   EXECUTE 'GRANT EXECUTE ON FUNCTION public.'||signature||' TO service_role';
  END IF;
 END LOOP;
END
$access$;
COMMIT;

BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
DO $queue$
DECLARE s uuid:=gen_random_uuid(); disabled uuid:=gen_random_uuid(); a uuid; b uuid; report jsonb;
BEGIN
 INSERT INTO "Store"(id,name,"workflowUiEnabled") VALUES(s,'Точка доставки Z',true),(disabled,'Выключенная Z',false);
 INSERT INTO "ZDigestDelivery"("storeId",day,payload) VALUES(s,'2024-01-01','{}'),(s,'2024-01-02','{}'),(disabled,'2024-01-01','{}');
 report:=public.bot_workflow_z_claim();
 a:=(report->>'attemptId')::uuid;
 IF a IS NULL OR report->>'day' <> '2024-01-01' THEN RAISE EXCEPTION 'Неверная выдача первой попытки'; END IF;
 IF public.bot_workflow_z_finish(s,'2024-01-01',gen_random_uuid(),'SENT','1') THEN RAISE EXCEPTION 'Принята чужая попытка'; END IF;
 report:=public.bot_workflow_z_claim();
 b:=(report->>'attemptId')::uuid;
 IF b IS NULL OR report->>'day' <> '2024-01-02' THEN RAISE EXCEPTION 'Повторно выдан уже занятый отчёт'; END IF;
 IF public.bot_workflow_z_claim() IS NOT NULL THEN RAISE EXCEPTION 'Выдан отчёт выключенной точки или занятая попытка'; END IF;
 IF NOT public.bot_workflow_z_finish(s,'2024-01-01',a,'SENT','81') THEN RAISE EXCEPTION 'Подтверждение не принято'; END IF;
 IF NOT public.bot_workflow_z_finish(s,'2024-01-02',b,'PENDING',NULL,120) THEN RAISE EXCEPTION 'Очередь не отложена'; END IF;
 IF public.bot_workflow_z_claim() IS NOT NULL THEN RAISE EXCEPTION 'Очередь выдана до срока повтора'; END IF;
 UPDATE "ZDigestDelivery" SET status='SENDING',"attemptedAt"=statement_timestamp()-interval '11 minutes'
 WHERE "storeId"=s AND day='2024-01-02';
 report:=public.bot_workflow_z_claim();
 IF report IS NOT NULL OR NOT EXISTS (
   SELECT FROM "ZDigestDelivery" WHERE "storeId"=s AND day='2024-01-02' AND status='UNKNOWN'
 ) THEN RAISE EXCEPTION 'Неопределённый результат нельзя повторять'; END IF;
 IF has_function_privilege('authenticated','public.bot_workflow_z_settings()','EXECUTE')
   OR has_function_privilege('anon','public.bot_workflow_z_claim()','EXECUTE') THEN RAISE EXCEPTION 'Доступ к закрытой очереди'; END IF;
END
$queue$;
ROLLBACK;

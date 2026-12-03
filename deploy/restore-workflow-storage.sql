\set ON_ERROR_STOP on
DO $restore$
BEGIN
 IF to_regclass('icase_next."Store"') IS NULL OR to_regprocedure('public.icase_evidence_upload_allowed(text)') IS NULL THEN
  RAISE EXCEPTION 'Не удалось восстановить схему нового учёта';
 END IF;
 IF NOT EXISTS (SELECT FROM storage.buckets WHERE id='icase-workflow-evidence' AND NOT public) THEN
  RAISE EXCEPTION 'Не удалось восстановить закрытое хранилище документов';
 END IF;
 DROP POLICY IF EXISTS icase_workflow_upload ON storage.objects;
 CREATE POLICY icase_workflow_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id='icase-workflow-evidence' AND owner_id::text=split_part(name,'/',3)
    AND public.icase_evidence_upload_allowed(name));

 -- The application dump restores its own tables and procedures, but the storage
 -- archive only includes data. Restore the policies when this backup has the feature.
 IF to_regclass('icase_next."RetailReturnCase"') IS NOT NULL
    OR to_regprocedure('public.icase_retail_proof_allowed(text,boolean)') IS NOT NULL THEN
  IF to_regclass('icase_next."RetailReturnCase"') IS NULL
     OR to_regprocedure('public.icase_retail_proof_allowed(text,boolean)') IS NULL THEN
   RAISE EXCEPTION 'Не удалось восстановить правила доступа к заявлениям на возврат';
  END IF;
  DROP POLICY IF EXISTS icase_retail_proof_upload ON storage.objects;
  DROP POLICY IF EXISTS icase_retail_proof_review ON storage.objects;
  CREATE POLICY icase_retail_proof_upload ON storage.objects FOR INSERT TO authenticated
   WITH CHECK(bucket_id='icase-workflow-evidence' AND owner_id::text=split_part(name,'/',3) AND public.icase_retail_proof_allowed(name,true));
  CREATE POLICY icase_retail_proof_review ON storage.objects FOR SELECT TO authenticated
   USING(bucket_id='icase-workflow-evidence' AND public.icase_retail_proof_allowed(name,false));
 END IF;
END
$restore$;

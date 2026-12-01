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
END
$restore$;

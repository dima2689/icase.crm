BEGIN;
-- The storage service is reconstructed from data, so policies in its schema
-- have to be rebuilt separately after the application schema is restored.
CREATE TEMP TABLE workflow_storage_expected AS
 SELECT * FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
 AND policyname IN ('icase_workflow_upload','icase_retail_proof_upload','icase_retail_proof_review');

DROP POLICY icase_workflow_upload ON storage.objects;
DROP POLICY icase_retail_proof_upload ON storage.objects;
DROP POLICY icase_retail_proof_review ON storage.objects;

\ir ../../deploy/restore-workflow-storage.sql
\ir ../../deploy/restore-workflow-storage.sql

DO $$
BEGIN
 IF (SELECT count(*) FROM workflow_storage_expected)<>3 OR EXISTS (
  SELECT * FROM workflow_storage_expected
  EXCEPT
  SELECT * FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
 ) THEN RAISE EXCEPTION 'Хранилище восстановлено без точных правил доступа'; END IF;
END $$;
ROLLBACK;

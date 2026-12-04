-- Run on the source matching the backup's snapshot, as the backup role.
-- Outputs counts only. No schema initialization, snapshots taken, or exports.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
\if :{?snapshot}
SET TRANSACTION SNAPSHOT :'snapshot';
SET LOCAL icase.pilot_snapshot_pinned = 'on';
\else
SET LOCAL icase.pilot_snapshot_pinned = 'off';
\endif
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '3s';
SET LOCAL row_security = off;
SET LOCAL search_path = pg_catalog;
DO $scope$
DECLARE
  target oid := to_regnamespace('icase_next');
  item record;
  populated boolean;
  inspected int := 0;
  populated_tables int := 0;
  uninspected int := 0;
  bootstrap_only int := 0;
  changed_reference int := 0;
  expected_hash text;
  observed_hash text;
BEGIN
  IF target IS NOT NULL THEN
    FOR item IN
      SELECT c.relname, c.relkind, c.relispopulated FROM pg_class c
      WHERE c.relnamespace=target
        AND c.relkind IN ('r','p','m','f')
        AND c.relname <> '_prisma_migrations'
      ORDER BY c.relname
    LOOP
      -- Do not exercise external tables, views or inherited children.
      -- Partition members in this schema are checked as their own relations.
      IF item.relkind='f' OR (item.relkind='m' AND NOT item.relispopulated) OR EXISTS (
        SELECT 1 FROM pg_inherits i
        JOIN pg_class child ON child.oid=i.inhrelid
        JOIN pg_class parent ON parent.oid=i.inhparent
        WHERE parent.relnamespace=target AND parent.relname=item.relname
          AND child.relnamespace<>target
      ) THEN
        uninspected := uninspected + 1;
        CONTINUE;
      END IF;
      -- These are deterministic seeds, not business data. A changed seed
      -- is still state to preserve. CI checks the hashes against bootstrap.
      expected_hash := CASE item.relname
        WHEN 'RolePermission' THEN 'ba5b6c067f4474ca3b67b8f524d51f2f'
        WHEN 'SerialTransition' THEN '8d01781ff69b5432b31c28fca642709c'
        WHEN 'RepairTransition' THEN '549a7b3ee16cd890639cc6498e715f86'
      END;
      IF expected_hash IS NOT NULL THEN
        EXECUTE format(
          'SELECT md5(coalesce(string_agg(j, chr(10) ORDER BY j COLLATE "C"), %L)) FROM (SELECT to_jsonb(x)::text j FROM ONLY %I.%I x) f',
          '', 'icase_next', item.relname
        ) INTO observed_hash;
        inspected := inspected + 1;
        IF observed_hash=expected_hash THEN bootstrap_only := bootstrap_only + 1;
        ELSE changed_reference := changed_reference + 1;
        END IF;
        CONTINUE;
      END IF;
      EXECUTE format('SELECT EXISTS (SELECT FROM ONLY %I.%I)', 'icase_next', item.relname) INTO populated;
      inspected := inspected + 1;
      IF populated THEN populated_tables := populated_tables + 1; END IF;
    END LOOP;
  END IF;
  PERFORM set_config('icase.pilot_backup_scope', jsonb_build_object(
    'checkedAt', transaction_timestamp(),
    'workflowSchemaPresent', target IS NOT NULL,
    'sourceSnapshotPinned', coalesce(current_setting('icase.pilot_snapshot_pinned',true),'off')='on',
    'inspectedRelations', inspected,
    'populatedRelations', populated_tables,
    'uninspectedRelations', uninspected,
    'bootstrapOnlyRelations', bootstrap_only,
    'changedReferenceRelations', changed_reference,
    'requiresWorkflowCoverage', populated_tables > 0 OR uninspected > 0 OR changed_reference > 0
  )::text, true);
END
$scope$;
SELECT current_setting('icase.pilot_backup_scope')::jsonb;
ROLLBACK;

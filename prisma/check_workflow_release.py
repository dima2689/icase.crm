#!/usr/bin/env python3
"""Generate the read-only release preflight; does not connect to any database."""
import argparse
import hashlib
from pathlib import Path
import re


def manifest(directory):
    result = []
    for path in sorted(directory.glob("*/migration.sql")):
        name = path.parent.name
        if not re.fullmatch(r"\d{14}_[a-z0-9_]+", name):
            raise ValueError(f"Unexpected migration name: {name}")
        result.append((name, hashlib.sha256(path.read_bytes()).hexdigest()))
    if not result:
        raise ValueError("No workflow migrations found")
    if len({name for name, _ in result}) != len(result):
        raise ValueError("Duplicate workflow migration")
    return result


def render(records, *, capture=False):
    values = ",\n ".join(f"('{name}','{checksum}')" for name, checksum in records)
    header = r"""\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';
"""
    checks = r"""SELECT (to_regclass('icase_next._prisma_migrations') IS NOT NULL
 AND to_regclass('icase_next."Store"') IS NOT NULL) AS has_schema \gset
\if :has_schema
WITH expected(name, checksum) AS (VALUES
 """ + values + r"""
), history AS (
 SELECT migration_name name, checksum, finished_at
 FROM icase_next._prisma_migrations WHERE rolled_back_at IS NULL
), matched AS (
 SELECT e.name, count(h.name) entries,
 count(*) FILTER (WHERE h.finished_at IS NOT NULL AND h.checksum=e.checksum) matches,
 count(*) FILTER (WHERE h.finished_at IS NOT NULL AND h.checksum IS DISTINCT FROM e.checksum) changed,
 count(*) FILTER (WHERE h.name IS NOT NULL AND h.finished_at IS NULL) unfinished
 FROM expected e LEFT JOIN history h USING(name) GROUP BY e.name
), missing AS (SELECT name FROM matched WHERE entries=0),
duplicates AS (SELECT name FROM matched WHERE entries>1),
changed AS (SELECT name FROM matched WHERE changed>0),
unfinished AS (SELECT name FROM matched WHERE unfinished>0),
unknown AS (SELECT DISTINCT h.name FROM history h WHERE NOT EXISTS(SELECT FROM expected e WHERE e.name=h.name)),
counts AS (
 SELECT count(*) FILTER (WHERE active) registered,
        count(*) FILTER (WHERE active AND "workflowUiEnabled") enabled
 FROM icase_next."Store"
), gates AS (
 SELECT to_regprocedure('public.icase_workspace(uuid,text,jsonb)') IS NOT NULL AS workspace,
        to_regprocedure('public.icase_shift_close_counted(uuid,jsonb,uuid)') IS NOT NULL AS counted_close,
        to_regclass('public.icase_legacy_cutover') IS NOT NULL AND (
          SELECT count(DISTINCT c.relname)=11 FROM pg_catalog.pg_trigger t
          JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
          JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND t.tgname='trg_icase_legacy_ledger'
          AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal
          AND t.tgfoid=to_regprocedure('public.icase_fence_legacy_ledger()')
          AND c.relname IN ('shifts','sales','returns','repairs','preorders','stock','stock_movements',
                           'stock_docs','units','cash_ops','fin_ops')
        ) AS legacy_fence
)
SELECT jsonb_build_object(
 'schemaReady', g.workspace AND g.counted_close AND g.legacy_fence AND NOT EXISTS
   (SELECT FROM matched WHERE entries<>1 OR matches<>1) AND NOT EXISTS(SELECT FROM unknown),
 'workflowSchemaPresent',true,
 'legacyFencePresent',g.legacy_fence,
 'workspaceApiPresent',g.workspace,
 'countedCloseApiPresent',g.counted_close,
 'activeStores',c.registered,
 'activeWorkflowStores',c.enabled,
 'missingMigrations',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM missing),'[]'),
 'duplicateMigrations',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM duplicates),'[]'),
 'changedMigrations',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM changed),'[]'),
 'unfinishedMigrations',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM unfinished),'[]'),
 'unknownMigrations',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM unknown),'[]'),
 'fieldAcceptanceVerified',false
) AS report FROM counts c CROSS JOIN gates g
@REPORT@
\else
SELECT jsonb_build_object('schemaReady',false,'workflowSchemaPresent',false,
 'legacyFencePresent',to_regclass('public.icase_legacy_cutover') IS NOT NULL,
 'fieldAcceptanceVerified',false) AS report
@REPORT@
\endif
"""
    if capture:
        return checks.replace('@REPORT@', r'\gset pilot_release_')
    return header + checks.replace('@REPORT@', ';') + 'ROLLBACK;\n'


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("migrations", type=Path, help="candidate's prisma/migrations directory")
    args = parser.parse_args()
    print(render(manifest(args.migrations)), end="")

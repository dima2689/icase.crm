#!/usr/bin/env python3
"""Generate a point acceptance report as one read-only PostgreSQL snapshot."""
import argparse
from pathlib import Path
import re
import uuid

from check_workflow_release import manifest, render as release_preflight

HERE = Path(__file__).resolve().parent


def render(point, commit, *, capture=False):
    # Values used in psql metacommands have a strictly bounded alphabet.
    point = str(uuid.UUID(str(point)))
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Commit must be a full lower-case Git SHA")
    header = rf"""\set ON_ERROR_STOP on
\set point {point}
\set pilot_commit {commit}
\set pilot_acceptance true
"""
    if not capture:
        header += """BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';
"""
    capabilities = ("SET LOCAL statement_timeout = '60s';\n" if not capture else "") + r"""SELECT NOT EXISTS (
 SELECT FROM unnest(ARRAY['points','warehouses','stock','units','products','shifts','cash_ops',
                          'fin_accounts','fin_ops','preorders','repairs']) AS x(name)
 WHERE to_regclass(format('public.%I',x.name)) IS NULL
) AS pilot_has_source,
NOT EXISTS (
 SELECT FROM unnest(ARRAY['Store','SubWarehouse','BatchStock','ProductSerialItem','SerialIdentifier','Advance',
                          'CustomerOrder','RepairOrder','Wallet','LedgerEntry']) AS x(name)
 WHERE to_regclass(format('icase_next.%I',x.name)) IS NULL
) AS pilot_has_target,
to_regclass('public.icase_legacy_cutover') IS NOT NULL AS pilot_has_fence_latch,
to_regclass('storage.buckets') IS NOT NULL AS pilot_has_buckets \gset
\set pilot_inventory_report '{}'
\set pilot_finance_report '{}'
\set pilot_match_report '{}'
\set pilot_cutover_marked false
\set pilot_target_writable false
\set pilot_proof_configured false
\set pilot_drawer_matches false
\if :pilot_has_fence_latch
SELECT EXISTS(SELECT FROM public.icase_legacy_cutover WHERE point_id=:'point'::uuid) AS pilot_cutover_marked \gset
\endif
\if :pilot_has_target
SELECT EXISTS(SELECT FROM icase_next."Store" WHERE id=:'point'::uuid AND active AND ("workflowUiEnabled" OR "isTest")) AS pilot_target_writable \gset
\endif
\if :pilot_has_buckets
SELECT EXISTS(SELECT FROM storage.buckets WHERE id='icase-workflow-evidence' AND NOT public)
 AND EXISTS(SELECT FROM pg_class WHERE oid=to_regclass('storage.objects') AND relrowsecurity)
 AND EXISTS(SELECT FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
            AND policyname='icase_retail_proof_upload' AND cmd='INSERT' AND roles=ARRAY['authenticated']::name[])
 AND EXISTS(SELECT FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
            AND policyname='icase_retail_proof_review' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[])
 AND to_regprocedure('public.icase_retail_proof_allowed(text,boolean)') IS NOT NULL
 AND to_regprocedure('public.icase_retail_return_case_command(uuid,text,jsonb,uuid)') IS NOT NULL
 AS pilot_proof_configured \gset
\endif
"""
    aggregate = r"""-- Output is allow-listed: no object identifiers, names, serial values, balances or customer data.
WITH quantities AS (
 SELECT :'pilot_release_report'::jsonb AS release,
        :'pilot_inventory_report'::jsonb AS inventory,
        :'pilot_finance_report'::jsonb AS finance,
        :'pilot_match_report'::jsonb AS balance
), checks AS (
 SELECT *,coalesce((release->>'schemaReady')::boolean,false) AS release_ok,
   coalesce((inventory->>'inventoryChecksPassed')::boolean,false) AS inventory_ok,
   coalesce((finance->>'sourceChecksPassed')::boolean,false) AS finance_ok,
   coalesce((balance->>'pointBalancesMatch')::boolean,false) AS match_ok,
   :'pilot_has_source'::boolean AS source_tables,
   :'pilot_has_target'::boolean AS target_tables,
   :'pilot_target_writable'::boolean AS writable,
   :'pilot_cutover_marked'::boolean AS cutover,
   :'pilot_proof_configured'::boolean AS proof,
   :'pilot_drawer_matches'::boolean AS drawer_matches
 FROM quantities
)
SELECT jsonb_build_object(
 'candidateCommit',:'pilot_commit',
 'checkedAt',transaction_timestamp(),
 'release',jsonb_build_object(
    'schemaReady',release_ok,'workflowSchemaPresent',release->'workflowSchemaPresent',
    'legacyFencePresent',release->'legacyFencePresent',
    'missingMigrations',coalesce(jsonb_array_length(release->'missingMigrations'),0),
    'changedMigrations',coalesce(jsonb_array_length(release->'changedMigrations'),0),
    'duplicateMigrations',coalesce(jsonb_array_length(release->'duplicateMigrations'),0),
    'unfinishedMigrations',coalesce(jsonb_array_length(release->'unfinishedMigrations'),0),
    'unknownMigrations',coalesce(jsonb_array_length(release->'unknownMigrations'),0)),
 'inventory',jsonb_build_object(
    'checked',source_tables,'passed',inventory_ok,
    'issuesByReason',coalesce((SELECT jsonb_object_agg(reason,n) FROM (
        SELECT v->>'reason' reason,count(*) n
        FROM jsonb_array_elements(inventory->'inventoryIssues') v GROUP BY 1
    ) grouped),'{}'),
    'sharedWarehousesOutsidePoint',coalesce(jsonb_array_length(inventory->'sharedStockOutsidePoint'),0)),
 'finance',jsonb_build_object(
    'checked',source_tables,'passed',finance_ok,
    'issues',coalesce(finance->'issues','[]'),
    'sharedAccountsOutsidePoint',coalesce((finance->>'sharedWalletsOutsidePoint')::integer,0)),
 'reconciliation',jsonb_build_object(
    'checked',source_tables AND target_tables,'matched',match_ok,
    'sourcePointPresent',balance->'sourcePresent','targetPointPresent',balance->'targetPresent',
    'cashDrawerMappingMatched',drawer_matches,
    'differencesByKind',coalesce((SELECT jsonb_object_agg(kind,n) FROM (
       SELECT v->>'kind' kind,count(*) n
       FROM jsonb_array_elements(balance->'discrepancies') v GROUP BY 1
    ) grouped),'{}'),
    'serialDifferences',coalesce(jsonb_array_length(balance->'serialDiscrepancies'),0),
    'unmappedPointWarehouses',coalesce(jsonb_array_length(balance->'unmappedPointWarehouses'),0)),
 'cutover',jsonb_build_object(
    'newWritesEnabled',writable,'legacySwitchRecorded',cutover,'privateReturnStorageConfigured',proof),
 'dataChecksPassed',release_ok AND inventory_ok AND finance_ok AND match_ok AND drawer_matches AND proof AND NOT writable AND NOT cutover,
 'fieldAcceptanceVerified',false
) AS report FROM checks
"""
    if capture:
        aggregate += r"\gset pilot_acceptance_" + "\n"
    else:
        aggregate += ";\nROLLBACK;\n"
    # Equal numeric balances are not enough if the copied cash drawer is
    # connected to a different wallet or has become a non-cash account.
    drawer = r"""SELECT count(*)=1 AND coalesce(bool_and(EXISTS(
 SELECT FROM public.fin_accounts a WHERE a.id=w.id AND a.point_id=:'point'::uuid AND a.is_active AND a.kind='drawer'
)),false) AS pilot_drawer_matches
FROM icase_next."Wallet" w WHERE w."storeId"=:'point'::uuid AND w.active AND w.kind='KKT_CASH' AND w.currency='RUB' \gset
"""

    def sql(name):
        return (HERE / name).read_text(encoding="utf-8")

    return (
        header + release_preflight(manifest(HERE / "migrations"), capture=True)
        + capabilities + "\\if :pilot_has_source\n" + sql("check_pilot_source.sql")
        + sql("check_pilot_finance.sql") + "\\if :pilot_has_target\n"
        + sql("reconcile_point.sql") + drawer + "\\endif\n\\endif\n"
        + aggregate
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--point", required=True, type=uuid.UUID)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        parser.error("--commit expects a full lower-case Git SHA")
    print(render(args.point, args.commit), end="")

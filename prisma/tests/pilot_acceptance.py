"""Exercise the combined acceptance on a disposable local database with synthetic data."""
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
DB = os.environ["TEST_PG_URL"]
assert urlparse(DB).hostname in {"127.0.0.1", "localhost"}
POINT = "01000000-0000-4000-8000-000000000001"
HALL = "01000000-0000-4000-8000-000000000002"
SHARED = "01000000-0000-4000-8000-000000000003"
WALLET = "01000000-0000-4000-8000-000000000004"
VARIANT = "01000000-0000-4000-8000-000000000005"
MODEL = "01000000-0000-4000-8000-000000000006"
UNIT = "01000000-0000-4000-8000-000000000007"
COMMIT = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()


def psql(source, **variables):
    args = ["psql", DB, "-XqAt", "-v", "ON_ERROR_STOP=1"]
    for key, value in variables.items():
        args += ["-v", f"{key}={value}"]
    return subprocess.run(args, input=source, cwd=ROOT, text=True, capture_output=True, check=True).stdout


def include(filename):
    return (ROOT / filename).read_text(encoding="utf-8")


def generate(name, *args):
    return subprocess.check_output([sys.executable, "-B", str(ROOT / "prisma" / name), *args], cwd=ROOT, text=True)


def report(point=POINT):
    raw = psql(generate("check_pilot_acceptance.py", "--point", point, "--commit", COMMIT))
    assert len(raw.splitlines()) == 1, raw
    # This is the output intended to be shared, not the detailed on-site reports.
    for item in (POINT, HALL, SHARED, WALLET, VARIANT, MODEL, UNIT, "PRIVATE_FIXTURE", "789.43", "FISCAL_TEST_DOCUMENT"):
        assert item not in raw, raw
    result = json.loads(raw)
    assert result["candidateCommit"] == COMMIT and not result["fieldAcceptanceVerified"], result
    return result


def prepare():
    empty = report()
    assert not empty["release"]["workflowSchemaPresent"] and not empty["inventory"]["checked"], empty
    assert not empty["reconciliation"]["checked"] and not empty["dataChecksPassed"], empty
    psql(include("prisma/tests/workstation_storage.sql"))
    psql(generate("bootstrap_fresh_schema.py", "prisma/migrations"))
    psql("""
      CREATE TABLE public.points(id uuid PRIMARY KEY,cash_wh uuid,service_wh uuid,is_active boolean DEFAULT true);
      CREATE TABLE public.warehouses(id uuid PRIMARY KEY,name text,point_id uuid,is_active boolean DEFAULT true);
      CREATE TABLE public.products(id uuid PRIMARY KEY,track_serial boolean,ownership text);
      CREATE TABLE public.stock(warehouse_id uuid,product_id uuid,qty int);
      CREATE TABLE public.units(id uuid PRIMARY KEY,warehouse_id uuid,product_id uuid,status text,cost numeric,price numeric,
        battery_health int,imei text,imei2 text,serial_no text);
      CREATE TABLE public.preorders(id uuid PRIMARY KEY,num text,point_id uuid,status text,price numeric);
      CREATE TABLE public.repairs(id uuid PRIMARY KEY,num text,point_id uuid,status text);
      CREATE TABLE public.cash_ops(shift_id uuid,ref text,type text,method text,amount numeric,created_at timestamptz);
      CREATE TABLE public.shifts(id uuid PRIMARY KEY,point_id uuid,status text,open_cash numeric,counted_cash numeric,opened_at timestamptz);
      CREATE TABLE public.fin_accounts(id uuid PRIMARY KEY,point_id uuid,kind text,opening numeric,noncash boolean,created_at timestamptz,is_active boolean);
      CREATE TABLE public.fin_ops(account_id uuid,to_account_id uuid,kind text,amount numeric,cancelled_at timestamptz);
      CREATE TABLE public.sales(id uuid PRIMARY KEY,num text,point_id uuid,warehouse_id uuid);
      CREATE TABLE public.returns(id uuid);
      CREATE TABLE public.stock_movements(id uuid);
      CREATE TABLE public.stock_docs(id uuid);
      INSERT INTO public.points VALUES(:'s',:'hall',null);
      INSERT INTO public.warehouses VALUES(:'hall','Зал',:'s'),(:'shared','PRIVATE_FIXTURE_SHARED',null);
      INSERT INTO public.products VALUES(:'v',true,'own');
      INSERT INTO public.stock VALUES(:'hall',:'v',1),(:'shared',:'v',3);
      INSERT INTO public.units VALUES(:'unit',:'hall',:'v','in_stock',175,250,86,null,null,'PRIVATE_FIXTURE_SERIAL');
      INSERT INTO public.fin_accounts VALUES(:'wallet',:'s','drawer',0,false,now(),true);
      INSERT INTO public.shifts VALUES(gen_random_uuid(),:'s','open',789.43,null,now());
      INSERT INTO icase_next."Store"(id,name) VALUES(:'s','PRIVATE_FIXTURE_STORE');
      INSERT INTO icase_next."Wallet"(id,"storeId",kind,name,"openingBalance") VALUES(:'wallet',:'s','KKT_CASH','PRIVATE_FIXTURE_TILL',789.43);
      INSERT INTO icase_next."ProductModel"(id,name,tracking) VALUES(:'model','PRIVATE_FIXTURE_MODEL','SERIALIZED');
      INSERT INTO icase_next."ModelVariant"(id,"modelId",name,"retailPrice") VALUES(:'v',:'model','PRIVATE_FIXTURE_PRODUCT',250);
      INSERT INTO icase_next."ProductSerialItem"(id,"variantId","warehouseId",state,condition,"purchasePriceRub","retailPriceRub","sourceAmount","exchangeRate","batteryHealth")
      VALUES(:'unit',:'v',icase_next.wf_wh(:'s','SHOWROOM'),'IN_STOCK_USED','USED',175,250,175,1,86);
      INSERT INTO icase_next."SerialIdentifier" VALUES('PRIVATE_FIXTURE_SERIAL',:'unit','SERIAL');
    """, s=POINT, hall=HALL, shared=SHARED, wallet=WALLET, v=VARIANT, model=MODEL, unit=UNIT)

    fence_missing = report()
    assert fence_missing["reconciliation"]["matched"] and not fence_missing["dataChecksPassed"], fence_missing
    psql(include("db/migrations/0012_pilot_legacy_fence.sql"))


def run():
    prepare()
    ready = report()
    assert ready["dataChecksPassed"] and ready["release"]["schemaReady"], ready
    assert ready["inventory"]["sharedWarehousesOutsidePoint"] == 1 and ready["finance"]["passed"], ready
    assert ready["reconciliation"]["differencesByKind"] == {}, ready
    assert json.loads(psql(include("prisma/reconcile_point.sql"), point=POINT))["pointBalancesMatch"]
    assert json.loads(psql(include("prisma/check_pilot_finance.sql"), point=POINT))["sourceChecksPassed"]
    assert json.loads(psql(include("prisma/check_pilot_source.sql"), point=POINT))["inventoryChecksPassed"]
    assert json.loads(psql(generate("check_workflow_release.py", "prisma/migrations")))["schemaReady"]

    source_missing = report("01000000-0000-4000-8000-000000000099")
    assert not source_missing["dataChecksPassed"] and not source_missing["reconciliation"]["sourcePointPresent"], source_missing

    psql("""
      UPDATE icase_next."Wallet" SET "openingBalance"=702 WHERE id=:'wallet';
      UPDATE icase_next."SerialIdentifier" SET value='PRIVATE_FIXTURE_OTHER' WHERE "serialId"=:'unit';
      INSERT INTO public.preorders VALUES (gen_random_uuid(),'FISCAL_TEST_DOCUMENT',:'s','waiting',100);
      INSERT INTO public.cash_ops VALUES(null,'FISCAL_TEST_DOCUMENT','prepay','cash',17,now());
    """, wallet=WALLET, unit=UNIT, s=POINT)
    mismatched = report()
    assert not mismatched["dataChecksPassed"] and mismatched["reconciliation"]["serialDifferences"] == 1, mismatched
    assert mismatched["reconciliation"]["differencesByKind"] == {"advance": 1, "wallet": 1}, mismatched
    psql("""
      UPDATE icase_next."Wallet" SET "openingBalance"=789.43 WHERE id=:'wallet';
      UPDATE icase_next."SerialIdentifier" SET value='PRIVATE_FIXTURE_SERIAL' WHERE "serialId"=:'unit';
      DELETE FROM public.cash_ops WHERE ref='FISCAL_TEST_DOCUMENT';
      DELETE FROM public.preorders WHERE num='FISCAL_TEST_DOCUMENT';
    """, wallet=WALLET, unit=UNIT)

    psql("""UPDATE icase_next."Wallet" SET kind='BANK_ACCOUNT' WHERE id=:'wallet';""", wallet=WALLET)
    wrong_drawer = report()
    assert wrong_drawer["reconciliation"]["matched"] and not wrong_drawer["dataChecksPassed"], wrong_drawer
    assert not wrong_drawer["reconciliation"]["cashDrawerMappingMatched"], wrong_drawer
    psql("""UPDATE icase_next."Wallet" SET kind='KKT_CASH' WHERE id=:'wallet';""", wallet=WALLET)

    psql('DROP POLICY icase_retail_proof_review ON storage.objects;')
    missing_proof_policy = report()
    assert not missing_proof_policy["dataChecksPassed"] and missing_proof_policy["reconciliation"]["matched"], missing_proof_policy
    assert not missing_proof_policy["cutover"]["privateReturnStorageConfigured"], missing_proof_policy
    psql(include("deploy/restore-workflow-storage.sql"))
    assert report()["dataChecksPassed"]

    psql('UPDATE icase_next."Store" SET "workflowUiEnabled"=true WHERE id=:\'s\';', s=POINT)
    already_enabled = report()
    assert not already_enabled["dataChecksPassed"] and already_enabled["cutover"]["newWritesEnabled"], already_enabled
    psql("""
      UPDATE icase_next."Store" SET "workflowUiEnabled"=false WHERE id=:'s';
      INSERT INTO public.icase_legacy_cutover(point_id) VALUES(:'s');
    """, s=POINT)
    marked = report()
    assert not marked["dataChecksPassed"] and marked["cutover"]["legacySwitchRecorded"], marked
    print("OK: combined read-only acceptance, differences and storage/activation guards, one JSON without detailed data.")


if __name__ == "__main__":
    try:
        run()
    except subprocess.CalledProcessError as error:
        print(error.stderr, file=sys.stderr)
        raise

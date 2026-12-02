"""Integration test using independent PostgreSQL sessions. Supply a disposable DATABASE_URL."""
import json
import os
import subprocess
import time
import uuid

PSQL = [os.getenv("PSQL", "psql"), "-XAtq", "-v", "ON_ERROR_STOP=1", os.environ["DATABASE_URL"]]


def sql(statement):
    return subprocess.check_output(PSQL + ["-c", statement], text=True).strip()


def uid():
    return str(uuid.uuid4())


store, actor, model, variant, serial, wallet = (uid() for _ in range(6))
sql(f"""
SET search_path=icase_next,pg_catalog;
INSERT INTO "Store"(id,name,"isTest") VALUES('{store}','QA-{store}',true);
INSERT INTO "User"(id,name) VALUES('{actor}','QA');
INSERT INTO "StoreRole" VALUES('{actor}','{store}','MANAGER');
INSERT INTO "ProductModel"(id,name,tracking) VALUES('{model}','QA','SERIALIZED');
INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES('{variant}','{model}','QA',100);
INSERT INTO "ProductSerialItem"(id,"variantId","warehouseId",state,condition,"purchasePriceRub","sourceAmount","exchangeRate")
VALUES('{serial}','{variant}',wf_wh('{store}','SHOWROOM'),'IN_STOCK_NEW','NEW',40,40,1);
INSERT INTO "SerialIdentifier" VALUES('{serial.upper()}','{serial}','SERIAL');
INSERT INTO "Wallet"(id,"storeId",name,kind) VALUES('{wallet}','{store}','QA','KKT_CASH');
INSERT INTO "CashShift"("storeId","openedBy") VALUES('{store}','{actor}');
""")
body = json.dumps({"lines": [{"kind": "SALE_ITEM", "variantId": variant, "code": serial, "qty": 1}],
                   "payments": [{"method": "CASH", "amount": 100, "walletId": wallet}]})
first_key = uid()


def checkout(key):
    return f"SELECT public.icase_workflow('{store}','checkout','{body}','{key}');"


def session(name):
    env = dict(os.environ, PGAPPNAME=name, PGOPTIONS=f"-c request.jwt.claim.sub={actor} -c statement_timeout=15000")
    return subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, env=env)


def send(process, command):
    process.stdin.write(command + "\n")
    process.stdin.flush()


sessions = []
try:
    winner = session("wf-first-" + store)
    sessions.append(winner)
    send(winner, "BEGIN; " + checkout(first_key))
    original = json.loads(winner.stdout.readline())
    rivals = []
    for name, key in [("retry", first_key), ("second", uid())]:
        process = session(name + store)
        sessions.append(process)
        rivals.append(process)
        send(process, checkout(key))
    # Both rivals must actually be waiting on the uncommitted transaction before it is released.
    deadline = time.monotonic() + 8
    while sql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name IN ('retry{store}','second{store}') AND wait_event_type='Lock'") != "2":
        if time.monotonic() > deadline:
            raise RuntimeError("Both competitors did not reach a database lock")
        time.sleep(0.05)
    send(winner, "COMMIT;")
    assert winner.communicate(timeout=10)[1] == ""
    replay, err = rivals[0].communicate(timeout=10)
    assert rivals[0].returncode == 0 and json.loads(replay) == original, err
    _, refused = rivals[1].communicate(timeout=10)
    assert rivals[1].returncode != 0 and "Устройство продано" in refused, refused
    assert sql(f"""SET search_path=icase_next,pg_catalog;
    SELECT (SELECT count(*) FROM "Receipt" WHERE "storeId"='{store}' AND state='POSTED'),
           (SELECT count(*) FROM "StockMovement" WHERE "serialId"='{serial}' AND quantity=-1),
           (SELECT sum("amountRub") FROM "LedgerEntry" WHERE "walletId"='{wallet}')""") == "1|1|100.00"
    print("OK concurrent last serial and retry: three connections, one receipt, one stock issue, one payment")
finally:
    for process in sessions:
        if process.poll() is None:
            process.kill()
            process.wait()

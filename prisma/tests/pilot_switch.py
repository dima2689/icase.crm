"""Exercise the administrator cutover on a disposable copy using live PostgreSQL sessions."""
import json
import os
import select
import subprocess
import sys
import time
import uuid

from pilot_acceptance import COMMIT, DB, HALL, POINT, ROOT, UNIT, VARIANT, WALLET, generate, include, prepare, psql, report

OWNER = "01000000-0000-4000-8000-000000000010"
SELLER = "01000000-0000-4000-8000-000000000011"
NEXT_POINT = "01000000-0000-4000-8000-000000000012"
NEXT_SHIFT = "01000000-0000-4000-8000-000000000013"
SALE_KEY = str(uuid.uuid4())
AUDIT_REASON = "Репетиция: кассир сказал 'готово'; отчёт без подробностей"
SALE = json.dumps({
    "lines": [{"kind": "SALE_ITEM", "variantId": VARIANT, "qty": 1, "code": "PRIVATE_FIXTURE_SERIAL"}],
    "payments": [{"method": "CASH", "walletId": WALLET, "amount": 250}],
})


def program(action, actor=OWNER, request=None, reason=AUDIT_REASON):
    args = [action, "--point", POINT, "--actor", actor, "--commit", COMMIT, "--reason", reason]
    if request:
        args.extend(["--request", request])
    if action == "activate":
        args.extend(["--approval-ref", "FIXTURE-APPROVAL"])
    return generate("pilot_switch.py", *args)


def reject(sql, what):
    out = subprocess.run(["psql", DB, "-XqAt", "-v", "ON_ERROR_STOP=1"], input=sql,
                         cwd=ROOT, text=True, capture_output=True)
    assert out.returncode != 0 and what in out.stderr and not out.stdout.strip(), (out.stdout, out.stderr)
    return out


def verify_state(writable, latch):
    value = report()["cutover"]
    assert value["newWritesEnabled"] is writable and value["legacySwitchRecorded"] is latch, value


def sales_sql(request=SALE_KEY):
    return rf"""SELECT set_config('request.jwt.claims',jsonb_build_object('sub','{OWNER}','aal','aal2')::text,false) AS claims \gset
SELECT public.icase_workspace_command('{POINT}','checkout','{SALE}','{request}');
"""


def interactive(name):
    return subprocess.Popen(["psql", DB, "-XqAt", "-v", "ON_ERROR_STOP=1"], stdout=subprocess.PIPE, stdin=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, env={**os.environ, "PGAPPNAME": name}, cwd=ROOT)


def send(proc, command):
    proc.stdin.write(command)
    proc.stdin.flush()


def wait_line(proc, expected, timeout=5):
    readable, _, _ = select.select([proc.stdout], [], [], timeout)
    assert readable, f"Timed out waiting for {expected}"
    assert proc.stdout.readline().strip() == expected, expected


def finish(proc, timeout=8):
    out, err = proc.communicate(timeout=timeout)
    return proc.returncode, out.strip(), err


def stop(proc):
    if proc.poll() is None:
        proc.kill()
    proc.communicate(timeout=4)


def wait_lock(name):
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        waiting = psql("SELECT count(*) FROM pg_stat_activity WHERE application_name=:'name' AND wait_event_type='Lock';",
                       name=name).strip()
        if waiting == "1":
            return
        time.sleep(0.03)
    raise AssertionError(f"{name} did not wait on the expected transaction")


def run():
    prepare()
    psql("""
      INSERT INTO icase_next."User"(id,name) VALUES(:'owner','Тестовый владелец'),(:'seller','Тестовый кассир');
      INSERT INTO icase_next."StoreRole" VALUES(:'owner',:'s','OWNER'),(:'seller',:'s','SELLER');
      INSERT INTO public.points(id,is_active) VALUES(:'neighbor',true);
    """, owner=OWNER, seller=SELLER, s=POINT, neighbor=NEXT_POINT)

    start = program("activate", request=str(uuid.uuid4()))
    reject(program("activate", actor=SELLER), "Требуется действующий владелец")
    reject(start, "закройте смену в старой кассе")
    verify_state(False, False)
    psql("UPDATE public.shifts SET status='closed',counted_cash=789.43 WHERE point_id=:'s';", s=POINT)
    reject(sales_sql(), "ещё не переведена")
    reject(program("resume"), "только точку на паузе")

    psql("""UPDATE icase_next."Store" SET "workflowUiEnabled"=true WHERE id=:'s';""", s=POINT)
    reject(program("pause"), "Новый учёт включён без блокировки старого")
    psql("""UPDATE icase_next."Store" SET "workflowUiEnabled"=false WHERE id=:'s';""", s=POINT)

    # A legacy mutation that won the lock before activation is not lost.
    writer = interactive("pilot-test-legacy-first")
    try:
        send(writer, f"BEGIN; UPDATE public.stock SET qty=2 WHERE warehouse_id='{HALL}';\n\\echo OLD_WRITER_HOLDS\n")
        wait_line(writer, "OLD_WRITER_HOLDS")
        reject(start, "could not obtain lock")
        send(writer, "COMMIT;\n")
        assert finish(writer)[0] == 0
    finally:
        stop(writer)
    reject(start, "не прошла итоговую сверку")
    verify_state(False, False)
    psql("UPDATE public.stock SET qty=1 WHERE warehouse_id=:'hall';", hall=HALL)

    # Hold the real activation just before COMMIT and start a legacy mutation.
    # It can wait for the cutover, but not write after it commits.
    switch = interactive("pilot-test-switch")
    stale = interactive("pilot-test-stale-window")
    try:
        before, separator, after = start.rpartition("\nCOMMIT;\n")
        assert separator, "Missing commit boundary"
        send(switch, before + "\n\\echo SWITCH_HOLDS\n")
        wait_line(switch, "SWITCH_HOLDS")
        send(stale, f"UPDATE public.stock SET qty=99 WHERE warehouse_id='{HALL}';\n")
        wait_lock("pilot-test-stale-window")
        send(switch, "COMMIT;\n" + after)
        code, out, err = finish(switch)
        assert code == 0 and json.loads(out)["mode"] == "ACTIVE", (out, err)
        code, out, err = finish(stale)
        assert code != 0 and "Точка работает в новом учёте" in err, (out, err)
    finally:
        stop(switch)
        stop(stale)
    verify_state(True, True)
    assert json.loads(psql(start))["replayed"] is True
    req = psql("""SELECT "requestId" FROM icase_next."AuditLog" WHERE entity='PilotCutover';""").strip()
    reject(program("activate", request=req, reason="Другая причина"), "Ключ операции уже занят")
    assert psql("SELECT qty FROM public.stock WHERE warehouse_id=:'hall';", hall=HALL).strip() == "1"
    psql(f"INSERT INTO public.shifts(id,point_id,status) VALUES('{NEXT_SHIFT}','{NEXT_POINT}','open');")
    psql(rf"""SELECT set_config('request.jwt.claims',jsonb_build_object('sub','{OWNER}','aal','aal2')::text,false) AS claims \gset
SELECT public.icase_workspace_command('{POINT}','shift_open','{{"openingCash":789.43}}','{uuid.uuid4()}');
""")

    # A checkout which already started must finish before pause can commit.
    seller = interactive("pilot-test-new-checkout")
    pauser = interactive("pilot-test-pause")
    pause = program("pause")
    try:
        send(seller, "BEGIN;\n" + sales_sql() + "\\echo CHECKOUT_HOLDS\n")
        # Capture the tentative receipt returned inside the transaction.
        readable, _, _ = select.select([seller.stdout], [], [], 5)
        assert readable
        sale = json.loads(seller.stdout.readline())
        # The subsequent echo may be buffered by TextIO together with the result.
        assert seller.stdout.readline().strip() == "CHECKOUT_HOLDS"
        send(pauser, pause)
        wait_lock("pilot-test-pause")
        send(seller, "COMMIT;\n")
        assert finish(seller)[0] == 0
        code, out, error = finish(pauser)
        assert code == 0 and json.loads(out)["mode"] == "PAUSED", (out, error)
    finally:
        stop(seller)
        stop(pauser)
    verify_state(False, True)
    assert json.loads(psql(pause))["replayed"] is True
    assert json.loads(psql(sales_sql())) == sale
    reject(sales_sql(str(uuid.uuid4())), "ещё не переведена")
    reject(f"UPDATE public.stock SET qty=97 WHERE warehouse_id='{HALL}';", "Точка работает в новом учёте")
    reject(program("activate"), "уже переключалась")

    psql("DROP POLICY icase_retail_proof_review ON storage.objects;")
    resume = program("resume")
    reject(resume, "закрытое хранилище не подтверждены")
    verify_state(False, True)
    psql(include("deploy/restore-workflow-storage.sql"))
    assert json.loads(psql(resume))["mode"] == "ACTIVE"
    verify_state(True, True)
    assert json.loads(psql(sales_sql())) == sale
    assert psql("""SELECT count(*) FROM icase_next."Receipt" WHERE "storeId"=:'s';""", s=POINT).strip() == "1"
    assert psql("""SELECT state FROM icase_next."ProductSerialItem" WHERE id=:'unit';""", unit=UNIT).strip() == "SOLD"
    assert psql("""SELECT string_agg(action,',' ORDER BY id) FROM icase_next."AuditLog" WHERE entity='PilotCutover';""").strip() == "ACTIVATE,PAUSE,RESUME"
    evidence = json.loads(psql("""
      SELECT jsonb_build_object('actor',"userId",'candidate',"afterData"->>'candidateCommit',
        'ref',"afterData"->>'fieldAcceptanceRef','reason',reason,'before',"beforeData"->>'mode')
      FROM icase_next."AuditLog" WHERE entity='PilotCutover' AND action='ACTIVATE';
    """))
    assert evidence == {"actor": OWNER, "candidate": COMMIT, "ref": "FIXTURE-APPROVAL",
                        "reason": AUDIT_REASON, "before": "LEGACY"}, evidence
    print("OK: concurrent legacy write, stale balance, handover, pause during checkout, exactly-once recovery, and resume.")


if __name__ == "__main__":
    try:
        run()
    except subprocess.CalledProcessError as error:
        print(error.stderr, file=sys.stderr)
        raise

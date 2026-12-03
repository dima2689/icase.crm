"""Check the handover delta on an isolated PostgreSQL instance."""
import json
import subprocess
import sys
import uuid

from pilot_acceptance import POINT, UNIT, WALLET, include, prepare, psql
from pilot_switch import NEXT_POINT, OWNER, SALE_KEY, finish, interactive, program, reject, sales_sql, send, stop, wait_line

RAW_REPORT = include("prisma/check_pilot_handover.sql")


def handover(*, details=False, offset=0, zone=None):
    prefix = f"SET TIME ZONE '{zone}';\n" if zone else ""
    raw = psql(prefix + RAW_REPORT, point=POINT, details=str(details).lower(), detail_offset=offset)
    assert len(raw.splitlines()) == 1, raw
    for value in (POINT, "PRIVATE_FIXTURE", "789.43"):
        assert value not in raw, raw
    if not details:
        assert UNIT not in raw and WALLET not in raw and SALE_KEY not in raw, raw
    data = json.loads(raw)
    assert not data["legacyReopenAuthorized"]
    return data


def act(action):
    return json.loads(psql(program(action)))


def run():
    assert handover()["state"] == "SCHEMA_MISSING"
    prepare()
    psql("""
      INSERT INTO icase_next."User"(id,name) VALUES(:'owner','Владелец стенда сверки');
      INSERT INTO icase_next."StoreRole" VALUES(:'owner',:'point','OWNER');
      UPDATE public.shifts SET status='closed',counted_cash=789.43 WHERE point_id=:'point';
      INSERT INTO icase_next."Store"(id,name) VALUES(:'neighbor','Другая точка стенда');
    """, owner=OWNER, point=POINT, neighbor=NEXT_POINT)
    assert handover()["state"] == "NOT_PAUSED"
    psql("INSERT INTO public.icase_legacy_cutover(point_id) VALUES(:'point');", point=POINT)
    assert handover()["state"] == "MISSING_BASELINE"
    psql("DELETE FROM public.icase_legacy_cutover WHERE point_id=:'point';", point=POINT)
    for role in ("anon", "authenticated", "service_role"):
        privileges = psql("""
         SELECT has_table_privilege(:'role','icase_next."PilotHandoverBaseline"','SELECT')
           OR has_table_privilege(:'role','icase_next."PilotHandoverRow"','SELECT')
           OR has_function_privilege(:'role','icase_next.wf_pilot_handover_rows_v1(uuid)','EXECUTE');
        """, role=role).strip()
        assert privileges == "f", role

    # A cashier transaction can BEGIN earlier than activation, but write later.
    early = interactive("pilot-test-early-handover")
    try:
        send(early, "BEGIN ISOLATION LEVEL READ COMMITTED;\n\\echo EARLY_CLOCK\n")
        wait_line(early, "EARLY_CLOCK")
        activate = program("activate")
        assert json.loads(psql(activate))["mode"] == "ACTIVE"
        assert json.loads(psql(activate))["replayed"] is True
        assert psql('SELECT count(*) FROM icase_next."PilotHandoverBaseline";').strip() == "1"
        assert handover()["state"] == "NOT_PAUSED"

        assert act("pause")["mode"] == "PAUSED"
        zero = handover(zone="Europe/Moscow")
        assert zero["state"] == "NO_TRACKED_CHANGES" and zero["totalTrackedChanges"] == 0, zero
        psql("""
          INSERT INTO icase_next."Wallet"("storeId",kind,name,"openingBalance")
           VALUES(:'neighbor','KKT_CASH','PRIVATE_FIXTURE_OTHER_TILL',150);
          INSERT INTO icase_next."AuditLog"("storeId",entity,"entityId",action)
           VALUES(:'neighbor','Fixture',:'neighbor','NEIGHBOR_ONLY');
        """, neighbor=NEXT_POINT)
        assert handover()["totalTrackedChanges"] == 0
        assert act("resume")["mode"] == "ACTIVE"
        psql(rf"""SELECT set_config('request.jwt.claims',jsonb_build_object('sub','{OWNER}','aal','aal2')::text,false) AS claims \gset
SELECT public.icase_workspace_command('{POINT}','shift_open','{{"openingCash":789.43}}','{uuid.uuid4()}');
""")
        send(early, sales_sql() + "COMMIT;\n")
        code, out, error = finish(early)
        assert code == 0, (out, error)
        sale = json.loads(out)
    finally:
        stop(early)
    assert psql("""
      SELECT r."createdAt"<b."capturedAt" FROM icase_next."Receipt" r
      JOIN icase_next."PilotHandoverBaseline" b ON b."storeId"=r."storeId"
      WHERE r.id=:'receipt';
    """, receipt=sale["receiptId"]).strip() == "t", "The fixture must have a timestamp earlier than cutover"

    assert act("pause")["mode"] == "PAUSED"
    # An existing account change is not mistaken for an added document.
    psql("""UPDATE icase_next."Wallet" SET name='PRIVATE_FIXTURE_RENAMED' WHERE id=:'wallet';""", wallet=WALLET)
    result = handover()
    assert result["state"] == "REVIEW_REQUIRED" and result["legacyFenceVerified"], result
    changes = result["changesByArea"]
    for area in ("shifts", "receipts", "receiptLines", "payments", "stockDocuments", "stockMovements", "ledgerEntries", "auditEvents"):
        assert changes[area]["added"] > 0, (area, changes)
    assert changes["wallets"]["changed"] == 1, changes
    assert changes["serialItems"]["noLongerInPoint"] == 1, changes
    assert result["details"] is None and not result["detailsIncluded"], result
    page = handover(details=True)
    assert page["detailsIncluded"] and len(page["details"]) == result["totalTrackedChanges"], page
    assert {"area": "receipts", "reference": sale["receiptId"], "change": "ADDED"} in page["details"]
    assert handover(details=True, offset=1)["details"] == page["details"][1:]
    assert handover(details=True, offset=200)["details"] == []

    psql("ALTER TABLE public.sales DISABLE TRIGGER trg_icase_legacy_ledger;")
    broken = handover()
    assert broken["state"] == "FENCE_UNVERIFIED" and broken["totalTrackedChanges"] is None, broken
    psql("ALTER TABLE public.sales ENABLE TRIGGER trg_icase_legacy_ledger;")
    assert handover()["changesByArea"] == changes
    reject('UPDATE icase_next."PilotHandoverRow" SET area=area;', 'UPDATE on PilotHandoverRow is prohibited')
    reject('DELETE FROM icase_next."PilotHandoverBaseline";', 'DELETE on PilotHandoverBaseline is prohibited')
    reject('TRUNCATE icase_next."PilotHandoverRow";', 'TRUNCATE on PilotHandoverRow is prohibited')
    psql("""
      INSERT INTO icase_next."PilotHandoverRow"("baselineId",area,"rowKey",fingerprint)
      SELECT id,'fixture','impossible',sha256(convert_to('fixture','UTF8')) FROM icase_next."PilotHandoverBaseline";
    """)
    damaged = handover()
    assert damaged["state"] == "BASELINE_UNVERIFIED" and damaged["totalTrackedChanges"] is None, damaged
    print("OK: paused handover, immutable baseline identity, early timestamps, neighbor isolation, private summaries and fence checks.")


if __name__ == "__main__":
    try:
        run()
    except subprocess.CalledProcessError as error:
        print(error.stderr, file=sys.stderr)
        raise

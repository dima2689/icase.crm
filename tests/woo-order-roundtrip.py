#!/usr/bin/env python3
"""Exercise the signed WooCommerce -> deployed test Edge/API -> PostgreSQL path."""
import base64
import hashlib
import hmac
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
import uuid

API = "http://127.0.0.1:8000/functions/v1/site-api"
KEY = b"synthetic-ci-order-key-not-a-production-credential"
SOURCE = "48a81a84-68e9-4e29-aa75-91daf79ec25f"
RESERVE = "15632050-9273-4f4d-8130-33e4ca544a80"
PRODUCT = "1b523bec-ad5c-42d7-a255-f8dbd2905dc1"
ACTIVE = 999970501
CANCEL_FIRST = 999970502
CANCEL_IN_CRM = 999970503
PICKUP = 999970504
PHONE = "+79000000731"


def ensure(condition, message):
    if not condition:
        raise RuntimeError(message)


def psql(sql):
    result = subprocess.run(
        ["docker", "exec", "-i", "supabase-db", "psql", "-U", "postgres",
         "-d", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"],
        input=sql, text=True, capture_output=True, timeout=30, check=False,
    )
    ensure(result.returncode == 0, "Synthetic order database check failed")
    return result.stdout.strip()


def configure_fixture():
    psql(f"""
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM public.staff WHERE email='owner@ci.icase.test' AND role='owner')
     OR EXISTS (SELECT FROM public.settings WHERE site_orders OR site_sync)
     OR EXISTS (SELECT FROM vault.secrets WHERE name='icase_site_api_key') THEN
    RAISE EXCEPTION 'This is not a fresh disposable order-test stack';
  END IF;
END
$guard$;
SELECT vault.create_secret('{KEY.decode("ascii")}', 'icase_site_api_key');
INSERT INTO public.warehouses(id,name) VALUES ('{SOURCE}','CI Woo warehouse'),('{RESERVE}','CI Woo reserve');
INSERT INTO public.products(id,name,sku,price) VALUES ('{PRODUCT}','Synthetic Woo line','CI-WOO-ROUNDTRIP',100);
INSERT INTO public.stock(product_id,warehouse_id,qty) VALUES ('{PRODUCT}','{SOURCE}',6);
UPDATE public.settings SET site_orders=true,site_warehouses=ARRAY['{SOURCE}'::uuid],
    site_reserve_wh='{RESERVE}',site_sync=false,site_mode='woocommerce' WHERE id=1;
COMMIT;
""")


def state():
    return json.loads(psql(f"""
SELECT jsonb_build_object(
 'source', (SELECT qty FROM public.stock WHERE product_id='{PRODUCT}' AND warehouse_id='{SOURCE}'),
 'reserve', coalesce((SELECT qty FROM public.stock WHERE product_id='{PRODUCT}' AND warehouse_id='{RESERVE}'),0),
 'movements', (SELECT count(*) FROM public.stock_movements WHERE product_id='{PRODUCT}'),
 'cancelledFirst', (SELECT count(*) FROM public.site_orders WHERE woo_id={CANCEL_FIRST}),
 'order', (SELECT jsonb_build_object('id',id,'paid',paid,'status',status,'sourceStatus',woo_status)
           FROM public.site_orders WHERE woo_id={ACTIVE})
);
"""))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def send(order_id, status, modified, *, paid=False, no_lines=False, created=False, quantity=1, order_total="100.00"):
    payload = {
        "id": order_id, "number": str(order_id), "status": status, "currency": "RUB",
        "date_created_gmt": "2026-01-02T09:00:00", "date_modified_gmt": modified,
        "date_paid_gmt": modified if paid else None, "payment_method": "cod",
        "payment_method_title": "Оплата при получении", "total": order_total,
        "billing": {"first_name": "CI Test", "phone": PHONE},
        "line_items": [] if no_lines else [
            {"id": 1, "product_id": 0, "sku": "CI-WOO-ROUNDTRIP",
             "name": "Synthetic Woo line", "quantity": quantity, "total": f"{quantity * 100}.00"}
        ],
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    signature = base64.b64encode(hmac.digest(KEY, raw, hashlib.sha256)).decode()
    request = urllib.request.Request(API + "/woo-order", data=raw, headers={
        "Content-Type": "application/json",
        "X-WC-Webhook-Signature": signature,
        "X-WC-Webhook-Topic": "order.created" if created else "order.updated",
    })
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=20) as response:
            ensure(response.geturl() == request.full_url, "Unexpected test API location")
            body = json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"Synthetic Woo webhook returned HTTP {error.code}") from None
    ensure(isinstance(body, dict) and body.get("ok") is True, "Woo order not acknowledged")
    return body


def before():
    configure_fixture()
    ensure(send(CANCEL_FIRST, "cancelled", "2026-01-02T09:01:00", no_lines=True)["crm_order"] is None,
           "Cancellation-only event should not create a CRM order")
    ensure(send(CANCEL_FIRST, "processing", "2026-01-02T09:00:00", created=True)["crm_order"] is None,
           "An older creation should not reserve stock after a later cancellation")
    observation = state()
    ensure(observation == {"source": 6, "reserve": 0, "movements": 0,
                           "cancelledFirst": 0, "order": None},
           "Cancellation-only sequence produced an unexpected order or movement")
    result = send(ACTIVE, "processing", "2026-01-02T09:00:00", created=True)
    ensure(result.get("status") == "new" and result.get("num") == f"С-{ACTIVE}", "Order missing from CRM lookup")
    order = state()
    ensure(order["source"] == 5 and order["reserve"] == 1 and order["movements"] == 2, "Expected one reserve")
    ensure(order["order"] == {"id": result.get("crm_order"), "paid": False, "status": "new",
                              "sourceStatus": "processing"} and bool(result.get("crm_order")),
           "Unpaid COD must appear as an unpaid CRM order")
    print("Signed Woo events: cancellation-before-create blocked; unpaid order and one reserve persisted")


def outbound_statuses(order_id):
    return json.loads(psql(f"""
SELECT coalesce(jsonb_agg(payload->>'status' ORDER BY id),'[]')
FROM public.integration_jobs WHERE target='woocommerce' AND action='order_status'
  AND payload->>'woo_id'='{order_id}';
"""))


def crm_cancellation():
    local = send(CANCEL_IN_CRM, "processing", "2026-01-02T09:10:00", created=True)
    oid = local.get("crm_order")
    ensure(isinstance(oid, str) and len(oid) == 36, "Expected an order for the CRM cancellation")
    # Use the same authenticated operator function as the CRM, on this fixture only.
    oid = str(uuid.UUID(oid))
    psql(f"""
BEGIN;
SELECT set_config('request.jwt.claim.sub',(
    SELECT id::text FROM public.staff WHERE email='owner@ci.icase.test' AND role='owner' LIMIT 1
),true);
SET LOCAL ROLE authenticated;
SELECT public.site_order_cancel('{oid}'::uuid);
COMMIT;
""")
    ensure(outbound_statuses(CANCEL_IN_CRM) == ["cancelled"], "CRM cancellation must notify Woo once")


def complete_pickup():
    before_pickup = state()
    result = send(PICKUP, "processing", "2026-01-02T09:20:00", created=True)
    oid = str(uuid.UUID(result.get("crm_order")))
    reserved = state()
    ensure(reserved["source"] == before_pickup["source"] - 1
           and reserved["reserve"] == before_pickup["reserve"] + 1,
           "Unpaid pickup did not reserve stock in the dedicated warehouse")
    ensure(psql(f"SELECT paid FROM public.site_orders WHERE id='{oid}'") == "f",
           "Unpaid pickup was marked paid before delivery")
    psql(f"""
BEGIN;
SELECT set_config('request.jwt.claim.sub',(
  SELECT id::text FROM public.staff WHERE email='owner@ci.icase.test' AND role='owner' LIMIT 1
),true);
SET LOCAL ROLE authenticated;
SELECT public.site_order_confirm('{oid}'::uuid);
SELECT public.site_order_complete('{oid}'::uuid,'[{{"method":"card","amount":100}}]'::jsonb);
DO $assert$
BEGIN
  BEGIN
    PERFORM public.site_order_complete('{oid}'::uuid,'[{{"method":"card","amount":100}}]'::jsonb);
    RAISE EXCEPTION 'A second site sale was created';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Заказ уже проведён' THEN RAISE; END IF;
  END;
END
$assert$;
COMMIT;
""")
    completed = state()
    ensure(completed["source"] == reserved["source"] and completed["reserve"] == before_pickup["reserve"]
           and completed["movements"] == before_pickup["movements"] + 3,
           "Pickup should deduct from the dedicated reserve once")
    rows = json.loads(psql(f"""
SELECT jsonb_build_object('status',o.status,'paid',o.paid,'warehouse',s.warehouse_id,'channel',s.channel,'total',s.total,
  'lines',(SELECT count(*) FROM public.sale_items i WHERE i.sale_id=s.id AND i.product_id='{PRODUCT}'),
  'payments',(SELECT count(*) FROM public.sale_payments q WHERE q.sale_id=s.id AND q.method='card' AND q.amount=100))
FROM public.site_orders o JOIN public.sales s ON s.id=o.sale_id WHERE o.id='{oid}';
"""))
    ensure(rows == {"status":"done","paid":True,"warehouse":RESERVE,"channel":"site",
                     "total":100,"lines":1,"payments":1}, "Unexpected site receipt, stock or payment")
    ensure(outbound_statuses(PICKUP) == ["completed"], "Site should get one final status")
    send(PICKUP, "completed", "2026-01-02T09:21:00", paid=True)
    ensure(state() == completed and outbound_statuses(PICKUP) == ["completed"],
           "Woo confirmation echoed back or created a second sale")
    print("Site pickup: unpaid order, one dedicated reserve, one sale and payment, one outbound completion")


def review_changed_order(oid, saved):
    oid = str(uuid.UUID(oid))
    def review():
        return psql(f"SELECT woo_review FROM public.site_orders WHERE id='{oid}'")
    ensure(send(ACTIVE, "processing", "2026-01-02T09:01:00", quantity=2,
                order_total="200.00")["crm_order"] == oid, "Changed order was not matched")
    ensure(review() == "t" and state() == saved, "Changed Woo cart altered the original reserve")
    psql(f"""
BEGIN;
SELECT set_config('request.jwt.claim.sub',(
    SELECT id::text FROM public.staff WHERE email='owner@ci.icase.test' AND role='owner' LIMIT 1
),true);
SET LOCAL ROLE authenticated;
DO $assert$
BEGIN
  BEGIN
    PERFORM public.site_order_confirm('{oid}'::uuid);
    RAISE EXCEPTION 'A changed order could be confirmed';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Заказ изменён на сайте%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.site_order_complete('{oid}'::uuid,'[]'::jsonb);
    RAISE EXCEPTION 'A changed order could be sold';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Заказ изменён на сайте%' THEN RAISE; END IF;
  END;
END
$assert$;
ROLLBACK;
""")
    send(ACTIVE, "processing", "2026-01-02T09:00:00", created=True)
    send(ACTIVE, "processing", "2026-01-02T09:01:00")
    ensure(review() == "t" and state() == saved, "Stale or same-second event cleared review")
    send(ACTIVE, "processing", "2026-01-02T09:02:00")
    ensure(review() == "f" and state() == saved, "A newer matching cart should clear review in place")
    send(ACTIVE, "processing", "2026-01-02T09:02:00", order_total="150.00")
    ensure(review() == "t" and state() == saved, "Same-second total change did not block the sale")
    print("Woo amendments: no stock changes, stale events cannot unlock, confirmation and sale blocked")


def after():
    saved = state()
    ensure(saved["source"] == 5 and saved["reserve"] == 1 and saved["movements"] == 2
           and saved["order"] and saved["order"]["paid"] is False, "Backup lost the active reservation")
    oid = saved["order"]["id"]
    ensure(send(CANCEL_FIRST, "processing", "2026-01-02T09:00:00", created=True)["crm_order"] is None,
           "Backup lost the cancellation-only observation")
    ensure(send(ACTIVE, "processing", "2026-01-02T09:00:00", created=True)["crm_order"] == oid,
           "Retry after restore created a different CRM order")
    ensure(state() == saved, "Retry after restore changed the saved reservation")
    review_changed_order(oid, saved)
    ensure(send(ACTIVE, "processing", "2026-01-02T09:02:00", paid=True)["crm_order"] == oid,
           "Payment event did not reach the existing order")
    ensure(state()["order"]["paid"] is True, "Explicit payment evidence was not persisted")
    send(ACTIVE, "refunded", "2026-01-02T09:03:00", no_lines=True)
    send(ACTIVE, "refunded", "2026-01-02T09:03:00", no_lines=True)
    send(ACTIVE, "processing", "2026-01-02T09:02:00", paid=True)
    done = state()
    ensure(done["source"] == 6 and done["reserve"] == 0 and done["movements"] == 4
           and done["cancelledFirst"] == 0 and done["order"] == {
               "id": oid, "paid": True, "status": "cancelled", "sourceStatus": "refunded",
           }, "Reserve was not released exactly once, or stale data overwrote cancellation")
    ensure(outbound_statuses(ACTIVE) == [], "Woo refund must not be sent back as a new cancellation")
    crm_cancellation()
    complete_pickup()
    psql("UPDATE public.settings SET site_orders=false WHERE id=1;")
    print("Restored orders: payment and stock correct; Woo refund does not echo; CRM cancellation notifies once")


if __name__ == "__main__":
    ensure(os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
           and os.getenv("BACKUP_PASSPHRASE") == "ci-test-passphrase",
           "Do not run this fixture outside the disposable GitHub runner")
    ensure(len(sys.argv) == 2 and sys.argv[1] in ("before", "after"), "Choose the before or after backup phase")
    {"before": before, "after": after}[sys.argv[1]]()

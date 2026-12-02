"""Smoke test of the PostgREST endpoint on the disposable local CI stack."""
import base64
import hashlib
import hmac
import json
import os
import subprocess
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

db = os.environ["TEST_PG_URL"]
secret = os.environ["PGRST_JWT_SECRET"].encode()
actor, store, variant, model = [str(uuid.uuid4()) for _ in range(4)]
subprocess.run(["psql", "-Xq", "-v", "ON_ERROR_STOP=1", db, "-c", f"""
SET search_path=icase_next,pg_catalog;
INSERT INTO "Store"(id,name,"isTest") VALUES('{store}','QA HTTP {store}',true);
INSERT INTO "User"(id,name) VALUES('{actor}','QA HTTP');
INSERT INTO "StoreRole" VALUES('{actor}','{store}','MANAGER');
INSERT INTO "ProductModel"(id,name,tracking) VALUES('{model}','QA HTTP','BATCH_FIFO');
INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES('{variant}','{model}','QA HTTP',990);
"""], check=True)


def encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")


def jwt():
    header = encode(b'{"alg":"HS256","typ":"JWT"}')
    claims = encode(json.dumps({"sub": actor, "role": "authenticated", "exp": int(time.time()) + 120}).encode())
    signed = header + b"." + claims
    return (signed + b"." + encode(hmac.digest(secret, signed, hashlib.sha256))).decode()


def api(body, authenticated=True):
    headers = {"Content-Type": "application/json"}
    if authenticated:
        headers["Authorization"] = "Bearer " + jwt()
    request = Request("http://127.0.0.1:39101/rpc/icase_workflow", json.dumps(body).encode(), headers=headers)
    try:
        with urlopen(request, timeout=4) as response:
            return response.status, json.load(response)
    except HTTPError as exc:
        return exc.code, json.loads(exc.read())


for attempt in range(40):
    try:
        code, result = api({"p_store": store, "p_action": "lookup", "p": {"query": "QA HTTP"}})
        if code != 503:
            break
    except URLError:
        pass
    time.sleep(0.5)
else:
    raise RuntimeError("The PostgREST test service did not start")
assert code == 200 and result["result"][0]["id"] == variant, (code, result)
body = {"p_store": store, "p_action": "receive", "p_request": str(uuid.uuid4()),
        "p": {"lines": [{"variantId": variant, "qty": 2, "unitAmount": 100, "currency": "RUB", "rate": 1}]}}
assert api(body, authenticated=False)[0] in (401, 403, 404)
status, receipt = api(body)
assert status == 200 and receipt["goodsRub"] == 200, (status, receipt)
assert api(body) == (200, receipt)
body["p"]["lines"][0]["qty"] = 3
assert api(body)[0] >= 400
print("OK HTTP: authenticated lookup and receipt, anonymous refusal, replay, changed payload")

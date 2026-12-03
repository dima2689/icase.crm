import re
"""Exercise the shipped application against an isolated PostgreSQL fixture and Chromium."""
import base64
import functools
import hashlib
import hmac
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
DB = os.environ["TEST_PG_URL"]
assert urlparse(DB).hostname in {"127.0.0.1", "localhost"}, "Disposable loopback database required"
POINT = "69cd3890-5578-4228-bde5-6428708b4f48"
actor, client, phone, model, second_manager = (str(uuid.uuid4()) for _ in range(5))
claims = {"sub": actor, "role": "authenticated", "exp": int(time.time()) + 1200}


def sql(query, **params):
    command = ["psql", DB, "-XqAt", "-v", "ON_ERROR_STOP=1"]
    for key, value in params.items():
        command += ["-v", f"{key}={value}"]
    result = subprocess.run(command, input=query, text=True, capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.strip())
    return result.stdout.strip()


def seed():
    sql("""
      SET search_path=icase_next,pg_catalog;
      INSERT INTO "Store"(id,name,"workflowUiEnabled") VALUES(:'s','ТЦ Союз — стенд',true);
      INSERT INTO "User"(id,name) VALUES(:'actor','Сотрудник стенда'),(:'second','Управляющий стенда');
      INSERT INTO "StoreRole" VALUES(:'actor',:'s','OWNER'),(:'second',:'s','MANAGER');
      INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(:'s','Касса','KKT_CASH',20000),(:'s','СБП','SBP',0);
      INSERT INTO "Customer"(id,name,phone) VALUES(:'client','Клиент стенда','+79000000415');
      INSERT INTO "ProductModel"(id,name,category,tracking) VALUES(:'m','Телефон','Apple/iPhone','SERIALIZED');
      INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES(:'v',:'m','Телефон',14000);
      INSERT INTO "TradeInTariff" VALUES(:'s',:'v',12000,'{"batteryBelow80":1000}');
      INSERT INTO "RepairOrder"(number,"storeId","customerId",device,problem,status,"masterId","finalRub")
        VALUES('Р-1038',:'s',:'client','Телефон','Экран','READY_FOR_PICKUP',:'actor',3500);

    """, s=POINT, actor=actor, second=second_manager, client=client, m=model, v=phone)


def rpc(name, args):
    assert name in ("icase_workspace", "icase_workspace_command", "icase_workflow",
                    "icase_telegram_discount_managers", "icase_telegram_approval_status", "icase_request_telegram_discount",
                    "icase_customer_desk", "icase_management", "icase_procurement",
                    "icase_inventory_ops", "icase_stocktake", "icase_service_desk", "icase_service_command",
                    "icase_shift_cash_snapshot", "icase_shift_close_counted", "icase_calendar", "icase_legacy_inventory",
                    "icase_repricing", "icase_batch_reprice", "icase_retail_return", "icase_record_retail_return",
                    "icase_retail_return_case", "icase_retail_return_case_command"), f"Unexpected fixture RPC: {name}"
    if os.getenv("PGRST_JWT_SECRET"):
        def encode(data):
            return base64.urlsafe_b64encode(data).rstrip(b"=")
        payload = encode(b'{"alg":"HS256","typ":"JWT"}') + b"." + encode(json.dumps(claims).encode())
        sig = hmac.digest(os.environ["PGRST_JWT_SECRET"].encode(), payload, hashlib.sha256)
        headers = {"Content-Type": "application/json", "Authorization": "Bearer " + (payload+b"."+encode(sig)).decode()}
        req = Request("http://127.0.0.1:39101/rpc/" + name, json.dumps(args).encode(), headers)
        try:
            with urlopen(req, timeout=8) as response:
                return response.status, json.load(response)
        except HTTPError as exc:
            return exc.code, json.load(exc)
    # Standalone run without a PostgREST daemon. Pass the same authenticated role and claims.
    signature = {
        "icase_shift_cash_snapshot": ":'s'::uuid",
        "icase_shift_close_counted": ":'s'::uuid,:'body'::jsonb,:'req'::uuid",
        "icase_batch_reprice": ":'s'::uuid,:'body'::jsonb,:'req'::uuid",
        "icase_record_retail_return": ":'s'::uuid,:'body'::jsonb,:'req'::uuid",
        "icase_telegram_discount_managers": ":'s'::uuid",
        "icase_telegram_approval_status": ":'req'::uuid",
        "icase_request_telegram_discount": ":'s'::uuid,:'manager'::uuid,:'req'::uuid,:'body'::jsonb,nullif(:'customer','')::uuid",
    }.get(name)
    if signature is None:
        signature = ":'s'::uuid,:'op',:'body'::jsonb" + (",:'req'::uuid" if args.get("p_request") else "")
    try:
        output = sql(f"""BEGIN; SET LOCAL ROLE authenticated;
            SELECT set_config('request.jwt.claims',:'claims',true);
            SELECT coalesce(to_jsonb(public.{name}({signature})), 'null'::jsonb); COMMIT;""", claims=json.dumps(claims),
                     s=args.get("p_store",""), op=args.get("p_action",args.get("p_view","")), body=json.dumps(args.get("p",args.get("p_line"))),
                     req=args.get("p_request",""),manager=args.get("p_manager",""),customer=args.get("p_customer") or "")
        return 200, json.loads(output.splitlines()[-1])
    except ValueError as exc:
        return 400, {"message": str(exc)}


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(page, site):
    errors, issued, shift_closes, refund_requests, cash_requests = [], [], [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(6500)
    boot = f"""
      Object.assign(App.me,{{id:'{actor}',name:'Сотрудник',role:'owner',pointId:'{POINT}'}});
      App.S.points=[{{id:'{POINT}',name:'ТЦ Союз',active:true}}];
      App.reload=async()=>{{}}; App.showApp();App.pickWs();App.station.initialize().then(()=>App.route());
    """

    def route(request):
        url = urlparse(request.request.url)
        if url.hostname == "127.0.0.1":
            if url.path == "/js/app.js":
                return request.fulfill(content_type="application/javascript", body=boot.replace(actor, claims["sub"]))
            if url.path == "/js/config.js":
                return request.fulfill(content_type="application/javascript",
                    body=f'window.ICASE_CONFIG={{supabaseUrl:"{site}",supabaseKey:"public-test-key"}};')
            if url.path.startswith("/rest/v1/rpc/"):
                args = request.request.post_data_json
                status, result = rpc(url.path.rsplit("/", 1)[-1], args)
                if status >= 400:
                    print("RPC", args.get("p_action",args.get("p_view")), result, flush=True)
                if args.get("p_action") == "checkout" and status == 200:
                    issued.append(args["p_request"])
                    if len(issued) == 1:
                        status, result = 503, {"message": "Потеряно подтверждение"}
                if url.path.endswith("/icase_shift_close_counted") and status == 200:
                    shift_closes.append(args["p_request"])
                    if len(shift_closes) == 1:
                        status, result = 503, {"message": "Потеряно подтверждение закрытия"}
                if url.path.endswith("/icase_record_retail_return") and status == 200:
                    refund_requests.append(args["p_request"])
                    if len(refund_requests) == 1:
                        status, result = 503, {"message": "Потеряно подтверждение возврата"}
                if url.path.endswith("/icase_retail_return_case_command") and args.get("p_action") == "record" and status == 200:
                    cash_requests.append(args["p_request"])
                    if len(cash_requests) == 1:
                        status, result = 503, {"message": "Ответ на запись смешанного возврата потерян"}
                return request.fulfill(status=status, json=result)
            if url.path.startswith("/storage/v1/object/") and "/icase-workflow-evidence/" in url.path:
                key = url.path.split("/icase-workflow-evidence/")[1]
                writing = request.request.method == "POST"
                if "retail-" in key:
                    allowed = sql("""SELECT set_config('request.jwt.claims',:'claims',false);
                            SELECT public.icase_retail_proof_allowed(:'key',:'writing'::boolean);""",
                            claims=json.dumps(claims), key=key, writing=str(writing).lower())
                else:
                    allowed = sql("""SELECT set_config('request.jwt.claims',:'claims',false);
                            SELECT public.icase_evidence_upload_allowed(:'key');""", claims=json.dumps(claims), key=key)
                assert allowed.splitlines()[-1]=="t"
                if not writing:
                    return request.fulfill(content_type="image/png", body=PROOF_PNG)
                assert request.request.post_data_buffer
                sql("""BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims',:'claims',true);
                    INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('icase-workflow-evidence',:'key',:'actor'); COMMIT;""",
                    key=key, actor=claims["sub"], claims=json.dumps(claims))
                return request.fulfill(json={"Key":key})
            return request.continue_()
        return request.abort()

    page.route("**/*",route)
    page.goto(site+"/?ws=inventory&workstation=1#receive")
    search=page.locator("#wfReceiveSearch")
    search.fill("2100000099100")
    search.press("Enter")
    form=page.locator("#wfNewVariant")
    expect(form.locator("[name=barcode]")).to_have_value("2100000099100")
    form.locator("[name=name]").fill("Стекло стенда")
    form.locator("[name=category]").fill("Аксессуары/Стёкла")
    form.locator("[name=price]").fill("990")
    form.locator("button[type=submit]").click()
    line=page.locator("#wfReceivingLine")
    line.locator("[name=qty]").fill("2")
    line.locator("[name=unitAmount]").fill("100")
    line.locator("[type=submit]").click()
    details=page.locator("#wfInvoiceDetails")
    expect(details.locator("[name=invoice]")).to_be_hidden()
    details.locator("summary").click()
    details.locator("[name=comment]").fill("Проверка накладной")
    page.locator("#wfReceivePost [type=submit]").click()
    expect(page.locator("#modal")).to_contain_text("Партия принята")
    page.locator("#modal [data-act=wfBatchLabels]").click()
    expect(page.get_by_text("Выбрать принтер и печатать",exact=True).first).to_be_visible()
    page.locator("[data-prv=close]").click()
    if page.locator("#scrim").is_visible():
        page.locator("#modal [data-act=close]").first.click()
    # Navigate using the same hash router as the application links.
    def navigate(view):
        page.evaluate("(v)=>location.hash=v",view)
        page.wait_for_function("(v)=>App.ui.view===v",arg=view)
    page.locator("[data-act=wfReceiveScan]").click()
    code = "356938035643809"
    finder = page.locator("#wfModelFind")
    expect(finder.locator("input[readonly]")).to_have_value(code,timeout=15000)
    finder.locator("[name=model]").fill("Телефон")
    finder.locator("[type=submit]").click()
    page.locator("#wfModelResults button").click()
    expect(page.locator("#wfReceiveCode")).to_have_value(code)
    page.locator("#wfReceivingLine [name=unitAmount]").fill("8000")
    page.locator("#wfReceivingLine [name=unitRetail]").fill("15999.50")
    page.locator("#wfReceivingLine [type=submit]").click()
    page.locator("#wfReceivePost [type=submit]").click()
    expect(page.locator("#modal")).to_contain_text("Партия принята")
    page.locator("#modal [data-act=wfBatchLabels]").click()
    expect(page.frame_locator("#prv iframe").locator(".tag").first).to_contain_text("15 999,5")
    export_thermal_sample(page, "icase-label-58x40mm.pdf", "58mm", "40mm")
    page.locator("[data-prv=close]").click()
    if page.locator("#scrim").is_visible():
        page.locator("#modal [data-act=close]").first.click()
    navigate("pos")
    page.locator("[data-act=wfShift]:visible").click()
    page.locator("#modal button[type=submit]").click()
    expect(page.locator("#scrim")).to_be_hidden()
    if os.getenv("TEST_VISUAL_OUTPUT"):
        navigate("repairs")
        repair=page.locator("#view [data-act=wfRepairDetail]").filter(has_text="1038")
        expect(repair).to_be_visible()
        repair.click()
        expect(page.locator("#modal")).to_contain_text("Экран")
        capture_workstation(page, "design-repair")
        page.locator("#modal [data-act=close]").first.click()
        navigate("pos")
    scan=page.locator("#wfScan")
    scan.fill("2100000099100")
    scan.press("Enter")
    expect(page.locator(".wf-cart")).to_contain_text("Стекло стенда")
    scan.fill("Р-1038")
    scan.press("Enter")
    expect(page.locator(".wf-cart")).to_contain_text("1038")
    page.locator("[data-act=wfTrade]").click()
    form=page.locator("#wfTradeForm")
    form.locator("[name=variant]").select_option(phone)
    form.locator("[name=code]").fill("490154203237518")
    form.locator("[name=battery]").fill("92")
    form.locator("[name=kit]").fill("Коробка")
    for check in form.locator("[type=checkbox]").all():
        check.check()
    for select in form.locator("select:not([name=variant])").all():
        select.select_option("ok")
    for file in form.locator("[type=file]").all():
        pdf = file.get_attribute("name")=="contract"
        file.set_input_files({"name":"fixture.pdf" if pdf else "fixture.jpg",
                              "mimeType":"application/pdf" if pdf else "image/jpeg",
                              "buffer":b"%PDF-1.7\n" if pdf else bytes.fromhex("ffd8ffe000104a4649460001ffd9")})
    form.locator("button[type=submit]").click()
    expect(page.locator(".wf-cart")).to_contain_text("Выкуп")
    page.keyboard.press("F4")
    chooser=page.locator("#wfCommonClientSearch")
    expect(chooser).to_be_visible()
    chooser.get_by_role("textbox",name="Телефон").fill("+79000000415")
    chooser.get_by_role("button",name="Найти клиента").click()
    pick=page.locator("#wfCommonClientPick")
    expect(pick).to_be_visible()
    expect(page.locator("#modal")).to_contain_text("Клиент стенда")
    pick.get_by_role("button",name="Привязать к чеку").click()
    expect(page.locator("#scrim")).to_be_hidden()
    expect(page.locator(".wf-settlement [data-act=wfCustomer]")).to_have_text("Клиент стенда")
    for line in ("Стекло стенда","1038","Выкуп"):
        expect(page.locator(".wf-cart")).to_contain_text(line)
    page.keyboard.press("F10")
    expect(page.locator("#wfTender [name=SBP]")).to_be_visible()
    expect(page.locator("#wfTender [name=CASH]")).to_have_count(0)
    page.locator("#modal [data-act=close]").first.click()
    assert sql("""SELECT count(*) FROM icase_next."StockDocument" WHERE "storeId"=:'point' AND reason='Проверка накладной'""",point=POINT)=="1"
    page.keyboard.press("F8")
    page.locator("#wfTender [type=submit]").click()
    expect(page.locator("[data-act=wfRetryReceipt]")).to_be_visible()
    page.reload()
    page.locator("[data-act=wfRetryReceipt]:visible").click()
    expect(page.locator("#modal")).to_contain_text("Чек проведён")
    assert len(issued)==2 and issued[0]==issued[1]
    page.locator("[data-act=wfPrintReceipt]").click()
    expect(page.get_by_text("Выбрать принтер и печатать",exact=True).first).to_be_visible()
    expect(page.frame_locator("#prv iframe").locator("h1")).to_have_text("ТЦ Союз — стенд")
    export_thermal_sample(page, "icase-receipt-80mm.pdf", "80mm")
    page.locator("[data-prv=close]").click()
    if page.locator("#scrim").is_visible():
        page.locator("#modal [data-act=close]").first.click()
    glass=page.locator(".wf-catalog [data-act=wfAdd]").filter(has_text="Стекло стенда")
    expect(glass).to_be_visible()
    capture_workstation(page, "1440-scanner-ready")
    glass.click()
    expect(page.locator(".wf-cart")).to_contain_text("Стекло стенда")
    page.locator("[data-act=wfReceiptFinder]:visible").click()
    finder=page.locator("#wfReceiptFinder")
    expect(finder.locator("[name=q]")).to_be_focused()
    recent=page.locator("#wfReceiptMatches [data-act=wfReceiptFromFinder]")
    expect(recent).to_have_count(1)
    number=recent.evaluate("(button)=>button.firstElementChild.firstChild.textContent.trim()")
    finder.locator("[name=q]").fill("NOT-A-RECEIPT")
    finder.get_by_role("button",name="Найти",exact=True).click()
    expect(page.locator("#wfReceiptMatches")).to_contain_text("Чек с таким номером не найден")
    finder.locator("[name=q]").fill(number[-5:])
    finder.locator("[name=q]").press("Enter")
    expect(recent).to_have_count(1)
    recent.click()
    expect(page.locator("#modal")).to_contain_text(number)
    expect(page.locator("#modal")).to_contain_text("Наличные")
    page.locator("#modal [data-act=wfReceiptFinder]").click()
    expect(finder.locator("[name=q]")).to_have_value(number[-5:])
    page.locator("#modal [data-act=close]").first.click()
    expect(page.locator(".wf-cart")).to_contain_text("Стекло стенда")
    capture_workstation(page, "1440-basket")
    for width in (1440, 768, 360):
        page.set_viewport_size({"width":width,"height":900 if width == 1440 else 800})
        if width == 360:
            page.locator(".wf-steps [data-id=catalog]").click()
            capture_workstation(page, "360-scanner-ready")
        actions=page.locator(".wf-cash-actions")
        expect(actions).to_be_visible()
        assert actions.evaluate("(node)=>node.scrollWidth<=node.clientWidth+1"),width
        if width == 360:
            sizes=actions.locator("button").evaluate_all("(buttons)=>buttons.map(b=>[b.offsetTop,b.offsetHeight,parseFloat(getComputedStyle(b).fontSize)])")
            assert len({size[0] for size in sizes})==1 and all(h>=44 and f<=13 for _,h,f in sizes),sizes
        page.locator("[data-act=wfReceiptFinder]:visible").click()
        expect(recent).to_have_count(1)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        assert page.locator("#modal").evaluate("(node)=>node.scrollWidth<=node.clientWidth+1"),width
        if width == 360:
            assert page.locator("#modal").bounding_box()["height"] < 520
        capture_workstation(page, f"{width}-receipt-finder")
        page.locator("#modal [data-act=close]").first.click()
        if width == 360:
            page.locator(".wf-steps [data-id=cart]").click()
            expect(page.locator(".wf-cart")).to_be_visible()
            capture_workstation(page, "360-basket")
        expect(page.locator(".wf-cart")).to_contain_text("Стекло стенда")
    page.set_viewport_size({"width":1440,"height":900})
    page.locator(".wf-cart [data-act=wfRemove]").click()
    state=sql("""SET search_path=icase_next,pg_catalog;
      SELECT json_build_array((SELECT count(*) FROM "Receipt" WHERE "storeId"=:'s'),(SELECT total FROM "Receipt" WHERE "storeId"=:'s'),
        (SELECT status FROM "RepairOrder" WHERE number='Р-1038'),(SELECT sum(remaining) FROM "BatchStock" WHERE "variantId"=(SELECT id FROM "ModelVariant" WHERE barcode='2100000099100')),
        (SELECT state FROM "ProductSerialItem" WHERE id=(SELECT "serialId" FROM "SerialIdentifier" WHERE value='490154203237518')),
        (SELECT sum(le.amount) FROM "LedgerEntry" le JOIN "Wallet" w ON w.id=le."walletId" WHERE w."storeId"=:'s'));""",s=POINT)
    assert json.loads(state)==[1,-7510,"DELIVERED",1,"QUARANTINE",-7510],state
    for width in (320,360,390,767,768,1024,1199,1200,1440):
        page.set_viewport_size({"width":width,"height":850})
        for view in ("stock","suppliers","repairs","receive","preorders","sales","dashboard","pos"):
            navigate(view)
            page.wait_for_function("!document.querySelector('#view .wf-skeleton')")
            assert page.locator("#view .wf-error").count()==0,(width,view,page.locator("#view").inner_text())
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(width,view)
            if view=="dashboard":
                metrics=page.locator("#view .wf-metrics dd")
                expect(metrics.first).to_be_visible()
                assert metrics.evaluate_all("(ns)=>ns.every(n=>n.scrollWidth<=n.clientWidth+1)"),width
            if width in (390,768,1024,1440) and view in ("stock","suppliers","repairs","preorders","sales","dashboard"):
                capture_workstation(page, f"design-{width}-{view}")
            if view=="pos":
                assert page.locator(".wf-steps").is_visible()==(width<768)
                if width>=1200:
                    assert page.locator(".wf-cart").bounding_box()["x"]>page.locator(".wf-catalog").bounding_box()["x"]
                if width<768:
                    for step in ("cart","pay","catalog"):
                        page.locator(f'[data-act=wfStep][data-id={step}]').click()
                        expect(page.locator(".wf-pos")).to_have_attribute("data-step",step)
    page.set_viewport_size({"width":360,"height":800})
    navigate("stock")
    page.locator("[data-act=wfStockFilters]").click()
    modal=page.locator("#modal")
    bounds=modal.bounding_box()
    assert bounds["x"]>=0 and bounds["x"]+bounds["width"]<=361
    modal.locator("[name=tracking]").select_option("BATCH_FIFO")
    modal.locator("[name=category]").select_option("Аксессуары/Стёкла")
    modal.locator("button[type=submit]").click()
    expect(page.locator(".wf-stock-row")).to_have_count(1)
    page.locator("[data-act=wfStockMode][data-id=folders]").click()
    page.get_by_role("button",name="Аксессуары",exact=True).click()
    page.get_by_role("button",name="Стёкла",exact=True).click()
    page.get_by_role("button",name="Товары категории").click()
    product=page.locator("[data-act=wfProduct]").filter(has_text="Стекло стенда")
    product.click()
    page.locator("[data-act=wfCount]").click()
    modal.locator("[name=quantity]").fill("3")
    modal.locator("[name=unitCost]").fill("110")
    modal.locator("[name=reason]").fill("Пересчёт полки")
    modal.locator("[type=submit]").click()
    expect(product).to_contain_text("3 шт.")
    product.click()
    page.locator("[data-act=wfWriteOff]").click()
    modal.locator("[name=quantity]").fill("1")
    modal.locator("[name=reason]").fill("Скол")
    modal.locator("[type=submit]").click()
    expect(product).to_contain_text("2 шт.")
    product.click()
    page.locator("[data-act=wfPrintProduct]").click()
    modal.locator("[name=template]").select_option("unit58")
    modal.locator("[name=copies]").fill("2")
    modal.locator("[type=submit]").click()
    tags=page.frame_locator("#prv iframe").locator(".tag")
    expect(tags).to_have_count(2)
    assert abs(tags.first.bounding_box()["width"]-58*96/25.4)<1
    page.locator("[data-prv=close]").click()
    modal.locator("[data-act=close]").first.click()
    page.locator("[data-act=wfStockFilters]").click()
    modal.locator("[data-act=wfFilterReset]").click()
    modal.locator("[type=submit]").click()
    page.locator("[data-act=wfExpand]").filter(has_text="Телефон").click()
    page.locator("[data-act=wfUnitDetail]").filter(has_text="356938035643809").click()
    expect(modal).to_contain_text("Приёмка")
    modal.locator("[data-act=close]").first.click()
    navigate("pos")
    menu=page.locator("#top-acts details.moreacts summary")
    if menu.is_visible():
        menu.click()
        popup=page.locator("body > .act-portal")
        expect(popup).to_be_visible()
        expect(popup.locator("[data-act=wfShift]")).to_be_visible()
        bounds=popup.bounding_box()
        assert 0<=bounds["x"] and bounds["x"]+bounds["width"]<=360 and bounds["y"]+bounds["height"]<=800
        page.keyboard.press("Escape")
        expect(popup).to_have_count(0)
    else:
        expect(page.locator("#top-acts [data-act=wfShift]")).to_be_visible()
    assert not errors, errors
    finance=rpc("icase_workspace",{"p_store":POINT,"p_view":"finance","p":{}})[1]
    assert finance["revenue"]==4490 and finance["cost"]==100 and finance["expenses"]==100,finance
    page.set_viewport_size({"width":1440,"height":900})
    scan.fill("356938035643809")
    scan.press("Enter")
    expect(page.locator(".wf-cart")).to_contain_text("15 999,5")
    manager=str(uuid.uuid4())
    sql("""SET search_path=icase_next,pg_catalog;
      INSERT INTO "User"(id,name) VALUES(:'manager','Управляющий стенда');
      INSERT INTO "StoreRole" VALUES(:'manager',:'point','MANAGER');
      INSERT INTO "TelegramApprover"("userId","telegramUserId") VALUES(:'manager','123456777');""",
        manager=manager,point=POINT)
    page.locator(".wf-line-name").click()
    page.locator("#wfLineForm [name=discount]").fill("2000")
    page.locator("#wfLineForm [type=submit]").click()
    page.locator(".wf-line-name").click()
    page.locator("[data-act=wfRequestDiscount]").click()
    expect(page.locator("#wfDiscountApproval")).to_contain_text("Управляющий стенда")
    page.locator("#wfDiscountApproval [type=submit]").click()
    expect(page.locator("#scrim")).to_be_hidden()
    page.keyboard.press("F8")
    page.locator("#wfTender [type=submit]").click()
    expect(page.locator("#wfTender [data-error]")).to_contain_text("Дождитесь согласования скидки")
    page.locator("#modal [data-act=close]").first.click()
    notification=json.loads(sql("SELECT public.bot_workflow_approval_claim()"))
    assert notification["chatId"]=="123456777" and notification["summary"]["discountRub"]==2000
    assert sql("SELECT public.bot_workflow_approval_finish(:'id',:'attempt','SENT')",id=notification["id"],attempt=notification["attempt"])=="t"
    assert sql("SELECT public.bot_workflow_approval_decide(:'id','123456777',true)",id=notification["id"])=="approved"
    page.keyboard.press("F8")
    page.locator("#wfTender [type=submit]").click()
    expect(page.locator("#modal")).to_contain_text("Чек проведён")
    assert sql("""SET search_path=icase_next,pg_catalog;
        SELECT "netRub" FROM "ReceiptItem" WHERE "serialId"=(SELECT "serialId" FROM "SerialIdentifier" WHERE value='356938035643809')""")=="13999.50"
    page.locator("#modal [data-act=close]").first.click()
    status, snapshot=rpc("icase_shift_cash_snapshot",{"p_store":POINT})
    assert status==200 and snapshot["expected"]>5,snapshot
    counted=f'{snapshot["expected"]-5:.2f}'
    reason="Проверка расхождения на стенде"
    page.locator("[data-act=wfShift]:visible").click()
    shift=page.locator("#wfShiftForm")
    expect(shift).to_contain_text("Наличные по учёту")
    expect(shift.locator("[name=reason]")).to_be_hidden()
    shift.locator("[name=counted]").fill(counted)
    expect(shift.locator("output")).to_contain_text("Недостача: 5")
    expect(shift.locator("[name=reason]")).to_have_attribute("required","")
    shift.locator("[name=reason]").fill(reason)
    for width in (1440,768,360):
        page.set_viewport_size({"width":width,"height":900 if width == 1440 else 800})
        assert page.locator("#modal").evaluate("(node)=>node.scrollWidth<=node.clientWidth+1"),width
        expect(shift.locator("[type=submit]")).to_be_in_viewport()
        assert shift.locator(".wf-shift-expected dd").evaluate("(node)=>parseFloat(getComputedStyle(node).fontSize)")<=18
        if width==360:
            assert shift.locator("[type=submit]").bounding_box()["height"]>=44
        capture_workstation(page, f"{width}-shift-reconciliation")
    page.set_viewport_size({"width":1440,"height":900})
    shift.locator("[type=submit]").click()
    expect(shift.locator("[data-error]")).to_contain_text("Потеряно подтверждение")
    page.reload()
    retry=page.get_by_role("button",name="Проверить закрытие смены",exact=True)
    expect(retry).to_be_visible()
    retry.click()
    expect(page.get_by_role("button",name="Открыть смену",exact=True)).to_be_visible()
    assert len(shift_closes)==2 and shift_closes[0]==shift_closes[1],shift_closes
    saved=sql("""SELECT jsonb_build_array(expected,counted,counted-expected,note)
        FROM icase_next."CashShiftCount" WHERE "shiftId"=:'shift';""",shift=snapshot["id"])
    assert json.loads(saved)==[snapshot["expected"],float(counted),-5,reason],saved
    navigate("dashboard")
    expect(page.locator("#wfFinPoint")).to_be_visible()
    page.locator("#view [data-act=wfFinTab][data-id=cash]").click()
    expect(page.locator("#view")).to_contain_text(reason)
    capture_workstation(page, "design-finance")
    page.locator("#view [data-act=wfFinTab][data-id=calendar]").click()
    expect(page.locator("#wfCalSpan")).to_be_visible()
    assert page.locator("#view .wf-error").count()==0
    navigate("docs")
    page.locator("#view [data-act=wfDocTab][data-id=bridge]").click()
    expect(page.locator("#wfBridgeFilter")).to_be_visible()
    page.wait_for_function("!document.querySelector('#view .wf-skeleton')")
    expect(page.locator("#view")).to_contain_text(re.compile(r"Старый учёт недоступен|Сверка сравнивает остатки"))
    status, opened=rpc("icase_workspace_command",{"p_store":POINT,"p_action":"shift_open",
                      "p":{"openingCash":0},"p_request":str(uuid.uuid4())})
    assert status==200 and opened["id"]!=snapshot["id"],opened
    retail_return_and_repricing(page, navigate, refund_requests)
    cash_mixed_return(page, site, cash_requests)
    assert not errors,errors
    legacy_receiving(page, site)
    check_access()
    print("OK: created product, received and printed batch, mixed receipt, recovery, FIFO, quarantine, P&L, receipt print preview, stocktake, write-off, private storage policy, 36 viewport/route checks.")


def retail_return_and_repricing(page, navigate, refund_requests):
    variant, wallet = json.loads(sql("""
      SET search_path=icase_next,pg_catalog;
      WITH m AS (INSERT INTO "ProductModel"(name,tracking) VALUES('Кабель возврата','BATCH_FIFO') RETURNING id),
      v AS (INSERT INTO "ModelVariant"("modelId",name,"retailPrice",barcode) SELECT id,'Кабель возврата',100,'2100000099209' FROM m RETURNING id)
      SELECT jsonb_build_array(v.id,w.id) FROM v,"Wallet" w WHERE w."storeId"=:'s' AND w.kind='SBP';
      """, s=POINT))

    def command(action, body):
        status, data = rpc("icase_workspace_command", {"p_store":POINT,"p_action":action,"p":body,"p_request":str(uuid.uuid4())})
        assert status==200,data
        return data

    command("receive", {"destination":"SHOWROOM","lines":[{"variantId":variant,"qty":2,"unitAmount":25,"currency":"RUB","rate":1}]})
    sale = command("checkout", {"lines":[{"kind":"SALE_ITEM","variantId":variant,"qty":2}],
                               "payments":[{"method":"SBP","walletId":wallet,"amount":200}]})
    navigate("pos")
    page.set_viewport_size({"width":360,"height":800})
    page.locator("[data-act=wfReceiptFinder]:visible").click()
    finder=page.locator("#wfReceiptFinder")
    finder.locator("[name=q]").fill(sale["number"])
    finder.get_by_role("button",name="Найти",exact=True).click()
    page.locator("#wfReceiptMatches [data-act=wfReceiptFromFinder]").click()
    page.get_by_role("button",name="Безналичный возврат",exact=True).click()
    select=page.locator("#wfRetailSelect")
    select.get_by_role("spinbutton").fill("1")
    select.get_by_role("button",name="Рассчитать сумму").click()
    confirm=page.locator("#wfRetailConfirm")
    expect(page.locator("#modal .wf-total")).to_contain_text("100 ₽")
    confirm.locator("[name=reason]").fill("Тестовый возврат товара")
    confirm.locator("[name=reference]").fill("BROWSER-RETURN-001")
    confirm.locator("[name=amount]").fill("99")
    confirm.get_by_role("checkbox").check()
    confirm.get_by_role("button",name="Учесть возврат").click()
    expect(confirm.locator("[data-error]")).to_contain_text("не совпадает")
    confirm.locator("[name=amount]").fill("100")
    for width in (360, 390, 768, 1280):
        page.set_viewport_size({"width":width,"height":800})
        assert page.locator("#modal").evaluate("(node)=>node.scrollWidth<=node.clientWidth+1"),width
    confirm.get_by_role("button",name="Учесть возврат").click()
    retry=confirm.get_by_role("button",name="Проверить результат")
    expect(retry).to_be_visible()
    retry.click()
    expect(page.locator("#modal .wf-total")).to_contain_text("-100 ₽")
    assert len(refund_requests)==2 and refund_requests[0]==refund_requests[1],refund_requests
    assert sql("""SELECT count(*) FROM icase_next."Receipt" WHERE "reversesId"=:'id'""",id=sale["receiptId"])=="1"
    page.locator("#modal [data-act=close]").first.click()
    page.set_viewport_size({"width":1280,"height":800})
    navigate("stock")
    page.get_by_role("button",name="Переоценка",exact=True).click()
    find=page.locator("#wfPriceSearch")
    find.locator("[name=q]").fill("2100000099209")
    find.get_by_role("button",name="Найти",exact=True).click()
    page.locator("#wfPricingRows").get_by_role("checkbox",name=re.compile("Кабель возврата")).check()
    page.get_by_role("button",name="Указать новые цены").click()
    edit=page.locator("#wfPriceEdit")
    edit.locator("[name=pct]").fill("10")
    edit.get_by_role("button",name="Применить процент").click()
    expect(edit.locator(f"[name='{variant}']")).to_have_value("110.00")
    edit.locator("[name=reason]").fill("Сверка цены на стенде")
    edit.get_by_role("button",name="Проверить изменения").click()
    confirm=page.locator("#wfPriceConfirm")
    confirm.get_by_role("checkbox").check()
    confirm.get_by_role("button",name="Сохранить цены").click()
    page.get_by_role("button",name="Открыть запись журнала").click()
    expect(page.locator("#modal")).to_contain_text("Сверка цены на стенде")
    page.get_by_role("button",name="Распечатать актуальные ценники").click()
    expect(page.frame_locator("#prv iframe").locator(".tag").first).to_contain_text("110")
    assert sql("""SELECT "retailPrice" FROM icase_next."ModelVariant" WHERE id=:'id'""",id=variant)=="110.00"
    page.locator("[data-prv=close]").click()
    if page.locator("#scrim").is_visible():
        page.locator("#modal [data-act=close]").first.click()
    print("OK: partial retail return, lost response, same request and original SBP wallet; repricing and current-price labels.")


PROOF_PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9d0AAAAASUVORK5CYII=")


def cash_mixed_return(page, site, requests):
    variant, cash, sbp = json.loads(sql("""
      SET search_path=icase_next,pg_catalog;
      WITH m AS (INSERT INTO "ProductModel"(name,tracking) VALUES('Адаптер смешанного возврата','BATCH_FIFO') RETURNING id),
      v AS (INSERT INTO "ModelVariant"("modelId",name,"retailPrice") SELECT id,'Адаптер смешанного возврата',125 FROM m RETURNING id)
      SELECT jsonb_build_array(v.id,x.id,y.id) FROM v,"Wallet" x,"Wallet" y
      WHERE x."storeId"=:'s' AND y."storeId"=:'s' AND x.kind='KKT_CASH' AND y.kind='SBP';
      """, s=POINT))

    def command(action, body):
        status, data = rpc("icase_workspace_command", {"p_store":POINT,"p_action":action,"p":body,"p_request":str(uuid.uuid4())})
        assert status==200,data
        return data

    command("receive",{"destination":"SHOWROOM","lines":[{"variantId":variant,"qty":2,"unitAmount":25,"currency":"RUB","rate":1}]})
    sale=command("checkout",{"lines":[{"kind":"SALE_ITEM","variantId":variant,"qty":2}],
      "payments":[{"method":"CASH","walletId":cash,"amount":100},{"method":"SBP","walletId":sbp,"amount":150}]})

    def open_case():
        page.goto(site+f"/?ws=pos&workstation=1&fixture={uuid.uuid4()}#pos")
        page.locator("[data-act=wfReceiptFinder]:visible").click()
        page.locator("#wfReceiptFinder [name=q]").fill(sale["number"])
        page.locator("#wfReceiptFinder [type=submit]").click()
        page.locator("#wfReceiptMatches [data-act=wfReceiptFromFinder]").click()
        page.get_by_role("button",name="Возврат товара",exact=True).click()

    page.set_viewport_size({"width":360,"height":800})
    open_case()
    select=page.locator("#wfRetailCaseSelect")
    select.get_by_role("spinbutton").fill("1")
    select.get_by_role("button",name="Рассчитать сумму").click()
    alloc=page.locator("#wfRetailCaseStart")
    alloc.locator(f"[name=wallet_{cash}]").fill("50")
    alloc.locator(f"[name=wallet_{sbp}]").fill("75")
    alloc.locator("[name=reason]").fill("Частичный возврат на стенде")
    alloc.get_by_role("button",name="Создать заявку").click()
    proof=page.locator("#wfRetailProof")
    proof.locator("[name=file]").set_input_files({"name":"test-evidence.png","mimeType":"image/png","buffer":PROOF_PNG})
    proof.get_by_role("button",name="Приложить заявление").click()
    expect(page.locator("#modal")).to_contain_text("Нужно согласование другого управляющего")
    expect(page.locator("#wfRetailApprove")).to_have_count(0)
    expect(page.locator("#wfRetailCaseRecord")).to_have_count(0)

    calls=[]
    def verify_mfa(factor,code):
        assert claims["sub"]==second_manager and factor=="fixture-totp" and code=="123456"
        calls.append(code)
        claims["aal"]="aal2"

    page.expose_function("verifyRetailTestMfa", verify_mfa)
    claims["sub"]=second_manager
    claims["aal"]="aal1"
    try:
        open_case()
        page.evaluate("""() => {
          App.sb.auth.mfa.listFactors = async () => ({data:{totp:[{id:'fixture-totp'}]},error:null});
          App.sb.auth.mfa.challengeAndVerify = async ({factorId,code}) => {
            await window.verifyRetailTestMfa(factorId,code); return {error:null};
          };
        }""")
        page.get_by_role("button",name="Показать заявление").click()
        expect(page.locator("#wfRetailProofPreview img")).to_be_visible()
        approve=page.locator("#wfRetailApprove")
        approve.locator("[name=reviewed]").check()
        approve.locator("[name=otp]").fill("123456")
        approve.get_by_role("button",name="Согласовать наличный возврат на 10 минут").click()
        expect(page.locator("#modal")).to_contain_text("согласован до")
        expect(page.locator("#wfRetailCaseRecord")).to_have_count(0)
        assert len(calls)==1
    finally:
        claims["sub"]=actor
        claims.pop("aal", None)

    open_case()
    record=page.locator("#wfRetailCaseRecord")
    record.locator(f"[name=paid_{cash}]").fill("50")
    record.locator(f"[name=paid_{sbp}]").fill("75")
    record.locator(f"[name=ref_{sbp}]").fill("BROWSER-MIXED-REFUND-001")
    record.locator("[name=confirmed]").check()
    for width in (360,390,768,1280):
        page.set_viewport_size({"width":width,"height":800})
        assert page.locator("#modal").evaluate("(n)=>n.scrollWidth<=n.clientWidth+1")
    page.set_viewport_size({"width":360,"height":800})
    capture_workstation(page,"360-cash-mixed-return")
    record.get_by_role("button",name="Учесть возврат").click()
    record.get_by_role("button",name="Проверить результат").click()
    expect(page.locator("#modal .wf-total")).to_contain_text("-125 ₽")
    assert len(requests)==2 and requests[0]==requests[1]
    saved=sql("""SELECT jsonb_object_agg(p.method,p."amountRub") FROM icase_next."PaymentSplit" p
      JOIN icase_next."Receipt" r ON r.id=p."receiptId" WHERE r."reversesId"=:'id'""",id=sale["receiptId"])
    assert json.loads(saved)=={"CASH":-50,"SBP":-75},saved
    page.locator("#modal [data-act=close]").first.click()
    print("OK: split CASH/SBP allocation, private statement, distinct manager with MFA, original wallets and recovery.")


def legacy_receiving(page, site):
    # The old shared local draft can only be recovered at its own warehouse.
    other=str(uuid.uuid4())
    first_wh,second_wh=[str(uuid.uuid4()) for _ in range(2)]
    setup=f"""
        Object.assign(App.me,{{id:'{actor}',name:'Сотрудник',role:'owner',pointId:'{POINT}'}});
        App.S.points=[{{id:'{POINT}',name:'ТЦ Союз',cashWh:'{first_wh}'}},{{id:'{other}',name:'Тестовая точка',cashWh:'{second_wh}'}}];
        App.S.warehouses=[{{id:'{first_wh}',name:'Зал',pointId:'{POINT}'}},{{id:'{second_wh}',name:'Тестовый зал',pointId:'{other}'}}];
        App.S.products=[{{id:'glass',name:'Стекло черновика',price:100,active:true}}];
        App.ui.pointId=localStorage.getItem('icase_point')||'{POINT}';
        App.api.rcvDrafts=async()=>[];App.reload=async()=>{{}};App.showApp();App.pickWs();App.route();
    """
    page.route("**/js/app.js",lambda request:request.fulfill(content_type="application/javascript",body=setup))
    page.evaluate("""wh=>localStorage.setItem("icase_recv",JSON.stringify({wh,invoice:"Из прежнего черновика",
        lines:[{productId:"glass",qty:1,cost:50,units:[]}]}))""",second_wh)
    page.set_viewport_size({"width":1440,"height":900})
    page.goto(site+"/?classic=1&ws=pos#receive")
    expect(page.locator("#rcvWh")).to_have_value(first_wh)
    expect(page.locator("#rcvInv")).to_have_value("")
    expect(page.locator('[data-act=restoreLocalReceipt]')).to_have_count(0)
    page.locator("#rcvInv").fill("Накладная основного зала")
    page.locator("#rcvInv").press("Tab")
    page.locator("#pointSel").select_option(other)
    page.locator('[data-act=restoreLocalReceipt]').click()
    expect(page.locator("#rcvWh")).to_have_value(second_wh)
    expect(page.locator("#rcvInv")).to_have_value("Из прежнего черновика")
    page.locator("#pointSel").select_option(POINT)
    expect(page.locator("#rcvWh")).to_have_value(first_wh)
    expect(page.locator("#rcvInv")).to_have_value("Накладная основного зала")
    page.locator("[data-act=rcvNewItem]").click()
    expect(page.locator("#niName")).to_have_value("")


def check_access():
    worker=str(uuid.uuid4())
    old=claims["sub"]
    try:
        sql("""SET search_path=icase_next,pg_catalog;
             INSERT INTO "User"(id,name) VALUES(:'id','Товаровед');
             INSERT INTO "StoreRole" VALUES(:'id',:'s','STOREKEEPER');""",id=worker,s=POINT)
        claims["sub"]=worker
        def read(view,params):
            return rpc("icase_workspace",{"p_store":POINT,"p_view":view,"p":params})
        def command(action,params):
            return rpc("icase_workspace_command",{"p_store":POINT,"p_action":action,"p":params,"p_request":str(uuid.uuid4())})
        assert read("registeredCode",{"q":"356938035643809"})==(200,True)
        assert read("finance",{})[0]>=400
        assert command("shift_open",{})[0]>=400
        claims["sub"]=old
        seller=str(uuid.uuid4())
        sql("""CREATE TABLE public.settings(id integer PRIMARY KEY,approvals jsonb);
            INSERT INTO public.settings VALUES(1,'{"sellerReceive":true,"productCreate":true}');
            SET search_path=icase_next,pg_catalog;
            INSERT INTO "User"(id,name) VALUES(:'id','Продавец');
            INSERT INTO "StoreRole" VALUES(:'id',:'s','SELLER');""",id=seller,s=POINT)
        claims["sub"]=seller
        assert read("context",{})[1]["receiving"]=="seller"
        item=command("variant_create",{"name":"Новый кабель продавца","price":200,"tracking":"BATCH_FIFO"})[1]["id"]
        assert read("catalog",{"id":item})[1][0]["awaitingApproval"] is True
        doc=command("seller_receive",{"destination":"SHOWROOM","lines":[{"variantId":item,"qty":1,"unitAmount":999}]})
        assert doc[0]==200 and set(doc[1])=={"documentId"},doc
        assert read("receivingDefaults",{"id":item})[1]["cost"] is None
        assert read("receivedCosts",{"id":doc[1]["documentId"]})[0]>=400
        wallet=read("context",{})[1]["wallets"][0]["id"]
        sale={"lines":[{"kind":"SALE_ITEM","qty":1,"variantId":item}],"payments":[{"method":"CASH","walletId":wallet,"amount":200}]}
        assert command("checkout",sale)[0]>=400
        assert command("approve_variant",{"id":item})[0]>=400
        claims["sub"]=old
        assert read("receivedCosts",{"id":doc[1]["documentId"]})[1][0]["cost"]==0
        tasks=read("tasks",{})[1]
        task=next(t for t in tasks if t["detail"].get("documentId")==doc[1]["documentId"])
        assert command("task_close",{"id":task["id"]})[0]==200
        assert command("approve_variant",{"id":item})[0]==200
        claims["sub"]=seller
        request={"p_store":POINT,"p_action":"checkout","p":sale,"p_request":str(uuid.uuid4())}
        posted=rpc("icase_workspace_command",request)
        assert posted[0]==200,posted
        sql("""UPDATE public.settings SET approvals='{"sellerReceive":false}' WHERE id=1""")
        assert read("context",{})[1]["receiving"]=="none"
        assert command("seller_receive",{"lines":[]})[0]>=400
        claims["sub"]=old
        glass=read("catalog",{"q":"2100000099100"})[1][0]["id"]
        assert command("write_off",{"variantId":glass,"expected":100,"quantity":1,"reason":"Проверка конфликта"})[0]>=400
        assert read("countBalance",{"id":glass})[1]["quantity"]==2
        assert command("set_price",{"variantId":glass,"expected":990,"price":1050,"reason":"Переоценка"})[0]==200
        assert command("set_price",{"variantId":glass,"expected":990,"price":1000,"reason":"Старая карточка"})[0]>=400
        assert command("checkout",{"lines":[{"kind":"SALE_ITEM","qty":1,"variantId":glass,"expectedPriceRub":990}],
                    "payments":[{"method":"CASH","walletId":wallet,"amount":990}]})[0]>=400
        sql("""UPDATE icase_next."Store" SET "workflowUiEnabled"=false WHERE id=:'s'""",s=POINT)
        assert command("shift_close",{})[0]>=400
        assert read("context",{})[1]["enabled"] is False
        assert rpc("icase_workspace_command",request)[0]>=400
        claims["sub"]=seller
        assert rpc("icase_workspace_command",request)==posted
        assert rpc("icase_workspace_command",{**request,"p":{}})[0]>=400
        claims["sub"]=old
        key="/".join([POINT,client,old,str(uuid.uuid4())+".jpg"])
        try:
            sql("""BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims',:'claims',true);
                INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('icase-workflow-evidence',:'key',:'id'); COMMIT;""",
                claims=json.dumps(claims),key=key,id=old)
        except ValueError as error:
            assert "row-level security" in str(error)
        else:
            raise AssertionError("Evidence upload should be refused while the store is disabled")
    finally:
        claims["sub"]=old


def capture_workstation(page, name, mask=None):
    destination = os.getenv("TEST_VISUAL_OUTPUT")
    if not destination:
        return
    output = Path(destination)
    output.mkdir(parents=True, exist_ok=True)
    page.evaluate("document.fonts.ready")
    page.screenshot(path=str(output / f"{name}.png"), animations="disabled",
                    caret="hide", scale="css", mask=mask or [], mask_color="#d1d5db")


def export_thermal_sample(page, name, width, height=None):
    destination = os.getenv("TEST_THERMAL_OUTPUT")
    if not destination:
        return
    output = Path(destination)
    output.mkdir(parents=True, exist_ok=True)
    html = page.locator("#prv iframe").evaluate(
        "frame => '<!doctype html>' + frame.contentDocument.documentElement.outerHTML"
    )
    preview = page.context.browser.new_page(service_workers="block")
    try:
        preview.set_content(html, wait_until="load")
        preview.emulate_media(media="print")
        if height is None:
            body_height = preview.locator("body").evaluate("body => Math.ceil(body.getBoundingClientRect().height)")
            height = f"{body_height + 2}px"
        preview.pdf(path=str(output / name), width=width, height=height, print_background=True,
                    prefer_css_page_size=True)
    finally:
        preview.close()


def camera_fixture(directory):
    # Encode a real QR label and let Chromium present its pixels as a camera.
    code = """const q=require('./js/vendor/qrcode.js')(0,'M');
    q.addData('356938035643809'); q.make(); const n=q.getModuleCount();
    console.log(JSON.stringify(Array.from({length:n},(_,y)=>Array.from({length:n},(_,x)=>q.isDark(y,x)))));"""
    qr=json.loads(subprocess.check_output(["node","-e",code],cwd=ROOT))
    width,height,scale=640,480,10
    luminance=bytearray([235])*width*height
    for y,row in enumerate(qr):
        for x,dark in enumerate(row):
            if dark:
                left=(width-len(row)*scale)//2+x*scale
                top=(height-len(qr)*scale)//2+y*scale
                for line in range(top,top+scale):
                    start=line*width+left
                    luminance[start:start+scale]=bytes([16])*scale
    path=Path(directory)/"label.y4m"
    frame=b"FRAME\n"+luminance+bytes([128])*(width*height//2)
    path.write_bytes(b"YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n"+frame*3)
    return path


if __name__=="__main__":
    seed()
    handler=functools.partial(Handler,directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1",0),handler) as httpd, sync_playwright() as playwright, tempfile.TemporaryDirectory() as directory:
        threading.Thread(target=httpd.serve_forever,daemon=True).start()
        browser=playwright.chromium.launch(executable_path=os.getenv("TEST_CHROME") or shutil.which("google-chrome"),
                                          args=["--no-sandbox","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",f"--use-file-for-fake-video-capture={camera_fixture(directory)}"])
        try:
            exercise(browser.new_page(viewport={"width":1440,"height":900},service_workers="block"),f"http://127.0.0.1:{httpd.server_port}")
        finally:
            browser.close()
            httpd.shutdown()

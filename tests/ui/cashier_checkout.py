"""Playwright smoke test for checkout. Run: python3 tests/ui/cashier_checkout.py."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://cashier.test"
SCRIPTS = {"js/core.js", "js/ui.js", "js/pos.js"}
TYPES = {".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml",
         ".png": "image/png", ".webmanifest": "application/manifest+json"}

INIT = """
<script>
const pilot = new URLSearchParams(location.search).has("pilot");
App.workflowPilot = () => pilot;
App.me = {role:"seller", id:"seller", pointId:"point", name:"Тестовый продавец"};
App.ws = "pos";
App.WS = {pos:{nav:["pos"]}};
App.S.settings.push({requireShift:true});
App.S.points.push({id:"point", name:"Тестовая точка", cashWh:"wh"});
App.S.warehouses.push({id:"wh", name:"Склад", pointId:"point"});
App.S.categories.push({id:"covers", name:"Чехлы"},{id:"cables",name:"Кабели"});
App.S.products.push(
  {id:"cover", categoryId:"covers", name:"Тестовый противоударный чехол с длинным названием", barcode:"123456",
    price:990, cost:300, stock:{wh:6}},
  {id:"cable", categoryId:"cables", name:"Кабель", price:440, cost:200, stock:{wh:2}}
);
App.S.services.push({id:"service", name:"Наклейка стекла", price:400});
App.ui.view = "pos";
document.documentElement.dataset.ws = "pos";
if (pilot) document.documentElement.dataset.workflows = "";
App.showApp();
App.render();
</script>
"""


def fixture_html():
    html = (ROOT / "index.html").read_text()
    html = re.sub(r'<link[^>]*https://fonts\.[^>]*>', "", html)
    html = re.sub(r'<script (?:data-)?src="([^"]+)"></script>',
                  lambda m: f'<script src="{m[1]}"></script>' if m[1].split("?")[0] in SCRIPTS else "", html)
    return html.replace("</body>", INIT + "</body>")


def fixture(route):
    url = urlsplit(route.request.url)
    if f"{url.scheme}://{url.netloc}" != ORIGIN:
        return route.abort()
    if url.path == "/":
        return route.fulfill(body=fixture_html(), content_type="text/html; charset=utf-8")
    path = ROOT / url.path.lstrip("/")
    if path.suffix not in TYPES or not path.is_file():
        return route.fulfill(status=404)
    return route.fulfill(path=path, content_type=TYPES[path.suffix])


def no_overflow(page):
    assert page.evaluate("""() => [document.documentElement, document.querySelector('#main')]
                         .every(e => e.scrollWidth <= e.clientWidth + 1)""")


def mobile(page):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    expect(catalog).to_be_visible()
    expect(cart).to_be_hidden()
    expect(pay).to_be_hidden()
    page.locator(".pl-trig").click()
    cover = page.locator(".pl-row[data-id=cover]")
    cover.click()
    expect(cover).to_be_visible()
    cover.click()
    expect(page.locator("#pos-step-cart")).to_have_text("Чек · 2")
    page.locator("#pos-step-cart").click()
    expect(cart).to_be_visible()
    expect(catalog).to_be_hidden()
    expect(cart.locator("input[data-f=qty]")).to_have_value("2")
    no_overflow(page)
    cart.get_by_role("button", name="К расчёту").click()
    expect(pay).to_be_focused()
    expect(cart).to_be_hidden()
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"1\s980\s*₽"))
    expect(pay.get_by_text("Оплата после открытия смены")).to_be_visible()
    expect(pay.locator("[data-act=posPay]")).to_have_count(0)
    pay.get_by_role("button", name="Открыть смену", exact=True).click()
    expect(page.locator("#shCash")).to_be_visible()
    page.get_by_role("button", name="Отмена", exact=True).click()
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"1\s980\s*₽"))
    page.keyboard.press("F8")
    expect(page.locator("#toast")).to_have_text("Сначала откройте смену")
    page.evaluate("""() => {
        const can = App.can;
        App.can = key => key !== 'shift' && can(key);
        App.render();
    }""")
    expect(pay.get_by_text("Попросите ответственного открыть смену.")).to_be_visible()
    expect(page.locator("[data-act=openShiftDlg]")).to_have_count(0)
    page.evaluate("App.S.settings[0].requireShift = false; App.render()")
    expect(pay.get_by_text("Оплата после открытия смены")).to_have_count(0)
    pay.get_by_role("button", name="Смешанная оплата").click()
    expect(page.get_by_role("dialog").locator("#paySplit")).to_have_attribute("open", "")
    page.get_by_role("button", name="Назад", exact=True).click()
    pay.locator("#posPhone").fill("89123456789")
    page.keyboard.press("F2")
    expect(catalog).to_be_visible()
    expect(page.locator("#posQ")).to_be_focused()
    page.locator("#pos-step-pay").click()
    expect(pay.locator("#posPhone")).to_have_value("89123456789")
    no_overflow(page)
    page.locator("#pos-step-cart").click()
    cart.get_by_role("button", name="Очистить чек").click()
    expect(page.get_by_role("button", name="Оставить чек")).to_be_focused()
    page.get_by_role("button", name="Оставить чек").click()
    expect(cart.locator("input[data-f=qty]")).to_have_value("2")
    cart.get_by_role("button", name="Очистить чек").click()
    page.get_by_role("button", name="Очистить", exact=True).click()
    expect(page.locator("#posQ")).to_be_focused()
    page.locator("#pos-step-pay").click()
    expect(pay.locator("#posPhone")).to_have_value("")
    expect(pay.get_by_role("button", name="Смешанная оплата")).to_be_disabled()


def desktop(page, width):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    for panel in [catalog, cart, pay]:
        expect(panel).to_be_visible()
    expect(page.locator(".pos-steps-standard")).to_be_hidden()
    boxes = [panel.bounding_box() for panel in (catalog, cart, pay)]
    assert boxes[0]["x"] < boxes[1]["x"]
    if width >= 1280:
        assert boxes[1]["x"] < boxes[2]["x"]
        assert abs(boxes[1]["y"] - boxes[2]["y"]) < 2
    else:
        assert abs(boxes[1]["x"] - boxes[2]["x"]) < 2
        assert boxes[1]["y"] + boxes[1]["height"] < boxes[2]["y"]
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"990\s*₽"))
    expect(query).to_have_value("")
    expect(pay.get_by_text("Оплата после открытия смены")).to_be_visible()
    expect(pay.locator("[data-act=posPay]")).to_have_count(0)
    page.evaluate("""() => {
        App.S.shifts.push({id:"test-shift", pointId:"point", status:"open",
                           num:"42", openedAt:new Date().toISOString(), openedBy:"seller", openCash:100});
        App.render();
    }""")
    expect(pay.get_by_text("Оплата после открытия смены")).to_have_count(0)
    expect(pay.get_by_role("button", name="Наличные")).to_be_enabled()
    page.locator(".pl-head button[data-plg=Чехлы]").click()
    page.evaluate("App.S.products.find(p=>p.id==='cover').stock.wh=0; App.render()")
    expect(page.locator('.pl-head button[data-plg=""]')).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".pl-row[data-id=cable]")).to_be_visible()
    no_overflow(page)


def pilot_mobile(page):
    expect(page.locator(".pos-checkout-standard")).to_have_count(0)
    expect(page.locator(".pos-steps")).to_be_visible()
    page.locator("[data-act=posQuickService]").click()
    page.locator("#pos-step-cart").click()
    expect(page.locator("[data-act=posClear]")).to_be_visible()
    expect(page.locator(".pos-cart-next")).to_have_count(0)
    page.locator("#pos-step-pay").click()
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"400\s*₽"))


def warehouse_checkout(page):
    page.evaluate("""() => {
        App.S.shifts.push({id:"shift", pointId:"point", status:"open", openedAt:new Date().toISOString()});
        App.S.warehouses.push({id:"foreign", pointId:"another-point", name:"Чужой склад"},
                             {id:"second", pointId:"point", name:"Другой склад точки"});
        App.testSales = [];
        App.testReloads = [];
        App.api = {rpc: async (name, args) => {
            App.testSales.push({name, args});
            if (App.testStaleSale) throw new Error("Для точки нужен действующий склад кассы");
            return "sale";
        }};
        App.reload = async cols => { App.testReloads.push(cols); };
        App.readPosReceipt = async (id,point) => {
            App.testReceiptRequest = {id,point};
            return {id,pointId:point,num:"П-СКЛАД",total:990,items:[],payments:[{method:"card",amount:990}]};
        };
        App.render();
    }""")
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    narrow = page.viewport_size["width"] <= 960
    if narrow:
        page.locator("#pos-step-pay").click()
    pay = page.locator("#pos-panel-pay")
    card = pay.get_by_role("button", name="Карта / СБП")
    dialog = page.get_by_role("dialog")
    notice = page.get_by_text("Для точки нужен действующий склад кассы.", exact=False)
    expect(card).to_be_enabled()

    for change in ('App.S.warehouses[0].active = false', 'App.S.points[0].cashWh = "foreign"',
                   'App.S.points[0].cashWh = null'):
        page.evaluate(f"{change}; App.render()")
        expect(notice).to_be_visible(timeout=2000)
        expect(card).to_be_disabled()
        expect(page.locator("#posTotal")).to_have_text(re.compile(r"990\s*₽"))
        page.keyboard.press("F9")
        expect(dialog).to_be_hidden()

    if narrow:
        page.locator("#pos-step-cart").click()
    cart = page.locator("#pos-panel-cart")
    expect(cart.get_by_role("button", name="Увеличить количество")).to_be_disabled(timeout=2000)
    expect(cart.locator('[data-f="qty"]')).to_be_disabled()
    page.evaluate('App.ACT.posQty("0|1")')
    assert page.evaluate("App.pos.cart[0].qty") == 1
    if narrow:
        page.locator("#pos-step-pay").click()

    page.evaluate('App.S.warehouses[0].active = true; App.S.points[0].cashWh = "wh"; App.render()')
    card.click()
    dialog.get_by_role("button", name="Карта", exact=True).click()
    page.evaluate('App.S.points[0].cashWh = "second"; App.render()')
    dialog.get_by_role("button", name="Провести продажу").click()
    expect(dialog).to_be_hidden(timeout=2000)
    expect(page.locator("#toast")).to_contain_text("Откройте оплату заново")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"990\s*₽"))
    assert page.evaluate("App.testSales.length") == 0

    page.evaluate('App.S.points[0].cashWh = "wh"; App.render()')
    page.evaluate('App.testStaleSale = true')
    card.click()
    dialog.get_by_role("button", name="Карта", exact=True).click()
    dialog.get_by_role("button", name="Провести продажу").click()
    expect(dialog).to_be_hidden(timeout=2000)
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"990\s*₽"))
    assert page.evaluate("App.testReloads[0]") == ["points", "warehouses"]

    page.evaluate('App.testStaleSale = false')
    card.click()
    dialog.get_by_role("button", name="Карта", exact=True).click()
    dialog.get_by_role("button", name="Провести продажу").click()
    expect(dialog.get_by_role("heading", name="Продано · П-СКЛАД", exact=True)).to_be_visible()
    expect(dialog.get_by_role("button", name="Провести продажу")).to_have_count(0)
    assert page.evaluate("App.testReceiptRequest") == {"id":"sale","point":"point"}
    assert page.evaluate("App.pos.cart.length") == 0
    dialog.get_by_role("button", name="Следующий покупатель").click()
    expect(dialog).to_be_hidden()
    stale, call = page.evaluate("App.testSales")
    assert stale == call
    assert call["name"] == "create_pos_sale"
    assert call["args"]["p_point"] == "point"
    assert call["args"]["p"]["p_wh"] == "wh"
    assert call["args"]["p"]["p_payments"] == [{"method": "card", "amount": 990}]


def parked_checkout(page):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    query=page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    page.locator("#pos-step-pay").click()
    pay.locator("#posPhone").fill("89123456789")
    page.keyboard.press("F4")
    expect(query).to_be_focused()
    expect(page.locator("#pos-step-cart")).to_contain_text("Отложено: 1")
    if page.viewport_size["width"] <= 700:
        expect(page.locator("#toast")).to_have_css("top","auto")
        expect(page.locator("#toast")).to_have_css("pointer-events","none")
    page.locator("[data-act=posQuickService]").click()
    page.locator("#pos-step-cart").click()
    expect(cart.locator(".clist")).to_contain_text("Наклейка стекла")
    draft=cart.locator("[data-act=posAskResume]").first
    draft.click()
    expect(page.locator("#posResumeCancel")).to_be_focused()
    page.locator("#posResumeCancel").click()
    expect(cart.locator(".clist")).to_contain_text("Наклейка стекла")

    # A rejected browser storage write leaves both the active and held draft intact.
    page.evaluate("""() => {
        window.originalSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (key.startsWith('icase_parked_')) throw new Error('test storage quota');
            return window.originalSetItem.call(this,key,value);
        };
    }""")
    draft.click()
    page.get_by_role("button", name="Вернуть чек", exact=True).click()
    expect(page.locator("#toast")).to_have_text("Не удалось сохранить отложенный чек в браузере")
    expect(page.get_by_role("dialog")).to_be_visible()
    expect(cart.locator(".clist")).to_contain_text("Наклейка стекла")
    page.evaluate("() => { Storage.prototype.setItem = window.originalSetItem; }")
    page.get_by_role("button", name="Вернуть чек", exact=True).click()
    expect(cart).to_be_focused()
    expect(cart.locator(".clist")).to_contain_text("противоударный чехол")
    expect(cart.locator(".pos-drafts li")).to_have_count(1)
    page.locator("#pos-step-pay").click()
    expect(pay.locator("#posPhone")).to_have_value("89123456789")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"990\s*₽"))

    page.locator("#pos-step-cart").click()
    delete=cart.get_by_role("button",name="Удалить отложенный чек")
    delete.click()
    expect(page.locator("#posDeleteCancel")).to_be_focused()
    page.locator("#posDeleteCancel").click()
    expect(delete).to_be_visible()
    delete.click()
    page.get_by_role("button",name="Удалить чек",exact=True).click()
    expect(cart.locator(".pos-drafts li")).to_have_count(0)
    expect(cart.locator(".clist")).to_contain_text("противоударный чехол")

    # Removed catalogue items are explained persistently, not only in a toast.
    page.keyboard.press("F4")
    page.evaluate("App.S.products.splice(App.S.products.findIndex(x=>x.id==='cover'),1); App.render()")
    page.locator("#pos-step-cart").click()
    cart.locator("[data-act=posAskResume]").first.click()
    expect(cart.get_by_role("status")).to_contain_text("отсутствующих позиций — 1")
    expect(cart.locator(".clist")).not_to_contain_text("противоударный чехол")
    no_overflow(page)


def payment_fields(page):
    page.evaluate("""() => {
      App.api={insert:async(table,row)=>{window.shiftRecord={table,row};return {num:'1'}},
               audit:async(...args)=>{window.shiftAudit=args}};
      App.reload=async()=>{};
    }""")
    page.locator("#top-acts").get_by_role("button", name="Открыть смену").click()
    page.locator("#shCash").fill("350")
    page.locator("#shNote").fill("Размен получен")
    page.get_by_role("dialog").get_by_role("button", name="Открыть", exact=True).click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    assert page.evaluate("window.shiftRecord") == {"table":"shifts","row":{"point_id":"point","open_cash":350}}
    assert "Размен получен" in page.evaluate("window.shiftAudit[2]")
    page.evaluate("""() => {
      App.S.shifts.push({id:'shift',num:'1',pointId:'point',status:'open',openedAt:new Date().toISOString()});
      window.saleRequests=0;
      App.api={
        customer:async(phone,name)=>{window.checkoutCustomer={phone,name};return 'client'},
        rpc:async(name,args)=>{window.saleRequests++;window.checkoutRequest={name,args};throw new Error('fixture')}
      };
      App.render();
    }""")
    page.locator("#posQ").fill("123456")
    page.locator("#posQ").press("Enter")
    page.locator("[data-f=qty]").fill("1.5")
    page.keyboard.press("F8")
    expect(page.locator("#toast")).to_contain_text("Количество")
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.get_by_role("button", name="Уменьшить количество").click()
    expect(page.locator("[data-f=qty]")).to_have_count(0)
    page.locator("#posQ").fill("123456")
    page.locator("#posQ").press("Enter")
    expect(page.locator("[data-f=qty]")).to_have_value("1")
    page.locator("#posClientMore summary").click()
    page.locator("#posName").fill("Тестовый клиент")
    page.locator("#posPhone").fill("89123456789")
    page.locator("#posMore summary").click()
    page.locator("#posPct").fill("-5")
    page.keyboard.press("F8")
    expect(page.locator("#toast")).to_contain_text("Скидка")
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.locator("#posPct").fill("10")
    page.locator("#posDsum").fill("11")
    page.locator("#posTiI").fill("ABC1234567")
    page.locator("#posTi").fill("Тестовый телефон")
    page.locator("#posTiA").fill("80")
    expect(page.locator("#posTotal")).to_contain_text("800")
    page.keyboard.press("F8")
    dialog = page.get_by_role("dialog")
    expect(dialog.locator("#pay_cash")).to_have_value("800")
    dialog.locator("#payGot").fill("700")
    expect(dialog.locator("#payChange")).to_contain_text("не хватает")
    dialog.locator("#payOk").click()
    assert page.evaluate("window.saleRequests") == 0
    expect(dialog).to_be_visible()
    dialog.locator("#payGot").fill("1000")
    expect(dialog.locator("#payChange")).to_contain_text("200")
    dialog.locator("#paySplit summary").click()
    dialog.locator("#pay_cash").fill("500")
    dialog.locator("#pay_card").fill("200")
    dialog.locator("#pay_debt").fill("100")
    dialog.locator("#payDue").fill("2027-01-15")
    expect(dialog.locator("#payDue")).to_have_value("2027-01-15")
    expect(dialog.locator("#payLeftL")).to_contain_text("Оплата распределена")
    dialog.locator("#payOk").click()
    assert page.evaluate("window.checkoutCustomer") == {"phone":"89123456789","name":"Тестовый клиент"}
    request=page.evaluate("window.checkoutRequest")
    assert request["name"] == "create_pos_sale"
    sale=request["args"]["p"]
    assert sale["p_wh"] == "wh"
    assert sale["p_discount"] == 110
    assert sale["p_tradein_device"] == "Тестовый телефон"
    assert sale["p_tradein_amount"] == 80
    assert sale["p_tradein_imei"] == "ABC1234567"
    assert sale["p_due"] == "2027-01-15"
    assert {p["method"]:p["amount"] for p in sale["p_payments"]} == {"cash":500,"card":200,"debt":100}


def capture_reference(browser, directory):
    path=Path(directory)
    path.mkdir(parents=True,exist_ok=True)
    for width in (360,768,1440):
        ctx=browser.new_context(viewport={"width":width,"height":920},has_touch=width<=760,service_workers="block")
        ctx.route("**/*",fixture)
        page=ctx.new_page()
        page.goto(ORIGIN+"/#pos")
        page.evaluate("() => { App.tm=()=>'12:30'; }")
        page.locator("#posQ").fill("123456")
        page.locator("#posQ").press("Enter")
        page.keyboard.press("F4")
        if width<=960: page.locator("#pos-step-cart").click()
        expect(page.locator("#toast")).to_be_hidden(timeout=5000)
        no_overflow(page)
        page.screenshot(path=str(path/f"cashier-held-{width}.png"),animations="disabled")
        if width<=960: page.locator("#pos-step-pay").click()
        no_overflow(page)
        page.screenshot(path=str(path/f"cashier-shift-{width}.png"),animations="disabled")
        ctx.close()


def main():
    with sync_playwright() as p:
        executable = os.environ.get("CHROMIUM_BIN")
        browser = p.chromium.launch(executable_path=executable)
        fields = browser.new_context(viewport={"width":1440,"height":900},service_workers="block")
        fields.route("**/*", fixture)
        fields_page=fields.new_page()
        fields_page.goto(ORIGIN+"/#pos")
        payment_fields(fields_page)
        fields.close()
        print("Поля клиента, скидки, trade-in и оплаты: OK", flush=True)
        for width, pilot in ((360, False), (390, False), (768, False), (960, False),
                             (961, False), (1280, False), (1440, False), (390, True)):
            ctx = browser.new_context(viewport={"width": width, "height": 900},
                                      has_touch=width <= 760, service_workers="block")
            ctx.route("**/*", fixture)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(ORIGIN + ("/?pilot#pos" if pilot else "/#pos"))
            if pilot:
                pilot_mobile(page)
            elif width <= 960:
                mobile(page)
            else:
                desktop(page, width)
            assert not errors, errors
            ctx.close()
            print(f"{width}px {'pilot' if pilot else 'checkout'}: OK", flush=True)
        for width in (360,768):
            ctx=browser.new_context(viewport={"width":width,"height":900},has_touch=width<=760,service_workers="block")
            ctx.route("**/*",fixture)
            page=ctx.new_page()
            errors=[]
            page.on("pageerror",lambda error: errors.append(str(error)))
            page.goto(ORIGIN+"/#pos")
            parked_checkout(page)
            assert not errors,errors
            ctx.close()
            print(f"{width}px held receipts: OK",flush=True)
        for width in (390,1440):
            ctx=browser.new_context(viewport={"width":width,"height":900},service_workers="block")
            ctx.route("**/*",fixture)
            page=ctx.new_page()
            page.goto(ORIGIN+"/#pos")
            warehouse_checkout(page)
            ctx.close()
            print(f"{width}px warehouse guard: OK",flush=True)
        if os.getenv("CASHIER_VISUAL_OUTPUT"): capture_reference(browser,os.environ["CASHIER_VISUAL_OUTPUT"])
        browser.close()


if __name__ == "__main__":
    main()

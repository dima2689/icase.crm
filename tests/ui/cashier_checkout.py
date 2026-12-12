"""Playwright smoke test for checkout. Run: python3 tests/ui/cashier_checkout.py."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://cashier.test"
SCRIPTS = {"js/core.js", "js/ui.js", "js/pos.js", "js/serial.js"}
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
    expect(pay).to_be_visible()
    expect(page.locator("#pos-step-pay")).to_have_count(0)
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
    page.locator("#posDeskCustomer:not([open]) > summary").click()
    pay.locator("#posPhone").fill("89123456789")
    page.keyboard.press("F2")
    expect(catalog).to_be_visible()
    expect(page.locator("#posQ")).to_be_focused()
    page.locator("#pos-step-cart").click()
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
    page.locator("#pos-step-cart").click()
    expect(pay.locator("#posPhone")).to_have_value("")
    expect(pay.get_by_role("button", name="Смешанная оплата")).to_be_disabled()


def desktop(page, width):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    for panel in [catalog, cart, pay]:
        expect(panel).to_be_visible()
    expect(page.locator(".pos-steps-standard")).to_be_hidden()
    boxes = [panel.bounding_box() for panel in (catalog, cart, pay)]
    assert boxes[0]["x"] < boxes[1]["x"]
    assert boxes[1]["x"]<=boxes[2]["x"] and boxes[2]["x"]+boxes[2]["width"]<=boxes[1]["x"]+boxes[1]["width"]+1
    assert boxes[1]["y"]<boxes[2]["y"]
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
    page.mouse.move(6, 400)
    page.locator(".pl-head button[data-plg=Чехлы]").click()
    expect(page.locator(".pl-head button[data-plg=Чехлы]")).to_have_attribute("aria-pressed", "true")
    menu = page.get_by_role("button", name="Меню", exact=True)
    menu.click()
    expect(page.locator("#rail")).to_have_class(re.compile(r"\bopen\b"))
    page.keyboard.press("Escape")
    expect(page.locator("#rail")).not_to_have_class(re.compile(r"\bopen\b"))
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
        App.render();
    }""")
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    narrow = page.viewport_size["width"] <= 960
    if narrow:
        page.locator("#pos-step-cart").click()
    pay = page.locator("#pos-panel-pay")
    card = pay.get_by_role("button", name=re.compile(r"^Карта"))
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
    if narrow:
        cart.locator(".pos-item-name").click()
        expect(dialog.get_by_role("button", name="Увеличить количество")).to_be_disabled()
        expect(dialog.locator("#posItemQty")).to_be_disabled()
        expect(dialog.locator("#posItemApply")).to_be_disabled()
        page.keyboard.press("Escape")
    else:
        expect(cart.get_by_role("button", name="Увеличить количество")).to_be_disabled(timeout=2000)
        expect(cart.locator('[data-f="qty"]')).to_be_disabled()
    page.evaluate('App.ACT.posQty("0|1")')
    assert page.evaluate("App.pos.cart[0].qty") == 1
    if narrow:
        page.locator("#pos-step-cart").click()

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
    expect(dialog).to_be_hidden()
    stale, call = page.evaluate("App.testSales")
    assert stale == call
    assert call["name"] == "create_pos_sale"
    assert call["args"]["p_point"] == "point"
    assert call["args"]["p"]["p_wh"] == "wh"
    assert call["args"]["p"]["p_payments"] == [{"method": "card", "amount": 990}]


def serial_price_checkout(page):
    page.evaluate("""() => {
        App.S.products.push({id:"device", categoryId:"cables", name:"Тестовый смартфон",
                             trackSerial:true, price:0, stock:{wh:1}});
        App.S.units.push({id:"device-unit",productId:"device",whId:"wh",status:"in_stock",
                          imei:"123456789012347",price:2500});
        App.render();
    }""")
    row = page.locator('.pl-row[data-id="device"]')
    expect(row.locator(".pl-pr")).to_have_text(re.compile(r"2\s500\s*₽"))
    query = page.locator("#posQ")
    query.fill("123456789012347")
    query.press("Enter")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"2\s500\s*₽"))
    assert page.evaluate("App.pos.cart[0].unitId") == "device-unit"


def debt_checkout(page):
    page.evaluate("""() => {
        App.S.shifts.push({id:"shift", pointId:"point", status:"open"});
        App.testSales = [];
        App.api = {
            customer: () => new Promise(resolve => { App.testCustomer = resolve; }),
            rpc: async (name, args) => { App.testSales.push({name,args}); return "sale"; }
        };
        App.reload = async () => {};
        App.render();
    }""")
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    page.locator("#posDeskCustomer:not([open]) > summary").click()
    page.locator("#posPhone").fill("89123456789")
    page.get_by_role("button", name="Смешанная оплата").click()
    dialog = page.get_by_role("dialog")
    dialog.locator("#pay_debt").fill("990")
    dialog.locator("#payDue").fill("2027-01-01")
    dialog.locator("#payOk").click()
    expect(dialog.locator("#posPayment")).to_have_attribute("inert", "")
    page.keyboard.press("Escape")
    expect(dialog).to_be_visible()
    dialog.locator("#payDue").evaluate("(field) => { field.value = '2027-05-01'; }")
    page.evaluate('App.testCustomer("client")')
    expect(dialog).to_be_hidden()
    calls = page.evaluate("App.testSales")
    assert len(calls) == 1
    assert calls[0]["args"]["p"]["p_due"] == "2027-01-01"


def payment_checkout(page):
    page.evaluate("""() => {
        App.S.products[0].price = 990.25;
        App.S.products[0].warrantyMonths = 6;
        App.S.shifts.push({id:"shift", pointId:"point", status:"open"});
        App.testSales = [];
        App.api = {rpc: async (name, args) => { App.testSales.push({name,args}); return "sale"; }};
        App.reload = async () => {};
        App.render();
    }""")
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"990,25\s*₽"))
    page.evaluate("App.pos.cart[0].warranty = 12; App.render()")
    page.locator(".pos-line-edit summary").click()
    expect(page.get_by_text("6 мес.", exact=True)).to_be_visible()
    expect(page.locator("#cw0")).to_have_count(0)
    expect(page.locator('[data-act="posLineWarrQ"][data-id^="0|"]')).to_have_count(0)

    page.locator('[data-act="posCustom"]').first.click()
    page.locator("#pcName").fill("Услуга вручную")
    page.locator("#pcPrice").fill("100")
    page.locator("#pcWar").fill("3")
    page.get_by_role("button", name="Добавить в чек").click()
    page.locator(".pos-line-edit summary").nth(1).click()
    page.locator('[data-act="posLineWarrQ"][data-id="1|12"]').click()
    expect(page.locator("#cw1")).to_have_value("12")

    page.get_by_role("button", name="Оплата по СБП").click()
    dialog = page.get_by_role("dialog")
    expect(dialog.locator("#paySbpHint")).to_be_visible()
    expect(dialog.locator("#pay_sbp")).to_have_value("1090.25")
    dialog.get_by_role("button", name="Назад", exact=True).click()
    page.keyboard.press("F8")
    expect(dialog.locator("#payOk")).to_be_disabled()
    dialog.get_by_role("button", name="Без сдачи", exact=True).click()
    expect(dialog.locator("#payOk")).to_be_enabled()
    dialog.get_by_role("button", name="Назад", exact=True).click()

    page.get_by_role("button", name="Смешанная оплата").click()
    dialog = page.get_by_role("dialog")
    confirm = dialog.locator("#payOk")
    cash = dialog.locator("#pay_cash")
    card = dialog.locator("#pay_card")
    got = dialog.locator("#payGot")
    expect(confirm).to_be_disabled()
    cash.fill("500.10")
    card.fill("590")
    got.fill("500.10")
    expect(confirm).to_be_disabled()
    card.fill("590.15")
    got.fill("500")
    expect(dialog.locator("#payChange")).to_contain_text("0,1")
    expect(confirm).to_be_disabled()
    got.press("Enter")
    assert page.evaluate("App.testSales.length") == 0
    got.fill("501")
    expect(dialog.locator("#payChange")).to_have_text(re.compile(r"0,9\s*₽"))
    expect(confirm).to_be_enabled()
    confirm.click()
    calls = page.evaluate("App.testSales")
    assert len(calls) == 1
    call = calls[0]
    assert call["name"] == "create_pos_sale"
    assert call["args"]["p"]["p_payments"] == [
        {"method": "cash", "amount": 500.10}, {"method": "card", "amount": 590.15}
    ]
    items = call["args"]["p"]["p_items"]
    assert "warranty" not in items[0]
    assert items[1]["warranty"] == 12


def parked_checkout(page):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    query=page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    page.locator("#pos-step-cart").click()
    page.locator("#posDeskCustomer:not([open]) > summary").click()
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
    page.locator("#pos-step-cart").click()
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
        if width<=960: page.locator("#pos-step-cart").click()
        no_overflow(page)
        page.screenshot(path=str(path/f"cashier-shift-{width}.png"),animations="disabled")
        ctx.close()


def price_edit(page):
    page.evaluate("App.me.role='owner'; App.S.settings[0].requireShift=false; App.render()")
    query=page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    if page.viewport_size["width"]<=960:
        page.locator("#pos-step-cart").click()
    if page.viewport_size["width"]<=960:
        page.locator("#pos-panel-cart .pos-item-name").click()
        dialog=page.get_by_role("dialog")
        price=dialog.locator("#posItemPrice")
        expect(price).to_be_focused()
        expect(price).to_have_value("990")
        price.press("ControlOrMeta+a")
        for key in ("1","2","5","0"):
            page.keyboard.press(key)
            page.evaluate("new Promise(requestAnimationFrame)")
        expect(price).to_have_value("1250")
        dialog.get_by_role("button",name="Увеличить количество").click()
        expect(dialog.locator("#posItemQty")).to_have_value("2")
        dialog.get_by_role("button",name="Уменьшить количество").click()
        dialog.get_by_role("button",name="%",exact=True).click()
        dialog.locator("#posItemDisc").fill("10")
        expect(dialog.locator("#posItemTotal")).to_have_text(re.compile(r"1\s125\s*₽"))
        dialog.locator("#posItemDisc").fill("0")
        price.fill("1250,499")
        expect(dialog.locator("#posItemApply")).to_be_disabled()
        price.fill("1 250,49")
        expect(dialog.locator("#posItemTotal")).to_have_text(re.compile(r"1\s250,49"))
        dialog.get_by_role("button",name="Применить").click()
        expect(dialog).to_be_hidden()
        assert page.evaluate("App.S.products.find(p=>p.id==='cover').price")==990
        expect(page.locator("#posTotal")).to_have_text(re.compile(r"1\s250,49"))
        no_overflow(page)
        return
    page.get_by_role("button",name=re.compile("Изменить цену:")).click()
    price=page.locator('[data-f=price]')
    expect(price).to_be_focused()
    expect(price).to_have_value("990")
    assert price.evaluate("(e)=>e.selectionStart===0&&e.selectionEnd===e.value.length")
    price.press("ControlOrMeta+a")
    for key in ("1","2","5","0"):
        page.keyboard.press(key)
        page.evaluate("new Promise(requestAnimationFrame)")
    expect(price).to_have_value("1250")
    price.press("Home")
    price.press("ArrowRight")
    price.press("Delete")
    page.evaluate("new Promise(requestAnimationFrame)")
    page.keyboard.press("3")
    expect(price).to_have_value("1350")
    price.fill("1 250,")
    price.press("End")
    page.evaluate("App.render()")
    expect(price).to_be_focused()
    expect(price).to_have_value("1 250,")
    page.keyboard.insert_text("49")
    expect(price).to_have_value("1 250,49")
    price.fill("1250,499")
    expect(price).to_have_attribute("aria-invalid","true")
    assert page.evaluate("App.pos.cart[0].price")==0
    page.keyboard.press("F9")
    expect(page.get_by_role("dialog")).to_be_hidden()
    price.fill("1 250,49")
    price.press("Enter")
    expect(page.locator(".pos-line-total")).to_have_text(re.compile(r"1\s250,49\s*₽"))
    assert page.evaluate("App.S.products.find(p=>p.id==='cover').price")==990
    no_overflow(page)
    if page.viewport_size["width"]<=960:
        page.locator("#pos-step-cart").click()
    page.get_by_role("button",name="Карта",exact=False).first.click()
    expect(page.get_by_role("dialog")).to_contain_text(re.compile(r"1\s250,49\s*₽"))
    page.get_by_role("button",name="Назад",exact=True).click()
    page.evaluate("App.me.role='seller'; App.render()")
    expect(page.locator('[data-f=price]')).to_have_count(0)


def shift_editor(page):
    page.evaluate("""() => {
      App.me.role='owner'; App.testShiftWrites=[];
      App.api={
        insert:async (...args)=>{App.testShiftWrites.push(['insert',...args]);return {num:'01'}},
        audit:async (...args)=>{App.testShiftWrites.push(['audit',...args])},
        rpc:async (...args)=>{App.testShiftWrites.push(['rpc',...args])}
      };
      App.reload=async()=>{};
      App.render();
    }""")
    page.evaluate("App.ACT.openShiftDlg()")
    page.locator("#shCash").fill("200")
    page.locator("#shNote").fill("Размен на открытии")
    page.locator("[data-act=openShiftOk]").click()
    expect(page.get_by_role("dialog")).to_be_hidden()
    writes=page.evaluate("App.testShiftWrites")
    assert writes[0]==["insert","shifts",{"point_id":"point","open_cash":200}]
    assert "Размен на открытии" in writes[1][-1]
    page.evaluate("""() => {
      App.testShiftWrites.length=0;
      const shift=(id,status)=>({id,pointId:"point",status,num:id,openedAt:new Date().toISOString(),openCash:200});
      App.S.shifts.push(shift('A','open'),shift('B','closed'));
    }""")
    for direction in ("in","out"):
        page.evaluate("(direction)=>App.ACT.cashMove(direction)",direction)
        page.locator("#cmSum").fill("9.50")
        page.locator("#cmNote").fill("Тестовое основание")
        page.evaluate("App.S.shifts[0].status='closed'; App.S.shifts[1].status='open'")
        page.locator("[data-act=cashMoveOk]").click()
        expect(page.locator("#toast")).to_contain_text("Смена изменилась")
        assert page.evaluate("App.testShiftWrites.length")==0
        page.get_by_role("button", name="Отмена",exact=True).click()
        page.evaluate("App.S.shifts[0].status='open'; App.S.shifts[1].status='closed'")
    page.evaluate("App.ACT.closeShift()")
    page.locator("#csCash").fill("200")
    page.evaluate("App.S.shifts[0].status='closed'; App.S.shifts[1].status='open'")
    page.locator("[data-act=closeShiftOk]").click()
    expect(page.locator("#toast")).to_contain_text("Смена изменилась")
    assert page.evaluate("App.testShiftWrites.length")==0
    page.get_by_role("button", name="Отмена",exact=True).click()
    page.evaluate("App.ACT.closeShift()")
    page.locator("#csCash").fill("200")
    page.locator("[data-act=closeShiftOk]").click()
    expect(page.get_by_role("dialog")).to_be_hidden()
    writes=page.evaluate("App.testShiftWrites")
    assert writes[0][0:3]==["rpc","close_shift",{"p_point":"point","p_counted":200,"p_note":None}]


def quick_sale(page):
    page.evaluate("""() => {
      App.S.shifts.push({id:'quick',pointId:'point',num:'Q',status:'open',openCash:1000});
      App.testQuickSales=[];
      App.api={rpc:async(name,args)=>{App.testQuickSales.push([name,args]); return 'synthetic-sale'}};
      App.reload=async()=>{};
      App.render();
    }""")
    query=page.locator("#posQ")
    expect(query).to_have_attribute("aria-label","Поиск товара или услуги")
    query.fill("наклейка")
    page.locator("#posPick").get_by_role("button",name=re.compile("Наклейка стекла")).click()
    expect(page.locator("#pos-step-pay")).to_have_count(0)
    narrow=page.viewport_size["width"]<=960
    surface=page.get_by_role("region",name="Текущий чек") if narrow else page.locator("#pos-panel-pay")
    if narrow:
        expect(page.locator("#pos-panel-catalog")).to_be_visible()
        expect(page.locator("#pos-panel-cart")).to_be_hidden()
        bounds=surface.bounding_box()
        assert bounds and bounds["y"]>=0 and bounds["y"]+bounds["height"]<=page.viewport_size["height"]
    surface.get_by_role("button",name=re.compile("^Карта")).click()
    dialog=page.get_by_role("dialog")
    expect(dialog).to_contain_text(re.compile(r"400\s*₽"))
    expect(dialog.get_by_role("button",name="Карта",exact=True)).to_have_attribute("aria-pressed","true")
    assert page.evaluate("App.testQuickSales.length")==0
    dialog.get_by_role("button",name="Назад",exact=True).click()
    surface.get_by_role("button",name=re.compile("^Наличные")).click()
    expect(dialog.get_by_role("button",name="Наличные",exact=True)).to_have_attribute("aria-pressed","true")
    expect(dialog.locator("#payOk")).to_be_disabled()
    dialog.get_by_role("button",name="Без сдачи",exact=True).click()
    expect(dialog.locator("#payOk")).to_be_enabled()
    assert page.evaluate("App.testQuickSales.length")==0
    dialog.locator("#payOk").click()
    expect(dialog).to_be_hidden()
    posted=page.evaluate("App.testQuickSales")
    assert len(posted)==1 and posted[0][0]=="create_pos_sale"
    assert posted[0][1]["p"]["p_payments"]==[{"method":"cash","amount":400}]
    assert posted[0][1]["p"]["p_items"][0]["name"]=="Наклейка стекла"
    assert page.evaluate("App.pos.cart.length")==0
    no_overflow(page)


def main():
    with sync_playwright() as p:
        executable = os.environ.get("CHROMIUM_BIN")
        browser = p.chromium.launch(executable_path=executable)
        for width in (360,390,1440):
            ctx=browser.new_context(viewport={"width":width,"height":900},has_touch=width<=760,service_workers="block")
            ctx.route("**/*",fixture)
            page=ctx.new_page()
            page.goto(ORIGIN+"/#pos")
            price_edit(page)
            page.reload()
            quick_sale(page)
            ctx.close()
            print(f"{width}px receipt price editing: OK",flush=True)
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
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block")
        ctx.route("**/*", fixture)
        page = ctx.new_page()
        payment_errors = []
        page.on("pageerror", lambda error: payment_errors.append(str(error)))
        page.goto(ORIGIN + "/#pos")
        shift_editor(page)
        page.reload()
        payment_checkout(page)
        page.reload()
        debt_checkout(page)
        page.reload()
        serial_price_checkout(page)
        assert not payment_errors, payment_errors
        ctx.close()
        print("Payment and receipt fields: OK", flush=True)
        if os.getenv("CASHIER_VISUAL_OUTPUT"): capture_reference(browser,os.environ["CASHIER_VISUAL_OUTPUT"])
        browser.close()


if __name__ == "__main__":
    main()

"""Playwright smoke test for checkout. Run: python3 tests/ui/cashier_checkout.py."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://cashier.test"
SCRIPTS = {"js/core.js", "js/ui.js", "js/pos-cart.js", "js/pos.js", "js/till.js", "js/serial.js"}
TYPES = {".woff2": "font/woff2", ".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml",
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
    return serve_fixture(route, ROOT)


def serve_fixture(route, root):
    url = urlsplit(route.request.url)
    if f"{url.scheme}://{url.netloc}" != ORIGIN:
        return route.abort()
    if url.path == "/":
        return route.fulfill(body=fixture_html(), content_type="text/html; charset=utf-8")
    path = root / url.path.lstrip("/")
    if path.suffix not in TYPES or not path.is_file():
        return route.fulfill(status=404)
    return route.fulfill(path=path, content_type=TYPES[path.suffix])


def no_overflow(page):
    assert page.evaluate("""() => [document.documentElement, document.querySelector('#main')]
                         .every(e => e.scrollWidth <= e.clientWidth + 1)""")


def phone(page):
    return page.viewport_size['width'] <= 760


def search_field(page):
    if phone(page):
        page.click('.mp-tabs [data-id=search]')
    return page.locator('#posQ')


def total_is(page, value):
    text = value if ',' in value or not phone(page) else value + ',00'
    expect(page.locator('#posTotal')).to_have_text(text if phone(page) else text + ' ₽')


def mobile(page):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    expect(catalog).to_be_visible()
    expect(cart).to_be_hidden()
    expect(pay).to_be_hidden()
    if phone(page):
        cover = page.locator('.mp-product[data-id=cover]')
        box = cover.bounding_box()
        touch = page.context.new_cdp_session(page)
        touch.send('Input.dispatchTouchEvent', {'type':'touchStart','touchPoints':[
            {'x':box['x']+20,'y':box['y']+20}]})
        page.wait_for_timeout(600)
        touch.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        touch.detach()
        expect(cover.locator('.mp-star')).to_be_visible()
        expect(page.locator('.mp-product').first).to_have_attribute('data-id','cover')
        expect(page.locator('#pos-step-cart b')).to_have_count(0)
    else:
        page.select_option('#tMode','all')
        cover = page.locator('.t-product[data-id=cover]')
    cover.click()
    expect(cover).to_be_visible()
    cover.click()
    expect(page.locator("#pos-step-cart b")).to_have_text("2")
    page.locator("#pos-step-cart").click()
    expect(cart).to_be_visible()
    expect(catalog).to_be_hidden()
    cart.locator('[data-act=tEdit]').click()
    expect(page.locator("#tQty")).to_have_value("2")
    page.locator("#tApply").click()
    total_is(page, '1 980')
    expect(pay.get_by_text("Оплата после открытия смены")).to_be_visible()
    expect(pay.locator("[data-act=posPay]")).to_have_count(0)
    pay.locator("#tPay").click()
    expect(page.locator("#shCash")).to_be_visible()
    page.get_by_role("button", name="Отмена", exact=True).click()
    total_is(page, '1 980')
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
    pay.locator("#tPay").click()
    expect(page.locator('#payOk')).to_be_disabled()
    page.locator('#paySplit summary').click()
    expect(page.get_by_role("dialog").locator("#paySplit")).to_have_attribute("open", "")
    page.get_by_role("dialog").get_by_role("button", name="Отмена", exact=True).click()
    page.locator("[data-act=tSection][data-id=customer]").click()
    pay.locator("#posPhone").fill("89123456789")
    page.keyboard.press("F2")
    expect(catalog).to_be_visible()
    expect(page.locator("#posQ")).to_be_focused()
    page.locator("#pos-step-cart").click()
    expect(pay.locator("#posPhone")).to_have_value("89123456789")
    no_overflow(page)
    cart.get_by_role("button", name="Очистить чек").click()
    expect(page.get_by_role("button", name="Оставить чек")).to_be_focused()
    page.get_by_role("button", name="Оставить чек").click()
    assert page.evaluate("App.pos.cart[0].qty") == 2
    cart.get_by_role("button", name="Очистить чек").click()
    page.get_by_role("button", name="Очистить", exact=True).click()
    if phone(page):
        expect(page.locator('.mp-grid')).to_be_visible()
    else:
        expect(page.locator("#posQ")).to_be_focused()
    page.locator("#pos-step-cart").click()
    page.locator("[data-act=tSection][data-id=customer]").click()
    expect(pay.locator("#posPhone")).to_have_value("")
    expect(pay.locator("#tPay")).to_be_disabled()


def desktop(page, width):
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    for panel in [catalog, cart, pay]:
        expect(panel).to_be_visible()
    expect(page.locator(".pos-steps-standard")).to_be_hidden()
    boxes = [panel.bounding_box() for panel in (catalog, cart, pay)]
    assert boxes[0]["x"] < boxes[1]["x"]
    assert boxes[1]["x"] <= boxes[2]["x"] < boxes[1]["x"] + boxes[1]["width"]
    assert boxes[2]["y"] > boxes[1]["y"]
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
    expect(pay.locator("#tPay")).to_be_enabled()
    page.select_option('#tMode','folders')
    page.locator('[data-act=tFolder][data-id=Чехлы]').click()
    page.evaluate("App.S.products.find(p=>p.id==='cover').stock.wh=0; App.render()")
    expect(page.locator(".t-product[data-id=cover] small")).to_contain_text("0 шт.")
    page.select_option('#tMode','all')
    expect(page.locator(".t-product[data-id=cable]")).to_be_visible()
    no_overflow(page)


def service_price(page, role):
    page.evaluate("""role=>{
      App.me.role=role;
      App.S.shifts.push({id:'shift',pointId:'point',status:'open',openedAt:new Date().toISOString()});
      App.S.services[0].price=990;
      App.render();
    }""", role)
    search_field(page).fill('наклей')
    activate = page.tap if phone(page) else page.click
    activate('#posPick [data-pick-service]')
    if phone(page):
        activate('#pos-step-cart')
    if role == 'owner':
        activate('[data-act=tEdit]')
        price = page.locator('#tPrice')
        expect(price).to_have_value('990')
        activate('#tPrice')
        price.select_text()
        # Type through the page so a lost focus cannot be repaired by the locator.
        for key, value, caret in [('1','1',1), ('2','12',2), ('0','120',3),
                                  ('ArrowLeft','120',2), ('9','1290',3)]:
            page.keyboard.press(key)
            expect(price).to_be_focused()
            expect(price).to_have_value(value)
            assert price.evaluate('e=>[e.selectionStart,e.selectionEnd]') == [caret,caret]
        activate('#tApply')
        expect(page.locator('#tEdit')).to_have_count(0)
    activate('#tPay')
    expect(page.locator('#posPayment')).to_be_visible()
    amount = 1290 if role == 'owner' else 990
    expect(page.locator('#payOk')).to_have_attribute('data-total', str(amount * 100))
    assert page.evaluate('App.pos.cart.map(i=>[i.name,i.qty,i.price])') == [['Наклейка стекла',1,amount]]
    assert page.evaluate('App.S.services[0].price') == 990


def service_search(page):
    page.evaluate('''()=>{
      App.S.shifts.push({id:'shift',pointId:'point',status:'open',openedAt:new Date().toISOString()});
      App.S.services.push({id:'setup',name:'Настройка кабеля',price:300},
        {id:'retired',name:'Наклейка плёнки',price:100,active:false},
        {id:'zero',name:'Наклейка',price:0},
        {id:'code',name:'123456',price:999});
      App.render();
    }''')
    query=search_field(page)
    query.fill('кабел')
    expect(page.locator('#posPick [data-pick]')).to_have_count(1)
    expect(page.locator('#posPick [data-pick-service]')).to_have_count(1)
    query.press('Enter')
    assert not page.evaluate('App.pos.cart.length')
    query.fill('наклей')
    hit=page.locator('#posPick [data-pick-service]')
    expect(hit).to_have_count(1)
    if page.viewport_size['width']<500:
        page.evaluate('document.documentElement.style.setProperty("--dialog-height","330px")')
        assert hit.bounding_box()['y']+hit.bounding_box()['height']<=330
        assert page.locator('#pos-step-cart').bounding_box()['y']+44<=330
        hit.tap()
        expect(query).not_to_be_focused()
        page.evaluate('document.documentElement.style.removeProperty("--dialog-height")')
    else:
        hit.click()
    expect(query).to_have_value('')
    query.fill('СТЕК нак')
    query.press('Enter')
    query.fill('123456')
    query.press('Enter')
    assert page.evaluate('App.pos.cart.map(i=>[i.name,i.qty,i.price])')==[
        ['Наклейка стекла',2,400],['Тестовый противоударный чехол с длинным названием',1,990]]
    if phone(page):
        page.click('#pos-step-cart')
        page.click('#tPay')
        page.click('#mpExact')
    else:
        page.locator('[data-act=tQuick][data-id=exact]:visible').click()
    expect(page.locator('#payGot')).to_have_value('1790')
    expect(page.locator('#payGot')).not_to_be_focused()
    expect(page.locator('#payOk')).to_be_enabled()
    page.click('[data-act=payOne][data-id=cash]')
    expect(page.locator('#payGot')).to_be_focused()
    expect(page.locator('#payOk')).to_be_disabled()


def pilot_mobile(page):
    expect(page.locator(".till")).to_be_visible()
    expect(page.locator('.mp-grid')).to_be_visible()
    page.locator("[data-act=posQuickService]").click()
    page.locator("#pos-step-cart").click()
    expect(page.locator("[data-act=posAskClear]")).to_be_enabled()
    total_is(page,'400')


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
            return "a1234567-abcd-4123-a234-123456789abc";
        }};
        App.reload = async cols => { App.testReloads.push(cols); };
        App.render();
    }""")
    query = search_field(page)
    query.fill("123456")
    query.press("Enter")
    narrow = page.viewport_size["width"] <= 960
    if narrow:
        page.locator("#pos-step-cart").click()
    pay = page.locator("#pos-panel-pay")
    card = pay.locator("#tPay")
    dialog = page.get_by_role("dialog")
    notice = page.get_by_text("Для точки нужен действующий склад кассы.", exact=False)
    expect(card).to_be_enabled()

    for change in ('App.S.warehouses[0].active = false', 'App.S.points[0].cashWh = "foreign"',
                   'App.S.points[0].cashWh = null'):
        page.evaluate(f"{change}; App.render()")
        expect(notice).to_be_visible(timeout=2000)
        expect(card).to_be_disabled()
        total_is(page,'990')
        page.keyboard.press("F9")
        expect(dialog).to_be_hidden()

    cart = page.locator("#pos-panel-cart")
    cart.locator('[data-act=tEdit]').click()
    expect(page.locator("#tPlus")).to_be_disabled()
    expect(page.locator("#tQty")).to_be_disabled()
    page.keyboard.press("Escape")
    page.evaluate('App.ACT.posQty("0|1")')
    assert page.evaluate("App.pos.cart[0].qty") == 1
    page.evaluate('App.S.warehouses[0].active = true; App.S.points[0].cashWh = "wh"; App.render()')
    card.click()
    dialog.get_by_role("button", name="Картой" if phone(page) else "Карта", exact=True).click()
    dialog.locator("#externalPaid").check()
    page.evaluate('App.S.points[0].cashWh = "second"; App.render()')
    dialog.get_by_role("button", name="Провести продажу").click()
    expect(dialog).to_be_hidden(timeout=2000)
    expect(page.locator("#toast")).to_contain_text("Откройте оплату заново")
    total_is(page,'990')
    assert page.evaluate("App.testSales.length") == 0

    page.evaluate('App.S.points[0].cashWh = "wh"; App.render()')
    page.evaluate('App.testStaleSale = true')
    card.click()
    dialog.get_by_role("button", name="Картой" if phone(page) else "Карта", exact=True).click()
    dialog.locator("#externalPaid").check()
    dialog.get_by_role("button", name="Провести продажу").click()
    expect(dialog).to_be_hidden(timeout=2000)
    total_is(page,'990')
    assert page.evaluate("App.testReloads[0]") == ["points", "warehouses"]

    page.evaluate('App.testStaleSale = false')
    card.click()
    dialog.get_by_role("button", name="Картой" if phone(page) else "Карта", exact=True).click()
    dialog.locator("#externalPaid").check()
    dialog.get_by_role("button", name="Провести продажу").click()
    expect(dialog).to_be_hidden()
    stale, call = page.evaluate("App.testSales")
    assert stale["args"].pop("p_request") != call["args"].pop("p_request")
    assert stale == call
    assert call["name"] == "create_pos_sale_once"
    assert call["args"]["p_point"] == "point"
    assert call["args"]["p"]["p_wh"] == "wh"
    assert call["args"]["p"]["p_payments"] == [{"method": "card", "amount": 990}]


def stock_conflict(page):
    page.evaluate('''()=>{
      App.S.shifts.push({id:'shift',pointId:'point',status:'open'});
      App.S.products[0].price=990.25;
      App.testSales=[];App.api={rpc:async name=>App.testSales.push(name)};
      App.render();
    }''')
    query=search_field(page)
    line=page.locator('.clist [data-act=tEdit]')
    for n in (1,2,3):
        query.fill('123456')
        query.press('Enter')
        expect(line.locator('small').first).to_contain_text(f'{n} ×')
    query.fill('123456')
    expect(page.locator('#posPick')).to_contain_text('в чеке: 3 шт. · можно добавить: 3 шт')
    query.fill('')
    page.keyboard.press('F8')
    page.fill('#payGot','3000')
    # Replacement of the entire products array, not just a property mutation.
    page.evaluate('''()=>{App.S.products=App.S.products.map(p=>p.id==='cover'?{...p,stock:{wh:3}}:p);
      App.S.preorders=[{productId:'cover',status:'arrived'}]}''')
    page.click('#payOk')
    expect(page.locator('#posPayment')).to_have_count(0)
    expect(line).to_contain_text('В чеке 3 шт., свободно 2 шт. В резерве: 1 шт.')
    expect(page.locator('#tPay')).to_contain_text('Проверить чек')
    expect(page.locator('[data-act=tQuick]')).to_have_count(0)
    for key in ('F8','F9'):
        page.keyboard.press(key)
        expect(page.get_by_role('dialog')).to_be_hidden()
    page.click('#tPay')
    expect(line).to_be_focused()
    line.click()
    expect(page.locator('#tApply')).to_be_disabled()
    page.click('#tFitQty')
    expect(page.locator('#tQty')).to_have_value('2')
    assert page.evaluate('App.pos.cart[0].qty')==3
    page.evaluate('App.S.products=App.S.products.map(p=>({...p,stock:{wh:2}}))')
    page.click('#tApply')
    expect(page.locator('#tFitQty')).to_have_text('Оставить 1 шт.')
    page.click('#tFitQty')
    page.click('#tApply')
    total_is(page,'990,25')
    expect(page.locator('.t-issue')).to_have_count(0)
    page.click('#tPay')
    expect(page.locator('#posPayment')).to_be_visible()
    page.click('[data-act=payOne][data-id=card]')
    page.check('#externalPaid')
    page.evaluate('App.S.products=[]')
    page.click('#payOk')
    expect(page.locator('#posPaidConflict')).to_contain_text('Не принимайте деньги повторно')
    expect(page.locator('#posPaidConflict .num')).to_have_text(re.compile(r'990,25\s*₽'))
    page.click('#posPaidConflict button')
    line.click()
    expect(page.locator('#tApply')).to_be_disabled()
    page.click('#tRemove')
    expect(line).to_have_count(0)
    assert page.evaluate('App.testSales')==[]


def serial_picker(page):
    page.evaluate('''()=>{
      App.S.products.push({id:'pair',categoryId:'cables',name:'Телефон',trackSerial:true,price:2500,stock:{wh:2}});
      App.S.units=['first','second'].map((id,i)=>({id,productId:'pair',whId:'wh',status:'in_stock',
        imei:i?'490154203237518':'123456789012347',imei2:i?'356938035643809':null,
        serialNo:i?'DEMO-PHONE-SECOND-123456789':'DEMO-FIRST',price:i?4200:2500}));
      App.render();
    }''')
    row=page.locator('#plist [data-id=pair]')
    row.click()
    q=page.locator('#unitQ')
    q.fill('2500')
    expect(page.locator('#unitResult')).to_contain_text('Нет совпадений')
    q.fill('7518')
    q.press('Enter')
    expect(page.locator('#unitList button:visible')).to_have_count(1)
    assert page.evaluate('App.pos.cart.length')==0
    q.fill('demo-first')
    page.evaluate("App.S.units[1].serialNo='DEMO-FIRST'")
    q.press('Enter')
    expect(page.locator('#unitResult')).to_contain_text('нескольких устройств')
    page.evaluate("App.S.units[1].serialNo='DEMO-PHONE-SECOND-123456789'")
    page.evaluate("App.S.units[0].status='reserved'")
    page.click('#unitList button[data-id=first]')
    assert page.evaluate('App.pos.cart.length')==0
    page.evaluate("App.S.units[0].status='in_stock'")
    row.click()
    q.fill('356938035643809')
    q.press('Enter')
    assert page.evaluate('App.pos.cart.map(x=>[x.unitId,x.price])')==[['second',4200]]
    page.evaluate('''()=>{App.pos.cart=[];App.scan=({onCode})=>onCode('demo-phone-second-123456789');App.render()}''')
    row.click()
    page.click('[data-act=unitScan]')
    assert page.evaluate('App.pos.cart.map(x=>x.unitId)')==['second']


def serial_price_checkout(page):
    page.evaluate("""() => {
        App.S.products.push({id:"device", categoryId:"cables", name:"Тестовый смартфон",
                             trackSerial:true, price:0, stock:{wh:1}});
        App.S.units.push({id:"device-unit",productId:"device",whId:"wh",status:"in_stock",
                          imei:"123456789012347",price:2500});
        App.render();
    }""")
    row = page.locator('.t-product[data-id="device"]')
    expect(row.locator("b")).to_have_text(re.compile(r"2\s500\s*₽"))
    query = page.locator("#posQ")
    query.fill("123456789012347")
    expect(page.locator('#posPick b')).to_have_text(re.compile(r'2\s500\s*₽'))
    query.press("Enter")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"2\s500\s*₽"))
    assert page.evaluate("App.pos.cart[0].unitId") == "device-unit"
    page.evaluate('''()=>{const u=App.S.units[0];u.imei2='222222222222222';u.serialNo='TESTSN';
      App.S.units.push({...u,id:'second',imei:'111111111111111',imei2:null});App.S.products.at(-1).stock.wh=2}''')
    query.fill('222222222222222')
    expect(page.locator('#posPick')).to_contain_text('Уже в чеке')
    query.press('Enter')
    query.fill('testsn')
    expect(page.locator('#posPick')).to_contain_text('нескольких устройств')
    query.press('Enter')
    assert page.evaluate('App.pos.cart.length')==1
    for status,label in [('reserved','В резерве'),('sold','Продан'),('in_transit','В пути')]:
        page.evaluate('s=>{App.S.units[0].status=s;App.render()}',status)
        expect(page.locator('.t-issue')).to_have_text(label)
        page.click('.cline')
        expect(page.locator('#tProblem')).to_contain_text(label)
        expect(page.locator('#tApply')).to_be_disabled()
        page.keyboard.press('Escape')


def debt_checkout(page):
    page.evaluate("""() => {
        App.S.shifts.push({id:"shift", pointId:"point", status:"open"});
        App.testSales = [];
        App.api = {
            customer: () => new Promise(resolve => { App.testCustomer = resolve; }),
            rpc: async (name, args) => { App.testSales.push({name,args}); return "a1234567-abcd-4123-a234-123456789abc"; }
        };
        App.reload = async () => {};
        App.render();
    }""")
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    page.locator("[data-act=tSection][data-id=customer]").click()
    page.locator("#posPhone").fill("89123456789")
    page.locator("#tPay").click()
    page.locator('#paySplit summary').click()
    expect(page.locator('#payDue')).to_be_hidden()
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
        App.api = {rpc: async (name, args) => { App.testSales.push({name,args}); return "a1234567-abcd-4123-a234-123456789abc"; }};
        App.reload = async () => {};
        App.render();
    }""")
    query = page.locator("#posQ")
    query.fill("123456")
    query.press("Enter")
    expect(page.locator("#posTotal")).to_have_text(re.compile(r"990,25\s*₽"))
    page.evaluate("App.pos.cart[0].warranty = 12; App.render()")
    page.locator(".cline").click()
    expect(page.locator("#tEdit")).to_contain_text("Гарантия · 6 мес.")
    expect(page.locator("#tWarranty")).to_have_count(0)
    page.keyboard.press("Escape")
    page.locator('[data-act=tCustom]:visible').click()
    page.locator("#pcName").fill("Услуга вручную")
    page.locator("#pcPrice").fill("100")
    expect(page.locator('#pcWar')).to_be_hidden()
    page.locator('#pcExtra summary').click()
    page.locator("#pcWar").fill("3")
    page.get_by_role("button", name="Добавить в чек").click()
    page.locator(".cline").nth(1).click()
    page.locator("#tWarranty").fill("12")
    page.locator("#tApply").click()
    assert page.evaluate("App.pos.cart[1].warranty") == 12
    page.locator("#tPay").click()
    page.locator("[data-act=payOne][data-id=sbp]").click()
    dialog = page.get_by_role("dialog")
    expect(dialog.locator("#paySbpHint")).to_be_visible()
    expect(dialog.locator("#pay_sbp")).to_have_value("1090.25")
    dialog.get_by_role("button", name="Отмена", exact=True).click()
    page.keyboard.press("F8")
    expect(dialog.locator("#payOk")).to_be_disabled()
    dialog.get_by_role("button", name="Без сдачи", exact=True).click()
    expect(dialog.locator("#payOk")).to_be_enabled()
    dialog.get_by_role("button", name="Отмена", exact=True).click()

    page.locator("#tPay").click()
    page.locator('#paySplit summary').click()
    dialog = page.get_by_role("dialog")
    confirm = dialog.locator("#payOk")
    cash = dialog.locator("#pay_cash")
    card = dialog.locator("#pay_card")
    got = dialog.locator("#payGot")
    expect(confirm).to_be_disabled()
    cash.fill("500,10")
    card.fill("590")
    got.fill("500,10")
    expect(confirm).to_be_disabled()
    card.fill("590.15")
    got.fill("500")
    expect(dialog.locator("#payChange")).to_contain_text("0,1")
    expect(confirm).to_be_disabled()
    got.press("Enter")
    assert page.evaluate("App.testSales.length") == 0
    expect(dialog.locator("#externalAmounts")).to_have_text(re.compile(r"Карта · 590,15\s*₽"))
    got.fill("501")
    expect(dialog.locator("#payChange")).to_have_text(re.compile(r"0,9\s*₽"))
    expect(confirm).to_be_disabled()
    dialog.locator("#externalPaid").check()
    expect(confirm).to_be_enabled()
    confirm.click()
    calls = page.evaluate("App.testSales")
    assert len(calls) == 1
    call = calls[0]
    assert call["name"] == "create_pos_sale_once"
    assert call["args"]["p"]["p_payments"] == [
        {"method": "cash", "amount": 500.10}, {"method": "card", "amount": 590.15}
    ]
    items = call["args"]["p"]["p_items"]
    assert "warranty" not in items[0]
    assert items[1]["warranty"] == 12


def parked_checkout(page, single_column):
    page.evaluate('''()=>{window.events=[];App.api={audit:(action,ref,details)=>events.push({action,ref,details})}}''')
    catalog, cart, pay = (page.locator("#pos-panel-" + key) for key in ("catalog", "cart", "pay"))
    def show_receipt():
        if single_column:
            page.locator("#pos-step-cart").click()
        else:
            expect(page.locator("#pos-step-cart")).to_be_hidden()
            expect(catalog).to_be_visible()
        expect(cart).to_be_visible()

    query=search_field(page)
    query.fill("123456")
    query.press("Enter")
    show_receipt()
    page.locator("[data-act=tSection][data-id=customer]").click()
    pay.locator("#posPhone").fill("89123456789")
    if phone(page):
        page.click('[data-act=mpComment]')
        page.fill('#mpText','Отложить до завтра')
        page.click('#mpComment button')
    page.keyboard.press("F4")
    if phone(page):
        expect(page.locator('.mp-grid')).to_be_visible()
        expect(page.locator('.mp-note')).to_have_count(0)
    else:
        expect(query).to_be_focused()
    assert page.evaluate("JSON.parse(localStorage.icase_parked_point).length") == 1
    if page.viewport_size["width"] <= 700:
        expect(page.locator("#toast")).to_have_css("top","auto")
        expect(page.locator("#toast")).to_have_css("pointer-events","none")
    if not phone(page):
        page.select_option('#tMode','all')
    page.locator("[data-act=posQuickService]").click()
    show_receipt()
    expect(cart.locator(".clist")).to_contain_text("Наклейка стекла")
    cart.locator("[data-act=tHeld]").click()
    draft=page.locator("[data-act=posAskResume]").first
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
    cart.locator("[data-act=tHeld]").click()
    draft.click()
    page.get_by_role("button", name="Вернуть чек", exact=True).click()
    expect(page.locator("#toast")).to_have_text("Не удалось сохранить отложенный чек в браузере")
    expect(page.get_by_role("dialog")).to_be_visible()
    expect(cart.locator(".clist")).to_contain_text("Наклейка стекла")
    page.evaluate("() => { Storage.prototype.setItem = window.originalSetItem; }")
    page.get_by_role("button", name="Вернуть чек", exact=True).click()
    expect(cart).to_be_focused()
    expect(cart.locator(".clist")).to_contain_text("противоударный чехол")
    expect(cart.locator("[data-act=tHeld]")).to_contain_text("1")
    page.locator("[data-act=tSection][data-id=customer]").click()
    expect(pay.locator("#posPhone")).to_have_value("89123456789")
    total_is(page,'990')
    if phone(page):
        expect(cart.locator('.mp-note')).to_contain_text('Отложить до завтра')

    cart.locator("[data-act=tHeld]").click()
    delete=page.get_by_role("button",name="Удалить отложенный чек")
    delete.click()
    expect(page.locator("#posDeleteCancel")).to_be_focused()
    page.locator("#posDeleteCancel").click()
    cart.locator("[data-act=tHeld]").click()
    expect(delete).to_be_visible()
    delete.click()
    page.get_by_role("button",name="Удалить чек",exact=True).click()
    expect(cart.locator("[data-act=tHeld]")).to_have_count(0)
    expect(cart.locator(".clist")).to_contain_text("противоударный чехол")

    # Removed catalogue items are explained persistently, not only in a toast.
    page.keyboard.press("F4")
    page.evaluate("App.S.products.splice(App.S.products.findIndex(x=>x.id==='cover'),1); App.render()")
    show_receipt()
    cart.locator("[data-act=tHeld]").click()
    page.locator("[data-act=posAskResume]").first.click()
    expect(cart.get_by_role("status").filter(has_text="Чек восстановлен")).to_contain_text("отсутствующих позиций — 1")
    expect(cart.locator(".clist")).not_to_contain_text("противоударный чехол")
    assert page.evaluate('events.map(e=>e.action)') == ['Касса: '+action for action in [
        'чек отложен','чек отложен','возвращён в кассу отложенный чек','удалён отложенный чек',
        'чек отложен','возвращён в кассу отложенный чек']]
    assert page.evaluate('''()=>{
      const ids=events.map(e=>e.details.split(' · ').at(-1));
      return new Set(ids).size===3 && ids[0]===ids[2] && ids[1]===ids[3] && ids[4]===ids[5] &&
        !JSON.stringify(events).includes('89123456789') && events[3].details.includes('400') &&
        events[5].details.includes('пропущено: 1');
    }'''),page.evaluate('events')
    no_overflow(page)


def debt_documents(page):
    # No external connection or print device. Capture the real document templates.
    page.evaluate("window.supabase={createClient:()=>({})}")
    for script in ("brand", "db", "print", "finance", "docs"):
        page.add_script_tag(path=str(ROOT / "js" / (script+".js")))
    for paid in (0,300):
        result=page.evaluate(r"""paid => {
          const {S,mapRow:m,ACT}=App,now=new Date().toISOString(),offset=1000-paid;
          const item={id:1,product_id:"cable",name:"Кабель",qty:1,price:1000,cost:100};
          const tenders=[{method:"debt",amount:offset}];
          if(paid)tenders.push({method:"card",amount:paid});
          S.sales=[m.sales({id:"credit",num:"D1",point_id:"point",warehouse_id:"wh",total:1000,subtotal:1000,
            status:"returned",sale_items:[item],sale_payments:tenders,created_at:now})];
          S.returns=[m.returns({id:"refund",num:"В-1",sale_id:"credit",amount:"1000.00",debt_offset:String(offset),
            method:"card",reason:"QA",created_at:now,return_items:[{sale_item_id:1,qty:1,sale_items:item}]})];
          S.debts=[m.debts({id:"d",num:"Д-1",amount:offset,status:"cancelled",direction:"in",created_at:now,closed_at:now})];
          S.shifts=[{id:"sh",num:"C1",pointId:"point",openedAt:now,status:"open",openCash:100}];
          S.finops=[];
          S.cashops=paid?["sale","refund"].map((type,i)=>m.cashops({id:i+1,type,ref:i?"В-1":"D1",
            amount:i?-paid:paid,method:"card",shift_id:"sh",point_id:"point",created_at:now})):[];
          const flow=App.finFlow(0,Infinity,"point"),shift=App.shiftTotals(S.shifts[0]);
          const stats=App.periodStats(0,Infinity,"point"),d=S.debts[0],today=App.posToday("point");
          ACT.openSale("credit");
          const history=document.querySelector("#modal .hist").textContent.replace(/\s/g,"");
          App.closeModal();
          let html,opts;
          App.printHtml=(body,options)=>{html=body;opts=options};
          const text=source=>new DOMParser().parseFromString(source,"text/html").body.textContent.replace(/\s/g,"");
          ACT.printReturn("refund");
          const acts=[html,...["brand","classic","minimal"].map(t=>opts.renderFn(t,1))].map(text);
          ACT.printDebt("d");
          const debt=text(html);
          ACT.printShift("sh");
          const report=text(html);
          return {acts,debt,report,history,values:[flow.received/100,flow.paid/100,flow.net,shift.sales,shift.refunds,
            shift.expectedCash,App.finBalance({noncash:true,opening:0}),App.debtLeft(d),App.debtPaid(d),stats.retSum,
            stats.rev,stats.profit,today.total,today.debt,...S.returns[0].payments.map(p=>p.amount)]};
        }""",paid)
        offset=1000-paid
        assert result["values"]==[paid,paid,0,paid,paid,100,0,0,0,1000,0,0,0,0,offset,paid],result
        assert f"Списандолг{offset}" in result["history"],result
        assert ("Карта300" if paid else "безвыплаты") in result["history"],result
        for act in result["acts"]:
            assert f"Списандолгпочеку{offset},00" in act.replace(":","") and f"Возвращенопокупателю{paid},00" in act,act
            assert ("Тристарублей" if paid else "Нольрублей") in act,act
            assert ("деньгиполучил" in act)==bool(paid),act
        assert "Отменадолга" in result["debt"] and "Итого0,00₽0,00₽0,00₽" in result["debt"],result
        if paid:
            assert "Возвраты-300,00" in result["report"],result
        else:
            unpaid_report=result["report"]
        print("PASS debt documents",page.viewport_size["width"],paid,offset,flush=True)

    page.evaluate("""() => {
      App.S.returns=[];
      App.S.sales[0].status="sold";
      App.sb.rpc=async fn=>{
        if(fn!=="pos_return_once")throw Error(fn);
        return {error:{code:"23514",message:"Проверьте выплату по чеку с долгом. Передайте чек управляющему для сверки."}};
      };
      App.ACT.returnDlg("credit");
    }""")
    submit=page.locator("[data-act=returnOk]")
    submit.click()
    expect(page.locator("#returnProblem")).to_contain_text("управляющему")
    assert "Возвраты0,00" in unpaid_report and "-0,00" not in unpaid_report,unpaid_report
    expect(submit).to_have_text("Возврат отклонён")
    expect(submit).to_be_disabled()
    assert not page.evaluate("Object.keys(localStorage).some(k=>k.startsWith('icase_pending_return:'))")


def preorder_retry(page):
    # The mock ledger survives a page reload. Lose only the first response after posting.
    for attempt in range(2):
        page.add_script_tag(path=str(ROOT / "js/preorder.js"))
        page.evaluate("""() => {
          App.S.preorders=[{id:"pz",num:"ПЗ-1",pointId:"point",price:30000,status:"waiting",productId:"cable"}];
          App.S.cashops=[{ref:"ПЗ-1",type:"prepay",amount:1000,method:"card"}];
          App.api={rpc:async(name,args)=>{
            if(name!=="preorder_pay_once")throw Error(name);
            const calls=JSON.parse(localStorage.getItem("qaCalls")||"[]");
            calls.push(args);
            localStorage.setItem("qaCalls",JSON.stringify(calls));
            if(calls.length===1)throw Error("Lost response after commit");
            return args.p_request;
          }};
          App.reload=async()=>{
            const ops=new Map(JSON.parse(localStorage.qaCalls).map(p=>[p.p_request,p]));
            App.S.cashops.length=1;
            for(const p of ops.values())App.S.cashops.push({ref:"ПЗ-1",type:"prepay",amount:p.p_amount,method:p.p_method});
            return true;
          };
          App.ACT.pzOpen=()=>App.closeModal();
          App.ACT.pzPay("pz");
        }""")
        amount=page.locator("#ppAmt")
        method=page.locator("#ppM")
        submit=page.locator("[data-act=pzPayGo]")
        if not attempt:
            amount.fill("2500")
            method.select_option("card")
            submit.click()
            expect(page.locator("#ppStatus")).to_contain_text("Не берите деньги повторно")
            page.reload()
        else:
            expect(amount).to_be_disabled()
            expect(amount).to_have_value("2500")
            expect(method).to_be_disabled()
            expect(method).to_have_value("card")
            submit.click()
            expect(submit).not_to_be_visible()
            calls=page.evaluate("JSON.parse(localStorage.qaCalls)")
            assert len(calls)==2 and calls[0]==calls[1] and calls[0]["p_request"],calls
            assert page.evaluate("App.pzPaid(App.S.preorders[0])")==3500
            page.evaluate('App.ACT.pzPay("pz")')
            expect(amount).to_have_value("26500")
            amount.fill("2500")
            method.select_option("card")
            submit.click()
            expect(submit).not_to_be_visible()
            assert page.evaluate("App.pzPaid(App.S.preorders[0])")==6000
            print("PASS preorder retry after reload",page.viewport_size["width"],flush=True)


def refund_checkout(page):
    for paid in (0,300):
        page.evaluate("""paid => {
          const payments=[{method:"debt",amount:1000-paid}];
          if(paid)payments.push({method:"card",amount:paid});
          App.S.sales=[{id:"credit",num:"D1",createdAt:new Date().toISOString(),pointId:"point",whId:"wh",total:1000,subtotal:1000,
            items:[{line:1,name:"Кабель",productId:"cable",qty:2,price:500,disc:0}],payments}];
          App.ACT.returnDlg("credit");
        }""",paid)
        expect(page.locator("#rAmount")).to_be_disabled()
        expect(page.locator("#rAmount")).to_have_value(str(paid))
        expect(page.locator("#rMethod")).to_be_disabled()
        if paid:
            expect(page.locator("#rMethod")).to_have_value("card")
        expect(page.locator("[data-act=returnOk]")).to_be_enabled()
        page.locator("#rq0").fill("1")
        expect(page.locator("[data-act=returnOk]")).to_be_disabled()
        expect(page.locator("#returnProblem")).to_contain_text("целиком")
        totals=page.evaluate("""paid => {
          App.closeModal();
          const previous=App.S.returns;
          try{
            App.S.returns=[{saleId:"credit",createdAt:new Date().toISOString(),method:"card",
              amount:1000,debtOffset:1000-paid}];
            return App.posToday("point");
          }finally{App.S.returns=previous}
        }""",paid)
        assert totals["total"]==totals["non"]==totals["debt"]==0 and totals["ret"]==1000,totals

    page.evaluate("""() => {
      App.S.sales=[{id:"audit",num:"T1",pointId:"point",whId:"wh",total:200.50,subtotal:200.50,
        items:[{line:1,name:"Кабель",productId:"cable",qty:2,price:100.25,disc:0}],
        payments:[{method:"card",amount:200.50}]}];
      App.S.cashops=["cash","card","card"].map((method,i)=>({
        shiftId:"shift",ref:i===2?"T2":"T1",type:"sale",amount:i===0?100:100.5,method
      }));
      App.ACT.returnDlg("audit");
    }""")
    amount=page.locator("#rAmount")
    qty=page.locator("#rq0")
    submit=page.locator("[data-act=returnOk]")
    expect(amount).to_be_disabled()
    assert amount.input_value() in ("200.5","200.50"),amount.input_value()
    for bad in ("-1","0","1.5","3",""):
        qty.fill(bad)
        expect(submit).to_be_disabled()
    qty.fill("1")
    expect(submit).to_be_enabled()
    expect(amount).to_have_value("100.25")
    assert page.evaluate("App.shiftTotals({id:'shift'}).count") == 2
    assert page.evaluate("App.money(100.25).startsWith('100,25')")
    page.evaluate("""() => {
      App.me.role="owner";
      const sale=App.S.sales[0];
      sale.createdAt=new Date().toISOString();
      sale.status="returned";
      App.S.returns=[{id:"r",num:"R1",saleId:"audit",createdAt:sale.createdAt,amount:200.50,
        items:[{line:1,qty:2,name:"Кабель",cost:0}]}];
      App.ACT.openSale("audit");
    }""")
    expect(page.locator(".sumlines").get_by_text("Прибыль после возвратов",exact=True).locator("xpath=following-sibling::span[1]")).to_have_text("0 ₽")
    page.evaluate("""() => {
      const sale=App.S.sales[0];
      sale.status="partial";
      sale.subtotal=3; sale.total=2;
      Object.assign(sale.items[0],{qty:3,price:1});
      App.S.returns=[{saleId:'audit',amount:0.67,items:[{line:1,qty:1}]}];
      App.ACT.returnDlg("audit");
    }""")
    expect(amount).to_have_value("1.33")
    qty.fill("1")
    expect(amount).to_have_value("0.66")
    for bad in ("", "-1", "0.661", "0.660001", "0.67"):
        amount.fill(bad)
        expect(submit).to_be_disabled()
    amount.fill("0.65")
    expect(submit).to_be_enabled()
    page.evaluate("""() => {
        App.S.returns=[{saleId:'audit',amount:1.50,items:[{line:1,qty:2}]}];
        App.ACT.returnDlg("audit");
    }""")
    assert amount.input_value() in ("0.50","0.5")
    page.evaluate("""() => {
      App.S.returns=[];
      const sale=App.S.sales[0];
      sale.items=[3,1,2].map(line=>({line,qty:1,name:"Товар "+line,price:1,disc:0}));
      App.ACT.returnDlg("audit");
    }""")
    expect(amount).to_have_value("2")
    qty.fill("0")
    page.locator("#rq2").fill("0")
    expect(amount).to_have_value("0.66")
    page.locator("[data-act=retAllLines]").click()
    expect(amount).to_have_value("2")
    page.keyboard.press("Escape")
    page.evaluate("""() => {
        App.S.shifts=[{id:"shift",pointId:"point",status:"open",num:"42",openedAt:new Date().toISOString(),openedBy:"seller",openCash:100.25}];
        App.ACT.closeShift();
    }""")
    counted=page.locator("#csCash")
    expect(counted).to_have_attribute("placeholder","200.25")
    counted.fill("200.24")
    expect(page.locator("#csDiff")).to_contain_text("недостача")
    counted.fill("200.26")
    expect(page.locator("#csDiff")).to_contain_text("излишек")
    counted.fill("200.25")
    expect(page.locator("#csDiff")).to_contain_text("сходится")
    page.keyboard.press("Escape")


def capture_reference(browser, directory):
    path=Path(directory)
    path.mkdir(parents=True,exist_ok=True)
    for width in (360,768,1440):
        ctx=browser.new_context(viewport={"width":width,"height":920},has_touch=width<=760,service_workers="block")
        ctx.route("**/*",fixture)
        page=ctx.new_page()
        page.goto(ORIGIN+"/#pos")
        page.evaluate("() => { App.tm=()=>'12:30'; }")
        search_field(page).fill("123456")
        page.locator("#posQ").press("Enter")
        page.keyboard.press("F4")
        if width<768: page.locator("#pos-step-cart").click()
        expect(page.locator("#toast")).to_be_hidden(timeout=5000)
        no_overflow(page)
        page.screenshot(path=str(path/f"cashier-cart-{width}.png"),animations="disabled")
        page.locator("#pos-panel-cart [data-act=tHeld]").click()
        no_overflow(page)
        page.screenshot(path=str(path/f"cashier-held-{width}.png"),animations="disabled")
        ctx.close()


def recovery(browser, width):
    ctx = browser.new_context(viewport={"width": width, "height": 844}, has_touch=width<760)
    ctx.route("**/*", fixture)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    page.goto(ORIGIN+"/#pos")
    def shift(key="open"):
        page.evaluate("""id=>{
            App.S.shifts=[{id, pointId:'point',status:'open'}];
            App.reload=async()=>true;
            App.render();
        }""",key)
    shift()
    page.evaluate("App.ACT.posAdd('cover');App.pos.comment='Проверить';App.ACT.posPay('noncash')")
    page.locator('#externalPaid').check()
    draft=page.evaluate("App.pos.cart")
    assert len(draft)==1
    assert page.evaluate("!!sessionStorage.getItem('icase_reload_draft')"), "No draft before teardown"
    page.reload()
    # The second reload interrupts startup before the shift data arrives.
    assert page.evaluate("!App.openShift()")
    page.reload()
    shift()
    assert page.evaluate("!sessionStorage.getItem('icase_reload_draft')")
    assert page.evaluate("App.pos.cart")==draft, "Reload lost draft"
    assert page.evaluate("App.pos.comment")=="Проверить"
    page.evaluate("App.ACT.posPay('noncash')")
    expect(page.locator('#externalPaid')).not_to_be_checked()
    page.reload()
    shift("other")
    assert not page.evaluate("App.pos.cart"), "Draft crossed shift"
    for change in ("App.me.id='next'", "App.me.role='owner'",
                   "App.S.warehouses.push({id:'alt',pointId:'point'});App.point().cashWh='alt'"):
        page.evaluate("App.ACT.posAdd('cover')")
        assert page.evaluate("App.pos.cart.length===1")
        page.reload()
        page.evaluate(change)
        shift("other")
        assert not page.evaluate("App.pos.cart"), change
        page.reload()
        shift("other")
    page.evaluate("""()=>{
        window.calls=[];
        App.api={rpc:async(name,args)=>{calls.push([name,args]);return name==='pos_register_result'?{}:null}};
        App.ACT.posAdd('cover');App.ACT.posPay('exact');
    }""")
    page.locator('#payOk').click()
    assert page.evaluate("App.pos.cart.length===1 && !!localStorage['icase_pending_sale:seller:point']"), "Invalid response cleared sale"
    page.locator('#payOk').click()
    assert page.evaluate("calls.length===2 && calls[1][0]==='pos_register_result' && App.pos.cart.length===1")
    page.reload()
    shift("other")
    assert not page.evaluate("App.pos.cart"), "Pending payment restored as fresh draft"
    expect(page.locator('[data-act=posCheckSale]')).to_be_visible()
    page.evaluate("""()=>{
        App.api={rpc:async()=>null};
        App.S.sales=[{id:'one',num:'1',pointId:'point',whId:'wh',total:990,subtotal:990,
           items:[{line:1,qty:1,name:'Товар',price:990,disc:0,productId:'cover'}],
           payments:[{method:'card',amount:990}]}];
        App.ACT.returnDlg('one');
    }""")
    submit=page.locator('[data-act=returnOk]')
    ctx.set_offline(True)
    submit.click()
    assert not page.evaluate("localStorage['icase_pending_return:seller:point:one']"), "Offline refund attempted"
    ctx.set_offline(False)
    submit.click()
    assert page.evaluate("!!localStorage['icase_pending_return:seller:point:one']"), "Invalid response cleared refund"
    expect(submit).to_be_visible()
    ctx.close()
    print(width, "draft reload, shift boundary, uncertain payment and refund OK",flush=True)


def main():
    with sync_playwright() as p:
        executable = os.environ.get("CHROMIUM_BIN")
        browser = p.chromium.launch(executable_path=executable)
        for width in (390,1440):
            recovery(browser,width)
        for width, pilot in ((360, False), (390, False), (768, False), (960, False),
                             (961, False), (1280, False), (1440, False), (390, True)):
            ctx = browser.new_context(viewport={"width": width, "height": 900},
                                      has_touch=width <= 760, service_workers="block")
            ctx.route("**/*", fixture)
            page = ctx.new_page()
            page.set_default_timeout(4500)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(ORIGIN + ("/?pilot#pos" if pilot else "/#pos"))
            if width in (390,1440):
                service_search(page)
                page.reload()
            if width in (390,1440) and not pilot:
                for role in ('seller','owner'):
                    sale = ctx.new_page()
                    sale.set_default_timeout(4500)
                    sale.on("pageerror", lambda error: errors.append(str(error)))
                    sale.goto(ORIGIN + "/#pos")
                    service_price(sale, role)
                    sale.close()
                preorder_retry(page)
                page.reload()
                refund_checkout(page)
                page.reload()
                debt_documents(page)
                page.reload()
            if pilot:
                pilot_mobile(page)
            elif 768 <= width <= 960:
                # A tall tablet shows both columns unless the rail takes up space.
                expect(page.locator("#pos-step-cart")).to_be_hidden()
                desktop(page, width)
                page.reload()
                page.evaluate("document.documentElement.dataset.rail='pinned'")
                mobile(page)
            elif width < 768:
                mobile(page)
            else:
                desktop(page, width)
            assert not errors, errors
            ctx.close()
            print(f"{width}px {'pilot' if pilot else 'checkout'}: OK", flush=True)
        for width,pinned in ((360,False),(768,False),(768,True)):
            ctx=browser.new_context(viewport={"width":width,"height":900},has_touch=width<=760,service_workers="block")
            ctx.route("**/*",fixture)
            page=ctx.new_page()
            errors=[]
            page.on("pageerror",lambda error: errors.append(str(error)))
            page.goto(ORIGIN+"/#pos")
            if pinned:
                page.evaluate("document.documentElement.dataset.rail='pinned'")
            parked_checkout(page, width<768 or pinned)
            assert not errors,errors
            ctx.close()
            print(f"{width}px held receipts, pinned={pinned}: OK",flush=True)
        for width in (390,1440):
            ctx=browser.new_context(viewport={"width":width,"height":900},service_workers="block")
            ctx.route("**/*",fixture)
            page=ctx.new_page()
            page.goto(ORIGIN+"/#pos")
            page.set_default_timeout(5000)
            conflicts=[]
            page.on('pageerror',lambda error: conflicts.append(str(error)))
            serial_picker(page)
            page.reload()
            stock_conflict(page)
            assert not conflicts,conflicts
            page.reload()
            warehouse_checkout(page)
            ctx.close()
            print(f"{width}px warehouse guard: OK",flush=True)
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block")
        ctx.route("**/*", fixture)
        page = ctx.new_page()
        payment_errors = []
        page.on("pageerror", lambda error: payment_errors.append(str(error)))
        page.goto(ORIGIN + "/#pos")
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

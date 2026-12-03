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
    html = re.sub(r'<script src="([^"]+)"></script>',
                  lambda m: m[0] if m[1].split("?")[0] in SCRIPTS else "", html)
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


def main():
    with sync_playwright() as p:
        executable = os.environ.get("CHROMIUM_BIN")
        browser = p.chromium.launch(executable_path=executable)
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
        browser.close()


if __name__ == "__main__":
    main()

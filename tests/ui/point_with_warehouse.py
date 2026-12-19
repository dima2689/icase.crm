"""Проверка общей привязки склада в настройках CRM."""
import os
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from cashier_checkout import ROOT, TYPES


ORIGIN = "http://localhost:39415"
SCRIPTS = {"js/core.js", "js/ui.js", "js/workspace.js", "js/settings.js", "js/validate.js"}
INIT = """
<script>
App.me = {role:"owner", id:"owner", name:"Тестовый владелец"};
App.S.points.push({id:"legacy", name:"Старая точка", cashWh:"hall", serviceWh:"service"});
App.S.warehouses.push(
  {id:"hall", name:"Склад зала", pointId:"legacy"},
  {id:"service", name:"Сервисный склад", pointId:"legacy"}
);
App.ui.view = "settings";
App.testPointRequests = [];
App.testPointEdits = [];
App.api = {
  async rpc(name, data, refresh) {
    if (name !== "create_point_with_warehouse") throw new Error("Unexpected RPC: " + name);
    App.testPointRequests.push({data, refresh});
    if (App.testPointRequests.length === 1) throw new Error("Связь прервалась");
    const id = data.p_id;
    App.S.points.push({id, name:data.p_name, cashWh:"new-wh", serviceWh:"new-srv"});
    App.S.warehouses.push({id:"new-wh", name:data.p_name, pointId:id}, {id:"new-srv", name:"Сервис", pointId:id});
    App.render();
    return false;
  },
  async update(table, id, data) { App.testPointEdits.push({table, id, data}); },
  async audit() {}
};
App.showApp();
App.render();
</script>
"""


def fixture(route):
    url = urlsplit(route.request.url)
    if f"{url.scheme}://{url.netloc}" != ORIGIN:
        return route.abort()
    if url.path == "/":
        html = (ROOT / "index.html").read_text()
        html = re.sub(r'<link[^>]*https://fonts\.[^>]*>', "", html)
        html = re.sub(r'<script (?:data-)?src="([^"]+)"></script>',
                      lambda m: f'<script src="{m[1]}"></script>' if m[1].split("?")[0] in SCRIPTS else "", html)
        return route.fulfill(body=html.replace("</body>", INIT + "</body>"),
                             content_type="text/html; charset=utf-8")
    path = ROOT / url.path.lstrip("/")
    if path.suffix not in TYPES or not path.is_file():
        return route.fulfill(status=404)
    return route.fulfill(path=path, content_type=TYPES[path.suffix])


def check_settings(page):
    page.goto(ORIGIN + "/?ws=crm#settings")
    page.wait_for_selector('.settings-grid')
    if page.locator('#settingsSection').is_visible():
        page.select_option('#settingsSection','points')
    else:
        page.get_by_role("button", name="Точки и склады").click()
    page.get_by_role("button", name="+ Точка", exact=True).click()
    dialog = page.get_by_role("dialog")
    expect(dialog.get_by_text("Для точки будут созданы два склада. Магазин и сервис ведут остатки отдельно.")).to_be_visible()
    expect(dialog.get_by_role("checkbox")).to_have_count(1)

    name = dialog.get_by_label("Название")
    save = dialog.get_by_role("button", name="Сохранить", exact=True)
    save.click()
    expect(page.locator("#ptName_err")).to_have_text("Заполните поле")
    assert not page.evaluate('App.testPointRequests.length')
    name.fill("Новая точка")
    dialog.get_by_label("Адрес").fill("Тестовый адрес")
    save.click()
    expect(page.locator("#toast")).to_have_text("Связь прервалась")
    expect(name).to_have_value("Новая точка")
    expect(save).to_be_enabled()
    save.click()
    expect(dialog).to_be_hidden()
    expect(page.locator("#toast")).to_contain_text("Точка уже создана")

    before, after = page.evaluate("App.testPointRequests")
    assert before == after, (before, after)
    assert re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", after["data"]["p_id"])
    assert after["data"]["p_address"] == "Тестовый адрес"
    assert set(after["refresh"]) == {"points", "warehouses", "audit_log"}

    page.locator('tr[data-act="pointForm"]').filter(has_text="Новая точка").click()
    expect(dialog.get_by_role("combobox")).to_have_count(2)
    expect(dialog.get_by_label("Склад кассы")).to_have_value("new-wh")
    expect(dialog.get_by_label("Склад сервиса")).to_have_value("new-srv")
    expect(dialog.locator('option[value="hall"]')).to_have_count(0)
    expect(dialog.locator('#ptCash option[value="new-srv"]')).to_have_count(0)
    dialog.get_by_role("button", name="Сохранить", exact=True).click()
    expect(dialog).to_be_hidden()
    edited, = page.evaluate("App.testPointEdits")
    assert edited["table"] == "points"
    assert edited["data"]["cash_wh"] == "new-wh" and edited["data"]["service_wh"] == "new-srv"

    page.locator('tr[data-act="pointForm"][data-id="legacy"]').click()
    expect(dialog.get_by_label("Склад кассы")).to_have_value("hall")
    expect(dialog.get_by_label("Склад сервиса")).to_have_value("service")
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()

    page.evaluate('App.S.warehouses = App.S.warehouses.filter(w => w.id === "hall")')
    page.locator('tr[data-act="pointForm"]').filter(has_text="Новая точка").click()
    expect(dialog.get_by_label("Склад кассы")).to_have_value("new-wh")
    dialog.get_by_label("Адрес").fill("Новый адрес")
    dialog.get_by_role("button", name="Сохранить", exact=True).click()
    expect(dialog).to_be_hidden()
    saved = page.evaluate("App.testPointEdits.at(-1).data")
    assert saved["address"] == "Новый адрес"
    assert saved["cash_wh"] == "new-wh" and saved["service_wh"] == "new-srv"

    page.locator('tr[data-act="pointForm"][data-id="legacy"]').click()
    expect(dialog.get_by_label("Склад кассы")).to_have_value("hall")
    expect(dialog.get_by_label("Склад сервиса")).to_have_value("service")
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()


def main():
    expect.set_options(timeout=10000)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        for width in (390, 1440):
            context = browser.new_context(viewport={"width": width, "height": 850}, service_workers="block")
            context.route("**/*", fixture)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            check_settings(page)
            assert not errors, errors
            context.close()
        browser.close()
    print("Настройки точки и склада: Chromium, 390 и 1440 px")


if __name__ == "__main__":
    main()

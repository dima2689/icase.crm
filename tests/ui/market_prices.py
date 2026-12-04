"""Playwright smoke test: the separate competitor-prices section leaves checkout unchanged."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://market-fixture.test"
MIME = {".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml"}


def html_fixture():
    html = (ROOT / "index.html").read_text()
    html = re.sub(r'<link[^>]*https://fonts\.[^>]*>', "", html)
    scripts = {"js/core.js", "js/ui.js", "js/pos.js", "js/market-prices.js"}
    html = re.sub(r'<script src="([^"]+)"></script>',
                  lambda m: m[0] if m[1].split("?")[0] in scripts else "", html)
    return html.replace("</body>", """
<script>
const now = new Date().toISOString();
const old = new Date(Date.now() - 172800000).toISOString();
App.me = {id:"seller", role:"seller", pointId:"test", name:"Тестовый продавец"};
App.S.points.push({id:"test", name:"Тест", cashWh:"wh"});
App.S.warehouses.push({id:"wh", name:"Склад", pointId:"test"});
App.pos.cart.push({line:"keep",name:"Тестовый товар",kind:"service",qty:1,price:200,disc:0});
App.ui.view = "pos";
document.documentElement.dataset.ws = "pos";
App.testHasSnapshot = false;
App.testFailure = false;
const stores=[{id:"iphoriya",name:"iPhoriya",enabled:true,status:"ok",checkedAt:now,count:1},
  {id:"tracked",name:"<Магазин>",enabled:true,status:"ok",checkedAt:now,count:1}];
App.api = {rpc:async (name,{p_query:q,p_id,p_enabled,p_name,p_origin})=>{
  if(name==="market_collect_status")return {startedAt:now,collectedAt:now,running:false,failureStage:App.testFailure?"save":null,
    sources:stores};
  if(name==="market_competitor_add"){
    if(stores.some(s=>s.origin===p_origin))throw new Error("Магазин с таким названием или адресом уже есть");
    stores.push({id:"custom",name:p_name,enabled:true,origin:p_origin,kind:"woo-store"});
    return null;
  }
  if(name==="market_competitor_set_enabled"){
    stores.find(s=>s.id===p_id).enabled=p_enabled;
    return null;
  }
  if(name!=="market_prices_search")throw new Error("Unexpected RPC: "+name);
  if(!App.testHasSnapshot)return {sourceAt:null,items:[]};
  const items = q.toLowerCase().includes("iphone")?[{
    model:"iPhone 17 Pro",memory:"256GB",variant:"eSIM",color:"Синий",ourPrice:140000,
    offers:[
      {shop:"Устаревший",price:50000,checkedAt:old,eligible:true,inStock:true},
      {shop:"Нет товара",price:90000,checkedAt:now,eligible:true,inStock:false},
      {shop:"Не подтверждено",price:95000,checkedAt:now,eligible:false,inStock:true},
      {shop:"<Магазин>",price:130000,checkedAt:now,eligible:true,inStock:true}
    ].filter(o=>o.shop!=="<Магазин>"||stores.find(s=>s.id==="tracked").enabled)
  }]:[];
  return {sourceAt:now,failedSources:1,items,more:false};
},invoke:async name=>{
  if(name!=="market-refresh")throw new Error("Unexpected function: "+name);
  if(App.testFailure)throw new Error("Не удалось сохранить обновление цен");
  App.testHasSnapshot=true;
  return {updated:3,failed:1};
}};
App.showApp();App.render();
</script></body>""")


def route_fixture(route):
    url = urlsplit(route.request.url)
    if f"{url.scheme}://{url.netloc}" != ORIGIN:
        return route.abort()
    if url.path == "/":
        return route.fulfill(body=html_fixture(), content_type="text/html; charset=utf-8")
    path = ROOT / url.path.lstrip("/")
    if path.suffix not in MIME or not path.is_file():
        return route.fulfill(status=404)
    return route.fulfill(path=path, content_type=MIME[path.suffix])


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        for width in (320, 390, 1440):
            context = browser.new_context(viewport={"width": width, "height": 850}, service_workers="block")
            context.route("**/*", route_fixture)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(ORIGIN + "/?ws=pos#pos")
            draft = page.locator("#posTotal")
            expect(page.locator("#top-acts").get_by_role("button", name="Цены конкурентов")).to_have_count(0)
            if width <= 760:
                page.locator(".menu-btn").click()
            page.get_by_role("link", name="Цены конкурентов", exact=True).click()
            expect(page.get_by_role("heading", name="Цены конкурентов")).to_be_visible()
            expect(page.get_by_role("dialog")).to_be_hidden()
            status = page.locator("#marketPriceStatus")
            expect(status).to_contain_text("Цены ещё не собраны")
            page.get_by_text("Источники цен", exact=True).click()
            expect(page.locator(".market-sources")).to_contain_text("iPhoriya")
            expect(page.get_by_role("button", name="Обновить цены")).to_have_count(0)
            expect(page.get_by_text("Добавить конкурента", exact=True)).to_have_count(0)
            query = page.get_by_role("searchbox", name="Модель, память или версия")
            page.evaluate("App.testHasSnapshot = true")
            query.fill("Samsung")
            query.press("Enter")
            expect(status).to_contain_text("ничего не найдено")
            query.fill("iPhone 17 Pro 256")
            query.press("Enter")
            expect(status).to_contain_text("источников с ошибками — 1")
            summary = page.locator(".market-card summary")
            expect(summary).to_contain_text(re.compile(r"130\s000"))
            expect(summary).not_to_contain_text(re.compile(r"50\s000"))
            expect(summary).to_contain_text("<Магазин>")
            summary.click()
            expect(page.locator(".market-offers .pill.warn").first).to_be_visible()
            expect(page.locator(".market-ours")).to_contain_text(re.compile(r"10\s000.*дороже"))
            assert page.locator("#main").evaluate("e => e.scrollWidth <= e.clientWidth+1")
            if width <= 760:
                page.locator(".menu-btn").click()
            page.get_by_role("link", name="Касса", exact=True).click()
            expect(draft).to_have_text(re.compile(r"200\s*₽"))
            if width == 1440:
                page.evaluate("App.me.role='manager'; App.render()")
                page.get_by_role("link", name="Цены конкурентов", exact=True).click()
                button = page.get_by_role("button", name="Обновить цены")
                expect(button).to_be_visible()
                button.click()
                refresh_message = page.locator("#marketRefreshStatus")
                expect(refresh_message).to_have_text("Обновлено источников — 3. Не обновилось — 1.")
                page.evaluate("App.testFailure = true")
                button.click()
                expect(refresh_message).to_have_text("Не удалось сохранить обновление цен.")
                expect(page.locator("#marketCollectorProgress")).to_contain_text("Показан последний сохранённый прайс.")
                expect(query).to_have_value("iPhone 17 Pro 256")
                expect(summary).to_contain_text(re.compile(r"130\s000"))
            if width in (390, 1440):
                page.evaluate("App.me.role='manager'; App.testFailure=false; App.render()")
                if width <= 760:
                    page.locator(".menu-btn").click()
                page.get_by_role("link", name="Цены конкурентов", exact=True).click()
                page.get_by_text("Источники цен", exact=True).click()
                page.get_by_role("button", name="Отключить · <Магазин>").click()
                expect(page.get_by_role("list", name="Отключённые конкуренты")).to_contain_text("<Магазин>")
                expect(summary).to_contain_text("Нет подтверждённой цены")
                page.get_by_role("button", name="Включить · <Магазин>").click()
                expect(summary).to_contain_text(re.compile(r"130\s000"))
                page.get_by_text("Добавить конкурента", exact=True).click()
                page.get_by_label("Название магазина").fill("Розничный магазин")
                page.get_by_label("Сайт магазина").fill("phones-shop.ru/catalog/")
                page.get_by_role("button", name="Добавить", exact=True).click()
                expect(page.get_by_role("list", name="Отслеживаемые конкуренты")).to_contain_text("Розничный магазин")
                expect(page.locator("#marketCompetitorMessage")).to_contain_text("Конкурент добавлен")
                expect(page.get_by_label("Сайт магазина")).to_have_value("")
                assert page.locator("#main").evaluate("e => e.scrollWidth <= e.clientWidth+1")
            assert not errors, errors
            context.close()
            print(f"{width}px: prices, stale offers, exact currency and intact checkout OK", flush=True)
        browser.close()


if __name__ == "__main__":
    main()

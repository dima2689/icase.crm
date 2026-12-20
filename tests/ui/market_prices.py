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
    scripts = {"js/core.js", "js/ui.js", "js/workspace.js", "js/pos-cart.js", "js/pos.js", "js/till.js", "js/market-prices.js", "js/serial.js", "js/stock.js"}
    html = re.sub(r'<script (?:data-)?src="([^"]+)"></script>',
                  lambda m: f'<script src="{m[1]}"></script>' if m[1].split("?")[0] in scripts else "", html)
    return html.replace("</body>", """
<script>
const now = new Date().toISOString();
const old = new Date(Date.now() - 172800000).toISOString();
App.me = {id:"seller", role:"seller", pointId:"test", name:"Тестовый продавец"};
App.S.points.push({id:"test", name:"Тест", cashWh:"wh"});
App.S.warehouses.push({id:"wh", name:"Склад", pointId:"test"});
App.S.warehouses.push({id:"away", name:"Другой склад", pointId:"other"});
App.S.products.push(
  {id:"glacier",name:"iPhone 18 Pro 256 ГБ Glacier · Dual eSIM",sku:"GLACIER-E",price:119990,trackSerial:true,stock:{wh:3,away:1}},
  {id:"glacier-sim",name:"iPhone 18 Pro 256 ГБ Glacier · SIM + eSIM",sku:"GLACIER-S",price:129990,trackSerial:true,stock:{wh:1}},
  {id:"mismatch",name:"iPhone 18 Pro 256 ГБ Black · Dual eSIM",sku:"BLACK-E",price:111990,trackSerial:true,stock:{wh:2}}
);
App.S.units.push(
  {id:"local",productId:"glacier",imei:"123456789012345",whId:"wh",status:"in_stock",price:124990},
  {id:"second",productId:"glacier",imei:"223456789012345",whId:"wh",status:"in_stock"},
  {id:"other",productId:"glacier",imei:"323456789012345",whId:"away",status:"in_stock",price:100000},
  {id:"reserved",productId:"glacier",imei:"423456789012345",whId:"wh",status:"reserved",price:100000},
  {id:"sim",productId:"glacier-sim",imei:"523456789012345",whId:"wh",status:"in_stock"},
  {id:"mismatch-unit",productId:"mismatch",imei:"623456789012345",whId:"wh",status:"in_stock",price:112990}
);
App.S.services.push({id:"blank-quick",name:"  ",price:500},{id:"named-quick",name:"Перенос данных",price:1500});
App.pos.cart.push({line:"keep",name:"Тестовый товар",kind:"service",qty:1,price:200,disc:0});
App.ui.view = "pos";
App.pickWs('pos');
App.reload=async()=>{};
App.testHasSnapshot = false;
App.api = {rpc:async (name,{p_query:q})=>{
  if(name==="market_collect_status")return {sources:[{name:"iPhoriya",status:"ok",checkedAt:now,count:1}]};
  if(name!=="market_prices_search")throw new Error("Unexpected RPC: "+name);
  if(!App.testHasSnapshot)return {sourceAt:null,items:[]};
  const items = q.toLowerCase().includes("iphone")?[{
    model:"iPhone 17 Pro",memory:"256GB",variant:"eSIM",color:"Синий",ourPrice:140000,
    offers:[
      {shop:"Устаревший",price:50000,checkedAt:old,eligible:true,inStock:true},
      {shop:"Нет товара",price:90000,checkedAt:now,eligible:true,inStock:false},
      {shop:"Не подтверждено",price:95000,checkedAt:now,eligible:false,inStock:true},
      {shop:"<Магазин>",price:130000,checkedAt:now,eligible:true,inStock:true}
    ]
  }]:[];
  return {sourceAt:now,failedSources:1,items,more:false};
},invoke:async name=>{
  if(name!=="market-refresh")throw new Error("Unexpected function: "+name);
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
        for width in (360,390,1440):
            for role in ("seller","manager"):
                quick_prices(browser,width,role)
        for width in (320, 390, 1440):
            context = browser.new_context(viewport={"width": width, "height": 850}, service_workers="block")
            context.route("**/*", route_fixture)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(ORIGIN + "/?ws=pos#pos")
            matches = page.evaluate("""() => {
                const cache = App.marketCatalog, saved = cache.indexed;
                const item = {model:"Samsung Galaxy A17",memory:"256GB",offers:[]};
                try {
                    cache.indexed = [{item, ...App.extractPriceSpec(item)}];
                    return ["iPad mini (A17 Pro) 256Gb Wi-Fi + Cellular Blue",
                            "Apple iPad (A16) 256GB", "Айпад A17 256GB",
                            "Samsung Galaxy A17 256GB", "A17 256GB", "iPhone 15 Pro A17 256GB"]
                        .map(name => [App.extractPriceSpec(name).modelKey, !!App.matchMarketForProduct({name})]);
                } finally { cache.indexed = saved; }
            }""")
            assert matches == [["", False]] * 3 + [["galaxy a17", True]] * 2 + [["iphone 15 pro", False]], matches
            advice = page.evaluate("""() => {
                const cache=App.marketCatalog, saved=cache.indexed, checkedAt=new Date().toISOString();
                try {
                    const item={model:"Samsung Galaxy A17",memory:"256GB",offers:[
                        {shop:"iPhoriya",price:8000,inStock:false,eligible:true,checkedAt},
                        {shop:"Hi Store",price:9485.25,inStock:true,eligible:true,checkedAt}
                    ]};
                    cache.indexed=[{item,...App.extractPriceSpec(item)}];
                    const m=App.matchMarketForProduct({name:"Samsung Galaxy A17 256GB",price:10490,cost:9485.31});
                    return [App.priceReference(m)?.shop,m.advice.equalPrice,m.advice.diff,m.advice.belowCostEqual];
                } finally { cache.indexed=saved; }
            }""")
            assert advice == ["Hi Store",9485.25,1004.75,True], advice
            ram = page.evaluate("""() => {
                const cache=App.marketCatalog, saved=cache.indexed, checkedAt=new Date().toISOString();
                try {
                    cache.indexed=[8,12].map((ram,idx)=>{
                        const item={model:"Samsung Galaxy A57",memory:"256GB",variant:ram+" ГБ ОЗУ",color:"Black",
                          offers:[{shop:"Hi Store",price:ram===8?35000:39000,inStock:true,eligible:true,checkedAt}]};
                        return {item,idx,...App.extractPriceSpec({...item,name:item.variant})};
                    });
                    const m=App.matchMarketForProduct({name:"Samsung Galaxy A57 12/256Gb Black"});
                    const ambiguous=App.matchMarketForProduct({name:"Samsung Galaxy A57 256Gb Black"});
                    return [m.item.variant,m.advice.refPrice,App.extractPriceSpec("Samsung Galaxy Z TriFold 16/1Tb").modelKey,ambiguous];
                } finally { cache.indexed=saved; }
            }""")
            assert ram == ["12 ГБ ОЗУ",39000,"galaxy z trifold",None], ram
            draft = page.locator("#posTotal")
            expected_total = '200,00' if width <= 760 else re.compile(r'200\s*₽')
            if width <= 760:
                page.evaluate("App.ACT.mpMode('all')")
            else:
                page.select_option('#tMode','all')
            quick = page.locator("#plist")
            expect(quick.get_by_role("button", name=re.compile("Перенос данных"))).to_have_count(1)
            expect(quick.locator('[data-id="blank-quick"]')).to_have_count(0)
            page.locator("[data-act=menu]:visible").click()
            page.locator("[data-act=posQuote]").click()
            quote = page.get_by_role("searchbox", name="Модель, артикул или IMEI")
            result = page.locator("#posQuoteResults")
            quote.fill("18 Pro 256 Glacier")
            expect(result).to_contain_text("Dual eSIM")
            expect(result).to_contain_text("SIM + eSIM")
            expect(result).to_contain_text("Цены различаются. Введите IMEI экземпляра")
            expect(result).to_contain_text(re.compile(r"129\s990"))
            quote.fill("123456789012345")
            expect(result).to_contain_text(re.compile(r"124\s990"))
            expect(result).to_contain_text("Этот экземпляр в наличии")
            expect(result).not_to_contain_text("SIM + eSIM")
            assert page.get_by_role("dialog").evaluate("e => e.scrollWidth <= e.clientWidth + 1")
            if width == 390 and os.environ.get("ICASE_QUOTE_SCREENSHOT"):
                page.get_by_role("dialog").screenshot(path=os.environ["ICASE_QUOTE_SCREENSHOT"])
            quote.fill("323456789012345")
            expect(result).to_contain_text("Экземпляр не на складе этой точки")
            expect(result).not_to_contain_text(re.compile(r"100\s000"))
            quote.fill("423456789012345")
            expect(result).to_contain_text("Экземпляр недоступен к продаже")
            page.evaluate("App.byId('products','glacier').stock.wh=2")
            quote.fill("123456789012345")
            expect(result).to_contain_text("Остаток по экземплярам требует сверки")
            expect(result).not_to_contain_text(re.compile(r"124\s990"))
            page.evaluate("App.byId('products','glacier').stock.wh=3")
            quote.fill("BLACK-E")
            expect(result).to_contain_text("Остаток по экземплярам требует сверки")
            expect(result).not_to_contain_text(re.compile(r"11[12]\s990"))
            quote.fill("623456789012345")
            expect(result).to_contain_text("Остаток по экземплярам требует сверки")
            expect(result).not_to_contain_text(re.compile(r"112\s990"))
            page.evaluate("App.posCatalogueReady=()=>false")
            quote.fill("GLACIER-S")
            expect(result).to_contain_text("Каталог не подтверждён")
            expect(result).not_to_contain_text(re.compile(r"129\s990"))
            page.evaluate("delete App.posCatalogueReady")
            quote.press("Escape")
            expect(page.get_by_role("dialog")).to_be_hidden()
            expect(draft).to_have_text(expected_total)
            expect(page.locator("#top-acts").get_by_role("button", name="Цены конкурентов")).to_have_count(0)
            assert not page.locator('#navlist a[href="#market"]').count()
            page.evaluate("App.changeWorkspace('crm','market')")
            expect(page.get_by_role("heading", name="Цены конкурентов")).to_be_visible()
            expect(page.get_by_role("dialog")).to_be_hidden()
            status = page.locator("#marketPriceStatus")
            expect(status).to_contain_text("Цены ещё не собраны")
            page.get_by_text("Источники цен", exact=True).click()
            expect(page.locator(".market-sources")).to_contain_text("iPhoriya")
            expect(page.get_by_role("button", name="Обновить цены")).to_have_count(0)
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
            expect(summary).to_contain_text("в наличии у 1 маг.")
            page.locator("#marketSources summary").click()
            assert summary.bounding_box()["y"] < 550
            page.locator("#marketFilters summary").click()
            expect(page.locator("#marketSort")).to_be_visible()
            page.locator("#marketFilters summary").click()
            summary.click()
            expect(page.locator(".market-offers .pill.warn").first).to_be_visible()
            expect(page.locator(".market-ours")).to_contain_text(re.compile(r"10\s000.*дороже"))
            assert page.locator("#main").evaluate("e => e.scrollWidth <= e.clientWidth+1")
            page.evaluate("App.changeWorkspace('pos','pos')")
            expect(draft).to_have_text(expected_total)
            if width == 1440:
                page.evaluate("App.me.role='manager'; App.render()")
                page.evaluate("App.changeWorkspace('crm','market')")
                expect(page.locator('#top-acts a[href$="#pricing"], .market-page a[href$="#pricing"]')).to_have_count(1)
                if not page.locator("#marketRefresh").is_visible():
                    page.get_by_text("Источники цен", exact=True).click()
                page.get_by_role("button", name="Обновить цены").click()
                expect(page.locator("#marketRefreshStatus")).to_have_text("Обновлено источников — 3. Не обновилось — 1.")
            assert not errors, errors
            context.close()
            print(f"{width}px: prices, stale offers, exact currency and intact checkout OK", flush=True)
        browser.close()


def quick_prices(browser,width,role):
    c=browser.new_context(viewport={'width':width,'height':850},service_workers='block')
    c.route('**/*',route_fixture)
    p=c.new_page()
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(ORIGIN+'/?ws=pos#pos')
    p.evaluate("""role=>{
     App.me.role=role;
     const now=Date.now(),iso=d=>new Date(now+d).toISOString();
     const offer={shop:"Обычная розница",price:130000,inStock:true,eligible:true,checkedAt:iso(0)};
     const one={model:"iPhone 16 Pro",memory:"256GB",color:"Black",variant:"sim+esim",ourPrice:140000,offers:[{...offer,price:85000,eligible:false,shop:"Только с комплектом"},offer]};
     const two={...one,ourPrice:null,variant:"esim",offers:[{...offer,price:85000,eligible:false,shop:"Только с комплектом"}]};
     App.S.suppliers=[{id:'s',name:'Тест'}];
     App.S.sprices=[{id:'a',supplierId:'s',name:'iPhone 16 Pro 256GB Black SIM + eSIM',price:105000,stock:'есть',publishedAt:iso(-3600000),validUntil:iso(3600000),updatedAt:iso(0)}];
     window.queries=[];
     App.api.rpc=async(name,{p_query:q})=>{
      if(name==='market_collect_status')return {sources:[]};
      if(name!=='market_prices_search')throw Error(name);
      queries.push(q);
      if(q==='fault')throw Error('fixture');
      if(!q)return {sourceAt:iso(0),items:[]};
      await new Promise(r=>window.finish=r);
      return {sourceAt:iso(0),items:[one,two],totalVariants:2}
     };
     App.changeWorkspace('crm','market');
    }""",role)
    q=p.locator('#marketPriceQuery')
    q.wait_for()
    p.wait_for_selector('#marketPriceResults[aria-busy=false]',state='attached')
    q.fill('16 Pro')
    q.press('Enter')
    p.wait_for_function('!!window.finish')
    p.locator('#marketSources summary').click()
    expect(p.locator('#marketKpis .tile')).to_have_count(0)
    p.locator('#marketSources summary').click()
    p.evaluate("finish()")
    rows=p.locator('.market-card summary')
    expect(rows).to_have_count(2)
    first=rows.first.inner_text().replace('\xa0',' ')
    assert all(x in first for x in ['256GB','SIM + eSIM','Black','140 000','130 000','Обычная розница']),first
    assert '85 000' not in first and 'комплект' not in first
    assert 'Цена iCase не указана' in rows.last.inner_text()
    assert 'Нет подтверждённой цены' in rows.last.inner_text()
    if role=='seller':
        assert not p.locator('.market-buy-summary,.market-intel-grid').count()
        assert '105 000' not in p.locator('#marketPriceResults').text_content().replace('\xa0',' ')
    else:
        assert 'Закупка не подтверждена' in rows.last.inner_text()
        if p.evaluate("typeof App.quoteTime==='function'"):
            assert '105 000' in first and 'до ' in first and 'МСК' in first,first
        else:
            assert 'Закупка не подтверждена' in first and '105 000' not in first,first
    assert p.evaluate("queries.filter(q=>q==='16 Pro').length===1")
    assert p.locator('#main').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    p.locator('#marketFilters summary').click()
    p.locator('[data-mfilter=confirmed]').click()
    expect(rows).to_have_count(1)
    q.fill('16 Pro 256')
    q.press('Enter')
    p.wait_for_function("queries.includes('16 Pro 256')")
    p.evaluate("finish()")
    expect(rows).to_have_count(1)
    expect(p.locator('[data-mfilter=confirmed]')).to_have_class(re.compile(r'\bon\b'))
    q.fill('fault')
    q.press('Enter')
    expect(p.locator('#marketPriceStatus')).to_contain_text('Не удалось загрузить цены')
    expect(p.locator('#marketKpis .tile')).to_have_count(0)
    expect(rows).to_have_count(0)
    assert not errors,errors
    c.close()
    print(width,role,'PASS short search, variant, price visibility, loading and filter',flush=True)


if __name__ == "__main__":
    main()

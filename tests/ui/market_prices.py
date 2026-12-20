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
    scripts = {"js/core.js", "js/ui.js", "js/workspace.js", "js/pos-cart.js", "js/pos.js", "js/till.js", "js/market-prices.js", "js/serial.js", "js/stock.js", "js/suppliers.js"}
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
    # Expose the actual private calculation functions only in this isolated browser fixture.
    hooks = {"stock.js": "analysis:buildPriceAnalysisRows, preview:calcBulkRowPrice, card:renderProductPriceIntel",
             "market-prices.js": "purchase:resolveSuppliers"}
    if path.name in hooks:
        source, end, tail = path.read_text().rpartition("})();")
        assert end
        hook = "Object.assign(window.pricingTest ||= {}, {" + hooks[path.name] + "});"
        return route.fulfill(body=source+"\n"+hook+"\n"+end+tail, content_type=MIME[path.suffix])
    return route.fulfill(path=path, content_type=MIME[path.suffix])


def supplier_regression(page):
    result = page.evaluate("""() => {
        const {analysis,preview,card,purchase}=window.pricingTest;
        const name="iPhone 16 Pro 256GB Black SIM + eSIM";
        const p={id:"phone",name,sku:"model",price:125000,cost:0,stock:{wh:1}};
        const iso=delta=>new Date(Date.now()+delta).toISOString();
        const offer={shop:"Hi Store",price:100000,eligible:true,inStock:true,checkedAt:iso(-1000)};
        const item={model:"iPhone 16 Pro",memory:"256GB",color:"Black",variant:"sim+esim",offers:[offer]};
        App.me.role="manager";
        App.S.products=[p];
        App.S.suppliers=[{id:"supplier",name:"Тест",priceUpdatedAt:iso(-100)}];
        App.marketCatalog.indexed=[{item,idx:0,...App.extractPriceSpec(p)}];
        const valid={id:"ok",productId:p.id,name,price:105000,supplierId:"supplier",stock:"есть",
                     publishedAt:iso(-3600000),validUntil:iso(3600000),updatedAt:iso(-1000)};
        const stale={...valid,id:"old",price:85000,validUntil:iso(-2000),updatedAt:iso(-100)};
        const mismatch={...valid,id:"sim",price:86000,name:name.replace("SIM + eSIM","Dual eSIM")};
        const snapshot=rows=>{
            App.S.sprices=rows;
            const row=analysis()[0], block=purchase(item,{productIds:[p.id]});
            if(block?.bestSup&&!block.bestSup.exactColor)throw Error("incorrect supplier color label");
            const html=card(p,true,true);
            const cardCost=html.match(/data-act="pSetCost" data-id="([0-9.]+)"/);
            const plan=preview(p,{priceMode:"sup_rub",priceVal:1000,floorCost:true});
            return [row.bestSup?.price??null,cardCost?Number(cardCost[1]):null,
                    plan.changed?plan.price:null,block?.bestSup?.price??null];
        };
        const earlier={...valid,sku:"qa",price:85000,publishedAt:iso(-7200000),updatedAt:iso(-1)};
        const revised={...valid,sku:"qa"};
        const appended=snapshot([earlier,revised,{...mismatch,sku:"qa",publishedAt:iso(-1000)}]);
        const sold=snapshot([earlier,{...revised,stock:"0"}]);
        const withdrawn=snapshot([earlier,{...revised,price:0,stock:"0"}]);
        const initial=snapshot([stale,mismatch,valid]);
        const updated=snapshot([stale,mismatch,{...valid,price:107000.49}]);
        const missing=snapshot([stale,mismatch,{...valid,publishedAt:null,validUntil:null}]);
        const market=()=>preview(p,{priceMode:"market_delta",priceVal:0,floorCost:true});
        const unknown=market().changed;
        p.cost=105000;
        const floor=market().price;
        offer.eligible=false;
        return [initial,updated,missing,unknown,floor,market().changed,appended,sold,withdrawn];
    }""")
    assert result == [[105000,105000,106000,105000], [107000.49,107000.49,108000.49,107000.49],
                      [None]*4, False,105000,False,[105000,105000,106000,105000],[None]*4,[None]*4], result


def import_window(page):
    # Exercise the real DB row mapper without connecting to Supabase.
    mapper = (ROOT / "js/db.js").read_text().split("const M={", 1)[1].split("\n};", 1)[0]
    page.evaluate("() => {const num=App.num; window.mapQuote=({" + mapper + "}).sprices}")
    page.evaluate("""() => {
      App.me.role="manager";
      App.S.suppliers=[{id:"qa",name:"QA"}];
      App.api.rpc=async(_,args)=>{window.imported=args.p_rows;return 1};
      App.api.audit=App.reload=App.render=()=>{};
      App.ACT.spImport("qa");
    }""")
    page.locator("#spPaste").fill("Название;Цена;Наличие;Опубликовано;Действует до\n"
                                  "iPhone 16 Pro 256GB Black SIM + eSIM;105000;есть;2026-02-01T11:00:00+03:00;2026-02-01T18:00:00+03:00")
    page.evaluate("window.messages=[];App.toast=msg=>messages.push(msg)")
    paste = page.locator("#spPaste")
    correct = paste.input_value()
    for invalid in (correct.replace("+03:00", ""), correct.replace("02-01", "02-30"),
                    correct.replace("18:00", "10:00")):
        paste.fill(invalid)
        page.locator('[data-act="spLoad"]').click(timeout=3000)
        assert page.evaluate("!window.imported && messages.pop().includes('часовой пояс')")
    paste.fill(correct)
    page.locator('[data-act="spLoad"]').click(timeout=3000)
    row = page.evaluate("window.imported[0]")
    assert row.get("published_at") == "2026-02-01T11:00:00+03:00" and row.get("valid_until") == "2026-02-01T18:00:00+03:00", row

    assert page.evaluate("""row=>{
      const mapped=mapQuote({...row,id:1,supplier_id:"qa",updated_at:"2026-02-01T18:30:00+03:00"});
      const at=time=>App.pricingOffersFor({name:row.name},[mapped],Date.parse(time)).length;
      return [at("2026-02-01T07:59:59Z"),at("2026-02-01T08:00:00Z"),at("2026-02-01T14:59:59Z"),at("2026-02-01T15:00:00Z")];
    }""",row) == [0,1,1,0]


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
            supplier_regression(page)
            import_window(page)
            page.reload()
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
            supplier_checks = page.evaluate("""() => {
                const cache=App.marketCatalog, saved=cache.indexed;
                try {
                    const name="iPhone 16 Pro 256GB Black SIM + eSIM",p={id:"p",sku:"phone",name,price:125000};
                    const checkedAt=new Date(Date.now()-1000).toISOString();
                    const item={model:"iPhone 16 Pro",memory:"256GB",color:"Black",variant:"sim+esim",offers:[{shop:"Hi Store",price:100000,inStock:true,eligible:true,checkedAt}]};
                    cache.indexed=[{item,idx:0,...App.extractPriceSpec(p)}];
                    const good={id:"ok",supplierId:"s",price:105000.49,updatedAt:checkedAt,
                                publishedAt:checkedAt,validUntil:new Date(Date.now()+3600000).toISOString(),stock:"3 шт.",name};
                    const cases={
                        expiredReimport:{updatedAt:checkedAt,validUntil:checkedAt},
                        future:{publishedAt:new Date(Date.now()+60000).toISOString()},
                        undated:{publishedAt:""},
                        noExpiry:{validUntil:""},
                        importOnly:{publishedAt:null,validUntil:null},
                        invalidDay:{publishedAt:"2026-02-30T11:00:00+03:00"},
                        noOffset:{publishedAt:checkedAt.slice(0,-1)},
                        zero:{stock:"0"},
                        sold:{stock:"Нет в наличии"},
                        unknown:{stock:""},
                        wrongModel:{name:name.replace("16","15")},
                        memory:{name:name.replace("256","128")},
                        color:{name:name.replace("Black","White")},
                        sim:{name:name.replace("SIM + eSIM","Dual eSIM")},
                        missingSim:{name:name.replace("SIM + eSIM","")},
                        missingColor:{name:name.replace("Black","")},
                        noSupplier:{supplierId:""},
                        subKopeck:{price:0.001},
                        tooLarge:{price:1e26},
                        onOrder:{stock:"Под заказ"},
                        accessory:{name:"Чехол "+name},
                        noPrice:{price:0}
                    };
                    const quote={...good,publishedAt:"2026-02-01T11:00:00+03:00",validUntil:"2026-02-01T18:00:00+03:00"};
                    const boundary=Date.parse("2026-02-01T15:00:00Z");
                    const validAt=now=>App.pricingOffersFor(p,[quote],now).length;
                    if(validAt(boundary-1)!==1||validAt(boundary)!==0)throw Error("quote expiry");
                    const adviceFor=cost=>App.matchMarketForProduct({...p,cost},{supplierOffers:[]}).advice;
                    if(adviceFor(0).allowedPrices.length||adviceFor(105000).allowedPrices.length)
                        throw Error("unverified or below-cost suggestion");
                    if(!adviceFor(100000).allowedPrices.includes(100000)||adviceFor(100000).allowedPrices.includes(99500))
                        throw Error("floor boundary");
                    const offer=item.offers[0];
                    for(const eligible of [false,undefined]){
                        offer.eligible=eligible;
                        if(adviceFor(90000))throw Error("conditional market price");
                    }
                    offer.eligible=true;
                    return Object.entries(cases).map(([key,patch])=>{
                        const bad={...good,id:"bad",productId:p.id,price:85000,...patch};
                        const offers=[bad,good];
                        const advice=App.matchMarketForProduct(p,{supplierOffers:offers}).advice;
                        return [key,App.pricingOffersFor(p,offers).map(o=>o.id),
                                advice.belowCostEqual,App.pricingOffersFor(p,[bad]).length];
                    });
                } finally { cache.indexed=saved; }
            }""")
            for key, ids, below_cost, invalid_count in supplier_checks:
                assert (ids, below_cost, invalid_count) == (["ok"], True, 0), key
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


if __name__ == "__main__":
    main()

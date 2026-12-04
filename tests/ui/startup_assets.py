"""Проверка оболочки, собранной для выкладки, в Chromium."""
import asyncio
from collections import Counter
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from threading import Thread
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect


ROOT = Path(__file__).resolve().parents[2]
VERSION = "ci-cashier-assets"
SCRIPTS = re.compile(r'<script (?:src|data-src)="(js/[^"]+)"></script>')
MOCK_DB = """
window.supabase={createClient(){
  const params=new URLSearchParams(location.search);
  const active={user:{id:'owner'}};
  let session=params.has("signedOut")?null:active;
  let authListener;
  let contextReads=0, productReads=0, stockReads=0, shiftReads=0;
  window.cashierReads=[];
  const point='69cd3890-5578-4228-bde5-6428708b4f48';
  const data={
    staff:{id:'owner',role:'owner',point_id:point,full_name:'Владелец'},
    settings:[{require_shift:true}],
    points:[{id:point,name:'Точка',is_active:true,cash_wh:'wh',service_wh:'wh'}],
    warehouses:[{id:'wh',name:'Склад',is_active:true,point_id:point}],
    products:[{id:'product',name:'Чехол для кассы',price:500,category_id:'case',barcode:'100101'}],
    stock:[{product_id:'product',warehouse_id:'wh',qty:2}],
    units:[{id:'unit',product_id:'product',warehouse_id:'wh',status:'in_stock',imei:'123456789012347'}],
    categories:[{id:'case',name:'Чехлы'}],
    customers:[{id:'client',name:'Клиент для теста',phone:'9000000000'}],
    tasks:[{id:'task',title:'Контрольный звонок',status:'open',customer_id:'client'}]
  };
  if(params.has("exactUnits")){
    data.warehouses.push({id:'remote',name:'Склад на Ленина',is_active:true,point_id:'other-point'});
    data.products.push({id:'phone',name:'iPhone тестовая модель',price:30000,category_id:'phone',barcode:'500505',track_serial:true});
    data.stock.push({product_id:'phone',warehouse_id:'wh',qty:1},{product_id:'phone',warehouse_id:'remote',qty:1});
    for(const [id,warehouse_id,status,imei,price] of [
      ['local','wh','in_stock','111111111111119',31000],['remote','remote','in_stock','222222222222228',32000],
      ['reserved','wh','reserved','333333333333337',33000],['sold',null,'sold','444444444444446',34000]
    ]) data.units.push({id,product_id:'phone',warehouse_id,status,imei,price,serial_no:id==='local'?'LOCAL-SERIAL-TEST':''});
  }
  window.changeStock=qty=>{data.stock=[{...data.stock[0],qty}]};
  window.changeUnitWarehouse=(id,warehouse_id)=>{data.units=data.units.map(u=>u.id===id?{...u,warehouse_id}:u)};
  window.changeImei=imei=>{data.units=[{...data.units[0],imei}]};
  const query=(name,args)=>({
    select(){return this},eq(){return this},range(){return this},order(){return this},limit(){return this},
    abortSignal(signal){this.signal=signal;return this},
    maybeSingle(){
      if(name==="staff"&&params.has("recoverPassword"))return new Promise(resolve=>{
        window.finishRecovery=()=>{
          authListener("PASSWORD_RECOVERY",active);
          resolve({error:{message:"Failed to fetch"}});
          return new Promise(requestAnimationFrame);
        };
      });
      return Promise.resolve({data:data[name]||null});
    },
    then(resolve){
      window.cashierReads.push(name);
      if(name==="api_cols"&&params.has("holdColumnMap")){
        return new Promise(release=>window.releaseColumnMap=()=>release({data:{}})).then(resolve);
      }
      if(name==="pos_startup_context"){
        if(params.has("recoverPassword"))return Promise.resolve({error:{code:"PGRST202"}}).then(resolve);
        const context={data:{employee:data.staff,points:data.points}};
        if(params.has("stallContext")&&contextReads++===0){
          return new Promise(()=>this.signal.addEventListener("abort",()=>{
            window.startupRequestAborted=true;
          },{once:true})).then(resolve);
        }
        if(params.has("holdContext"))return new Promise(release=>window.releaseContext=()=>release(context)).then(resolve);
        return Promise.resolve(context).then(resolve);
      }
      if(name==="pos_opening_search_exact"){
        const term=args.p_query.trim().toLowerCase();
        const units=data.units.filter(u=>[u.imei,u.imei2,u.serial_no].some(code=>code&&code.toLowerCase()===term));
        if(units.length>1)return Promise.resolve({data:[{ambiguous:true}]}).then(resolve);
        if(units.length===1){
          const u=units[0],p=data.products.find(p=>p.id===u.product_id);
          const warehouse=data.warehouses.find(w=>w.id===u.warehouse_id);
          return Promise.resolve({data:[{id:p.id,name:p.name,unit_id:u.id,status:u.status,
            warehouse_id:u.warehouse_id,warehouse_name:warehouse?.name??null,local:u.warehouse_id==="wh",
            price:u.price??p.price}]}).then(resolve);
        }
        const rows=data.products.filter(p=>[p.name,p.barcode].some(value=>value.toLowerCase().includes(term)))
          .map(p=>({id:p.id,name:p.name,category:p.id==="phone"?"Без категории":"Чехлы",
            qty:data.stock.find(s=>s.warehouse_id==="wh"&&s.product_id===p.id)?.qty??0,price:p.price}));
        return Promise.resolve({data:rows}).then(resolve);
      }
      if(name==="products"&&params.has("holdCatalogue")){
        if(productReads++===0)return new Promise(release=>window.releaseCatalogue=()=>release({data:data.products})).then(resolve);
        if(params.has("holdReconcile"))return new Promise(release=>window.releaseReconcile=()=>release({data:data.products})).then(resolve);
      }
      if(name==="stock"&&params.has("flakyStock")&&stockReads++===0){
        return Promise.resolve({error:{message:"Тестовая ошибка чтения склада"}}).then(resolve);
      }
      if(name==="shifts"&&params.has("flakyShifts")&&shiftReads++===0){
        return Promise.resolve({error:{message:"Тестовая ошибка чтения смен"}}).then(resolve);
      }
      if(name==="sales"&&params.has("holdSales")){
        return new Promise(release=>window.releaseSales=()=>release({data:[]})).then(resolve);
      }
      if(name==="evotor_receipts"&&new URLSearchParams(location.search).has("holdHistory")){
        return new Promise(release=>window.releaseHistory=()=>release({data:[]})).then(resolve);
      }
      return Promise.resolve({data:name==='staff'?[]:data[name]||[]}).then(resolve)
    }
  });
  return {
    auth:{getSession:async()=>({data:{session}}),onAuthStateChange(fn){authListener=fn},
      signInWithPassword:async()=>{session=active;return {error:null}}},
    from:query,rpc:query,channel:()=>({on(){return this},subscribe(){}})
  };
}};
"""


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        self.server.requests[self.path] += 1
        if self.path in self.server.fail_once:
            self.server.fail_once.remove(self.path)
            self.send_error(503)
        elif self.path in self.server.unavailable:
            self.send_error(503)
        else:
            try:
                super().do_GET()
            except (BrokenPipeError, ConnectionResetError):
                pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


def stage(directory, version, previous=None):
    for path in (ROOT / "index.html", ROOT / "sw.js", ROOT / "styles.css", *ROOT.glob("manifest*.webmanifest")):
        shutil.copyfile(path, directory / path.name)
    for name in ("js", "icons"):
        shutil.copytree(ROOT / name, directory / name, dirs_exist_ok=True)
    (directory / "js/vendor/supabase.js").write_text(MOCK_DB, encoding="utf-8")
    command = ["python3", ROOT / "deploy/bundle-web.py", directory, version]
    if previous:
        command.append(previous)
    subprocess.run(command, check=True)
    return SCRIPTS.findall((directory / "index.html").read_text(encoding="utf-8"))


async def check_cold_start(browser, origin, assets):
    runtime = "/" + urlsplit(assets[-1]).path
    for signed_out in (False, True):
        page = await browser.new_page()
        release = asyncio.Event()
        requested = asyncio.Event()

        async def hold_runtime(route):
            requested.set()
            await release.wait()
            await route.continue_()

        await page.route("**" + runtime + "?*", hold_runtime)
        await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        url = origin + "/?ws=pos" + ("&signedOut" if signed_out else "") + "#pos"
        try:
            await page.goto(url, wait_until="commit")
            if signed_out:
                await expect(page.locator("#lgPass")).to_be_visible(timeout=4500)
                assert not requested.is_set(), "Пакет рабочих экранов запрошен до входа"
                await page.locator("#lgEmail").fill("seller@example.invalid")
                await page.locator("#lgPass").fill("test-only-password")
                await page.get_by_role("button", name="Войти", exact=True).click()
            await asyncio.wait_for(requested.wait(), timeout=4)
            await page.wait_for_function("window.cashierReads?.includes('products')", timeout=4500)
            query = page.locator("#posQ")
            panel = page.locator("#pos-panel-catalog")
            await expect(query).to_be_visible(timeout=3500)
            await expect(page.locator("#pos-panel-cart")).to_have_count(0)
            await expect(page.locator("[data-act=posPay], [data-act=openShiftDlg]")).to_have_count(0)
            result = panel.get_by_text("Чехол для кассы", exact=False)
            for text in ("Чехол", "100101"):
                await query.fill(text)
                await expect(result.first).to_contain_text("в наличии: 2 шт")
            await query.press("Enter")
            await expect(query).to_have_value("100101")
            await query.fill("Чехол")
            await query.evaluate("(el) => el.setSelectionRange(2,2)")
            assert await page.evaluate("navigator.serviceWorker.getRegistration().then(reg => !reg)")
            release.set()
            await expect(page.locator("#pos-panel-cart")).to_be_visible(timeout=8000)
            await expect(query).to_have_value("Чехол")
            await expect(query).to_be_focused()
            assert await query.evaluate("(el) => el.selectionStart") == 2
            await expect(panel.locator("#posPick").get_by_role("button", name=re.compile("Чехол для кассы"))).to_be_visible()
            await page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=12000)
        finally:
            release.set()
            await page.close()


async def check_exact_unit(browser, origin):
    local, remote, reserved, sold = ("1"*14+"9", "2"*14+"8", "3"*14+"7", "4"*14+"6")
    for width in (360, 768, 1440):
        page = await browser.new_page(service_workers="block", viewport={"width":width,"height":900})
        await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        try:
            await page.goto(origin + "/?ws=pos&holdCatalogue&holdSales&exactUnits#pos", wait_until="commit")
            query, result = page.locator("#posQ"), page.locator("#posPick")
            for name in ("iPhone тестовая модель","500505"):
                await query.fill(name)
                await expect(result).to_contain_text("в наличии: 1 шт")
            for code, status, price in ((local,"На складе кассы",31),(reserved,"В резерве",33),
                                        (sold,"Продан",34),(remote,"Другой склад: Склад на Ленина",32)):
                await query.fill(code)
                await expect(result).to_contain_text(status)
                await expect(result).to_contain_text(code)
                await expect(result).to_contain_text(re.compile(rf"{price}\s?000"))
                await expect(result).not_to_contain_text("в наличии:")
                await expect(result.get_by_role("button")).to_have_count(0)
            await query.press("Enter")
            await expect(query).to_have_value(remote)
            await expect(page.locator("#pos-panel-cart")).to_have_count(0)
            if output := os.getenv("CASHIER_VISUAL_OUTPUT"):
                await page.screenshot(path=Path(output)/f"cashier-unit-other-warehouse-{width}.png", animations="disabled")
            assert await page.evaluate("window.cashierReads.includes('pos_opening_search_exact')")
            await query.evaluate("(el) => el.setSelectionRange(4,4)")
            await page.wait_for_function("typeof window.releaseCatalogue === 'function'")
            await page.evaluate("window.releaseCatalogue()")
            await page.wait_for_function("typeof window.releaseSales === 'function'")
            await page.evaluate("window.releaseSales()")
            await expect(page.locator("#pos-panel-cart")).to_have_count(1)
            await expect(query).to_be_focused()
            await expect(query).to_have_value(remote)
            assert await query.evaluate("(el) => el.selectionStart") == 4
            await expect(result).to_contain_text("Другой склад: Склад на Ленина")
            await expect(result).to_contain_text(re.compile(r"32\s?000"))
            for code, status in ((remote,"Другой склад"),(reserved,"В резерве"),(sold,"Продан")):
                await query.fill(code)
                await query.press("Enter")
                await expect(result).to_contain_text(status)
                await expect(result.get_by_role("button")).to_have_count(0)
                assert await page.evaluate("App.pos.cart.length") == 0
            # Clicking a stale row must not add the local device once it has moved.
            await query.fill(local)
            pick = result.get_by_role("button")
            await expect(pick).to_contain_text("На складе кассы")
            await page.evaluate("App.byId('units','local').whId='remote'")
            await pick.click()
            await expect(result).to_contain_text("Другой склад")
            assert await page.evaluate("App.pos.cart.length") == 0
            await page.evaluate("App.byId('units','local').whId='wh'")
            await query.fill("local-serial-test")
            await expect(pick).to_contain_text("На складе кассы")
            if output := os.getenv("CASHIER_VISUAL_OUTPUT"):
                await page.screenshot(path=Path(output)/f"cashier-unit-local-{width}.png", animations="disabled")
            if width==768:
                await pick.click()
            else:
                await query.press("Enter")
            assert await page.evaluate("App.pos.cart.map(item=>[item.unitId,item.price])") == [["local",31000]]
            print(f"{width}px exact unit: OK")
        finally:
            await page.close()


async def check_bounded_reconciliation(browser, origin):
    page = await browser.new_page(service_workers="block")
    try:
        await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await page.goto(origin + "/?ws=pos&holdCatalogue&holdReconcile&holdSales&exactUnits#pos", wait_until="commit")
        await page.wait_for_function("typeof releaseCatalogue === 'function' && cashierReads.includes('units')", timeout=4500)
        query, pick = page.locator("#posQ"), page.locator("#posPick")
        await page.evaluate("changeUnitWarehouse('local','remote')")
        await query.fill("111111111111119")
        await expect(pick).to_contain_text("Другой склад")
        await page.evaluate("releaseCatalogue()")
        await page.wait_for_function("typeof releaseReconcile === 'function' && cashierReads.filter(n=>n==='units').length===2")
        await page.evaluate("changeUnitWarehouse('remote','wh')")
        for serial in ("222222222222228", "111111111111119", "222222222222228"):
            await query.fill(serial)
            await expect(pick).to_contain_text("Загружаем каталог кассы")
            await expect(query).to_be_focused()
        assert await page.evaluate("cashierReads.filter(n=>n==='pos_opening_search_exact').length === 1")
        await expect(page.locator("#pos-panel-cart")).to_have_count(0)
        await page.evaluate("releaseReconcile()")
        await page.wait_for_function("typeof releaseSales === 'function'")
        await expect(query).to_have_value("222222222222228")
        await expect(query).to_be_focused()
        await expect(pick).to_contain_text("Другой склад")
        await expect(page.locator("#pos-panel-cart")).to_have_count(0)
        await page.evaluate("releaseSales()")
        await expect(page.locator("#pos-panel-cart")).to_be_visible()
        await expect(pick).to_contain_text("Другой склад")
        await query.press("Enter")
        assert await page.evaluate("App.pos.cart.length === 0 && cashierReads.filter(n=>n==='products').length===2")
        print("Repeated scans: one reconciliation, no add before full load or from another warehouse: OK")
    finally:
        await page.close()


async def check_browser(origin, assets, directory, server):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        await check_cold_start(browser, origin, assets)
        await check_exact_unit(browser, origin)
        await check_bounded_reconciliation(browser, origin)
        remote_search = await browser.new_page(service_workers="block")
        await remote_search.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await remote_search.goto(origin + "/?ws=pos&holdCatalogue#pos", wait_until="commit")
        await remote_search.wait_for_function(
            """typeof window.releaseCatalogue === 'function' && window.cashierReads?.includes('stock')""", timeout=4500
        )
        live_query = remote_search.locator("#posQ")
        for search in ("Чехол", "100101"):
            await live_query.fill(search, timeout=3500)
            await expect(remote_search.locator("#posPick")).to_contain_text("Чехол для кассы · Чехлы · в наличии: 2 шт")
        await live_query.fill("123456789012347")
        await expect(remote_search.locator("#posPick")).to_contain_text("На складе кассы")
        assert await remote_search.evaluate("window.cashierReads.includes('pos_opening_search_exact')")
        await expect(remote_search.locator("#pos-panel-cart")).to_have_count(0)
        await remote_search.evaluate("window.changeStock(1)")
        await live_query.fill("Чехол")
        await expect(remote_search.locator("#posPick")).to_contain_text("Чехол для кассы · Чехлы · в наличии: 1 шт")
        await remote_search.evaluate("window.releaseCatalogue()")
        await expect(remote_search.locator("#pos-panel-cart")).to_be_visible()
        await expect(live_query).to_have_value("Чехол")
        await expect(remote_search.locator("#posPick")).to_contain_text("Чехол для кассы · Чехлы · в наличии: 1 шт")
        assert await remote_search.evaluate("window.cashierReads.filter(name => name === 'stock').length === 2")
        await remote_search.close()
        changed_imei = await browser.new_page(service_workers="block")
        await changed_imei.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await changed_imei.goto(origin + "/?ws=pos&holdCatalogue#pos", wait_until="commit")
        await changed_imei.wait_for_function(
            """typeof window.releaseCatalogue === 'function' && window.cashierReads?.includes('units')""", timeout=4500
        )
        await changed_imei.evaluate("window.changeImei('123456789012348')")
        await changed_imei.locator("#posQ").fill("123456789012347")
        await expect(changed_imei.locator("#posPick")).to_have_text("Не найдено")
        await changed_imei.evaluate("window.releaseCatalogue()")
        await expect(changed_imei.locator("#pos-panel-cart")).to_be_visible()
        await expect(changed_imei.locator("#posPick")).to_have_text("Не найдено")
        await changed_imei.close()
        slow_context = await browser.new_page(service_workers="block")
        await slow_context.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await slow_context.goto(origin + "/?ws=pos&holdContext#pos", wait_until="commit")
        await slow_context.wait_for_function(
            """typeof window.releaseContext === 'function' && window.cashierReads?.includes('pos_startup_context')""", timeout=4500
        )
        assert not await slow_context.evaluate("window.cashierReads.some(name => ['points', 'products'].includes(name))")
        await expect(slow_context.locator("#posQ")).to_have_count(0)
        await slow_context.evaluate("window.releaseContext()")
        await slow_context.locator("#posQ").fill("100101")
        await expect(slow_context.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        assert not await slow_context.evaluate("window.cashierReads.includes('points')")
        await slow_context.close()
        retry_context = await browser.new_page(service_workers="block")
        await retry_context.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await retry_context.goto(origin + "/?ws=pos&stallContext#pos", wait_until="commit")
        await retry_context.locator("#posQ").fill("100101", timeout=12000)
        await expect(retry_context.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        assert await retry_context.evaluate(
            "window.startupRequestAborted && window.cashierReads.filter(name => name === 'pos_startup_context').length === 2"
        )
        await retry_context.close()
        slow_setup = await browser.new_page(service_workers="block")
        await slow_setup.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await slow_setup.goto(origin + "/?ws=pos&holdColumnMap#pos", wait_until="commit")
        await slow_setup.wait_for_function(
            """['pos_startup_context', 'api_cols', 'products', 'stock', 'units', 'warehouses', 'categories']
              .every(name => window.cashierReads?.includes(name))""", timeout=4500
        )
        await slow_setup.locator("#posQ").fill("123456789012347")
        await expect(slow_setup.locator("#posPick")).to_contain_text("На складе кассы")
        await expect(slow_setup.locator("#pos-panel-cart")).to_have_count(0)
        await slow_setup.evaluate("window.releaseColumnMap()")
        await expect(slow_setup.locator("#pos-panel-cart")).to_be_visible()
        await slow_setup.close()
        recovery = await browser.new_page(service_workers="block")
        await recovery.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await recovery.goto(origin + "/?ws=pos&recoverPassword#pos", wait_until="commit")
        await recovery.wait_for_function("typeof window.finishRecovery === 'function'")
        await recovery.evaluate("window.finishRecovery()")
        await expect(recovery.locator("#lgPass2")).to_be_visible(timeout=3000)
        await recovery.close()
        slow_data = await browser.new_page(service_workers="block")
        await slow_data.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await slow_data.goto(origin + "/?ws=pos&holdSales#pos", wait_until="commit")
        await slow_data.wait_for_function("typeof window.releaseSales === 'function'")
        await slow_data.wait_for_function("typeof App.ACT.posPay === 'function'")
        await slow_data.locator("#posQ").fill("Чехол")
        await expect(slow_data.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        await slow_data.keyboard.press("F9")
        await expect(slow_data.get_by_role("dialog")).to_have_count(0)
        await expect(slow_data.locator("#pos-panel-cart")).to_have_count(0)
        await slow_data.evaluate("window.releaseSales()")
        await expect(slow_data.locator("#pos-panel-cart")).to_be_visible()
        await slow_data.close()

        stock_error = await browser.new_page(service_workers="block")
        await stock_error.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await stock_error.goto(origin + "/?ws=pos&flakyStock&holdSales#pos", wait_until="commit")
        await expect(stock_error.get_by_text("Не удалось загрузить каталог кассы.")).to_be_visible()
        await expect(stock_error.locator("#posQ")).to_have_count(0)
        await stock_error.get_by_role("button", name="Повторить запрос").click()
        await stock_error.locator("#posQ").fill("Чехол")
        await expect(stock_error.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        await expect(stock_error.locator("#pos-panel-cart")).to_have_count(0)
        await stock_error.evaluate("window.releaseSales()")
        await expect(stock_error.locator("#pos-panel-cart")).to_be_visible()
        await stock_error.close()

        shift_error = await browser.new_page(service_workers="block")
        await shift_error.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await shift_error.goto(origin + "/?ws=pos&flakyShifts#pos", wait_until="commit")
        await shift_error.wait_for_function("window.App?.posStartup === null")
        await expect(shift_error.locator("#posQ")).to_be_visible()
        await expect(shift_error.locator("[data-act=openShiftDlg]")).to_have_count(0)
        await shift_error.evaluate('App.ACT.posAdd("product"); App.ACT.openShiftDlg()')
        assert await shift_error.evaluate("App.pos.cart.length") == 0
        await expect(shift_error.get_by_role("dialog")).to_have_count(0)
        await shift_error.get_by_role("button", name="Повторить запрос").click()
        await expect(shift_error.locator("#pos-panel-cart")).to_be_visible()
        await shift_error.close()
        page = await browser.new_page(viewport={"width":1440,"height":900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        release_font = asyncio.Event()
        font_requested = asyncio.Event()

        async def font(route):
            if "family=Onest" in route.request.url:
                font_requested.set()
                await release_font.wait()
            await route.fulfill(content_type="text/css", body="")

        await page.route("https://fonts.googleapis.com/**", font)
        try:
            await page.goto(origin + "/?ws=pos#pos", wait_until="commit")
            await asyncio.wait_for(font_requested.wait(), timeout=5)
            await expect(page.locator("#posQ")).to_be_visible(timeout=5000)
            await page.locator("#posQ").fill("Чехол")
            await expect(page.locator("#pos-panel-catalog").get_by_role("button", name=re.compile("Чехол для кассы")).first).to_be_visible()
        finally:
            release_font.set()

        await page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=12000)
        await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        paths = {"/" + path for path in assets if path.startswith("js/runtime-")}
        assert paths, assets
        page.context.set_default_timeout(8000)
        counts = {path:server.requests[path] for path in paths}
        server.unavailable.update(paths)
        config_loads = sum(count for path, count in server.requests.items() if urlsplit(path).path=="/js/config.js")
        await page.reload(wait_until="commit")
        await expect(page.locator("#posQ")).to_be_visible()
        assert all(server.requests[path]==count for path,count in counts.items()), server.requests
        assert sum(count for path, count in server.requests.items() if urlsplit(path).path=="/js/config.js") > config_loads

        await page.goto(origin + "/?ws=crm#settings", wait_until="commit")
        await expect(page.get_by_role("button", name="Точки и склады", exact=True)).to_be_visible()

        next_dir = directory.with_name("next")
        next_dir.mkdir()
        next_assets = stage(next_dir, VERSION + "-next", previous=directory)
        for path in paths:
            file = urlsplit(path).path.lstrip("/")
            assert (next_dir / file).is_file(), f"Исчез файл предыдущей версии: {file}"
            assert (next_dir / file).read_bytes() == (directory / file).read_bytes()
        directory.rename(directory.with_name("previous"))
        next_dir.rename(directory)
        await page.goto(origin + "/?ws=pos#pos", wait_until="commit")
        await expect(page.locator("#pos-panel-cart")).to_be_visible()
        for path in next_assets:
            if path.startswith("js/runtime-"):
                assert server.requests["/" + path] >= 1, server.requests
        assert not errors, errors

        printing_vendor = next(src for src in next_assets if src.startswith("js/vendor/qrcode.js?"))
        for number, src in enumerate((next_assets[-1], printing_vendor)):
            server.fail_once.add("/" + src)
            retry = await browser.new_page(service_workers="block", viewport={"width":1440,"height":900})
            await retry.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
            retry_path = f"/?ws=pos&test=shell-retry-{number}"
            await retry.goto(origin + retry_path + "#pos", wait_until="commit")
            await expect(retry.locator("#pos-panel-cart")).to_be_visible(timeout=10000)
            assert server.requests[retry_path] == 2, server.requests
            await retry.close()

        await page.goto(origin + "/?ws=pos&holdHistory#pos", wait_until="commit")
        await expect(page.locator("#posQ")).to_be_visible(timeout=4500)
        await page.locator("#plist").get_by_role("button",name=re.compile("Чехол для кассы")).click()
        draft = page.locator("#pos-panel-cart").get_by_text("Чехол для кассы",exact=True)
        await expect(draft).to_be_visible()
        await page.get_by_role("link",name="Продажи",exact=True).click()
        await expect(page.get_by_text("Загружаем данные раздела…",exact=True)).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await expect(page.get_by_text("Загружаем данные раздела…",exact=True)).to_have_count(0)
        await expect(page.get_by_role("heading",name="Продажи",exact=True)).to_be_visible()
        await page.get_by_role("link",name="Касса",exact=True).click()
        await expect(draft).to_be_visible()

        await page.goto(origin + "/?ws=pos&holdHistory&check=client#pos", wait_until="commit")
        await expect(page.locator("#posQ")).to_be_visible()
        await page.locator("#posPhone").fill("9000000000")
        await page.get_by_role("button",name="Карточка клиента",exact=True).click()
        dialog = page.get_by_role("dialog")
        await expect(dialog.get_by_text("Загружаем напоминания…",exact=True)).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await expect(dialog.get_by_text("Контрольный звонок",exact=True)).to_be_visible()

        await page.goto(origin + "/?ws=pos&holdHistory&check=search#pos", wait_until="commit")
        await expect(page.locator("#pos-panel-cart")).to_be_visible()
        query = page.locator("#posQ")
        await query.fill("Чехол")
        await query.evaluate("(el) => { el.dataset.beforeBackground='yes'; el.setSelectionRange(2,2); }")
        await expect(page.locator("#posPick")).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await page.wait_for_function("App.posStartup === null")
        await expect(query).not_to_have_attribute("data-before-background","yes")
        await expect(query).to_be_focused()
        await expect(query).to_have_value("Чехол")
        assert await query.evaluate("(el) => el.selectionStart") == 2
        await expect(page.locator("#posPick")).to_be_visible()
        await browser.close()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp) / "site"
        directory.mkdir()
        scripts = stage(directory, VERSION)
        assert 0 < len(scripts) <= 12, f"Стартовых скриптов: {len(scripts)}"
        html = (directory / "index.html").read_text(encoding="utf-8")
        assert len(re.findall(r'<script src="js/', html)) == 3
        assert all(f"?v={VERSION}" in src for src in scripts), scripts
        with ThreadingHTTPServer(("127.0.0.1",0), partial(Handler, directory=directory)) as server:
            server.requests = Counter()
            server.unavailable = set()
            server.fail_once = set()
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                asyncio.run(check_browser(f"http://localhost:{server.server_port}", scripts, directory, server))
            finally:
                server.shutdown()
    print(f"Касса и настройки открылись с {len(scripts)} скриптами. Проверены кэш и новая версия.")

if __name__ == "__main__":
    main()

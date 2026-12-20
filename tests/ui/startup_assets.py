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
from threading import Event, Thread
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect


ROOT = Path(__file__).resolve().parents[2]
VERSION = "ci-cashier-assets"
SCRIPTS = re.compile(r'<script (?:src|data-src)="(js/[^"]+)"></script>')
MOCK_DB = """
window.supabase={createClient(){
  const params=new URLSearchParams(location.search);
  const active={user:{id:params.has("otherOperator")?"other":"owner"},expires_at:params.has("expired")?1:Math.floor(Date.now()/1000)+3600};
  let session=params.has("signedOut")?null:active;
  let authListener;
  let contextReads=0, productReads=0, stockReads=0, shiftReads=0;
  window.cashierReads=[];
  const point='69cd3890-5578-4228-bde5-6428708b4f48';
  const data={
    staff:{id:'owner',role:params.has('seller')?'seller':'owner',point_id:point,full_name:'Владелец'},
    settings:[{require_shift:true}],
    shifts:(params.has("holdSales")||params.has("openShift"))?[{id:"shift",point_id:point,status:"open",num:"1",opened_at:new Date().toISOString()}]:[],
    points:[{id:point,name:'Точка',single_shop:params.has('singleShop'),is_active:true,cash_wh:'wh',service_wh:'svc'}],
    warehouses:[{id:'wh',name:'Склад',is_active:true,point_id:point},{id:'svc',name:'Сервис',is_active:true,point_id:point}],
    products:[{id:'product',name:'Чехол для кассы',price:500,category_id:'case',barcode:'100101'}],
    stock:[{product_id:'product',warehouse_id:'wh',qty:2}],
    units:[{id:'unit',product_id:'product',warehouse_id:'wh',status:'in_stock',imei:'123456789012347'}],
    categories:[{id:'case',name:'Чехлы'}],
    customers:[{id:'client',name:'Клиент для теста',phone:'9000000000'}],
    tasks:[{id:'task',title:'Контрольный звонок',status:'open',customer_id:'client'}]
  };
  if(params.has("lateReply"))data.services=[{id:"qa",name:"Наклейка стекла",price:990}];
  if(params.has('shopPart')){
    data.warehouses.push({id:'web',name:'Резерв',kind:'Резерв',is_active:true,point_id:point});
    data.products.push({id:'part',name:'Дисплей',price:1200,barcode:'56781234'});
    data.stock.push({warehouse_id:'svc',product_id:'part',qty:2});
  }
  if(params.has("disabledStaff"))data.staff.is_active=false;
  if(params.has("serialized"))data.products[0].track_serial=true;
  if(params.has('reservedStock')){
    data.preorders=[{id:'private-order',product_id:'product',status:'arrived',customer_id:'private-customer'}];
    data.products.push({id:'phone',name:'Телефон',price:500,track_serial:true,model:'iPhone 16 Pro',memory:'256 GB'});
    data.stock.push({product_id:'phone',warehouse_id:'wh',qty:2});
    data.units.push({id:'taken',product_id:'phone',warehouse_id:'wh',status:'reserved',serial_no:'TEST-TAKEN'},
      {id:'free',product_id:'phone',warehouse_id:'wh',status:'in_stock',serial_no:'TEST-FREE',battery_health:93});
  }
  window.endShift=()=>{data.shifts=[]};
  window.changeStock=qty=>{data.stock=[{...data.stock[0],qty}]};
  window.changeHolds=qty=>{data.retail_holds=qty?[{product_id:'product',qty}]:[]};
  window.changeImei=imei=>{data.units=[{...data.units[0],imei}]};
  const query=(name,args)=>({
    insert(row){if(name!=='audit_log')throw Error(name);(window.audit??=[]).push(row);return Promise.resolve({data:null,error:null})},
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
      if(name==='retail_holds'&&window.holdsError)
        return Promise.resolve({error:{message:window.holdsError}}).then(resolve);
      if(params.has("restart")&&!navigator.onLine)
        return Promise.resolve({error:{message:"Failed to fetch"},status:0}).then(resolve);
      if(name==="sync_pos_sale"){
        (window.syncCalls??=[]).push(args);
        if(params.has("lateReply")){
          if(window.syncCalls.length===1)
            return new Promise(done=>{window.failOldRequest=()=>done({error:{message:"Failed to fetch"},status:0})}).then(resolve);
          data.stock[0].qty=1;
          return Promise.resolve({data:"a1234567-abcd-4123-a234-123456789abc"}).then(resolve);
        }
        if(params.has("restart")&&args.p_request!==window.alreadySold)data.stock[0].qty-=args.p.p_items[0].qty;
        if(window.syncCalls.length===2&&!window.allowSync)
          return Promise.resolve({error:{code:"23514",message:"Смена уже закрыта"},status:400}).then(resolve);
        return Promise.resolve({data:"a1234567-abcd-4123-a234-123456789abc"}).then(resolve);
      }
      if(name==="api_cols"&&params.has("holdColumnMap")){
        return new Promise(release=>window.releaseColumnMap=()=>release({data:{}})).then(resolve);
      }
      if(name==="pos_startup_context"){
        if(params.has("deniedContext"))return Promise.resolve({status:403,error:{message:"Forbidden"}}).then(resolve);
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
      if(name==="pos_opening_search"){
        const p=data.products[0];
        const matched=[p.name,p.barcode,data.units[0].imei].some(value=>value.toLowerCase().includes(args.p_query.toLowerCase()));
        const rows=matched?[{id:p.id,name:p.name,category:"Чехлы",qty:data.stock[0].qty,price:p.price}]:[];
        return Promise.resolve({data:rows}).then(resolve);
      }
      if(name==="products"&&params.has("holdCatalogue")&&productReads++===0){
        return new Promise(release=>window.releaseCatalogue=()=>release({data:data.products})).then(resolve);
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
    auth:{getSession:async()=>{
      if(params.has("lateIdentity"))await new Promise(resolve=>window.releaseIdentity=resolve);
      return {data:{session}};
    },onAuthStateChange(fn){authListener=fn;window.emitOperator=id=>fn("SIGNED_IN",{user:{id}});window.emitLogout=()=>fn("SIGNED_OUT",null)},
      signInWithPassword:async()=>{session=active;return {error:null}}},
    from:query,rpc:query,channel:()=>({on(event,filter,fn){if(event==='postgres_changes')window.emitChange=fn;return this},subscribe(fn){window.emitSyncStatus=fn}})
  };
}};
"""


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        self.server.requests[self.path] += 1
        fault = getattr(self.server, "shell_fault", None)
        if fault and fault[1] == "next-release" and self.path.startswith("/?"):
            html = Path(self.translate_path("/index.html")).read_text(encoding="utf-8")
            html = html.replace("js/config.js?v=", "js/config.js?v=next-")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(html.encode())
            return
        if fault and urlsplit(self.path).path == fault[0]:
            _, mode, release = fault
            self.server.shell_hit = True
            if mode in ("partial", "next-release"):
                self.send_response(200)
                self.send_header("Content-Type", "text/html" if self.path.startswith("/?") else "application/javascript")
                self.send_header("Content-Length", "2000")
                self.end_headers()
                self.wfile.write(b" ")
                self.wfile.flush()
                release.wait(10)
            elif mode == "portal":
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(b"<html>Wi-Fi login</html>")
            else:
                self.send_error(503)
            return
        if self.path in self.server.unavailable:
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


async def wait_for_copy(page, timeout=15000):
    await page.wait_for_function("window.App?.posCache?.label().includes('Доступна без сети')", timeout=timeout)
    await expect(page.locator('#registerCache')).to_be_hidden()


async def mobile_search(page):
    await page.locator('.mp-tabs [data-id=search]').click(timeout=10000)
    await expect(page.locator('#posQ')).to_be_visible()


async def check_pin(playwright, origin):
    url = origin + "/?ws=pos&openShift&restart"
    with tempfile.TemporaryDirectory() as profile:
        async def boot(offline, flags=""):
            context = await playwright.chromium.launch_persistent_context(
                profile, executable_path=os.environ.get("CHROMIUM_BIN"),
                viewport={"width": 390, "height": 850}, offline=offline)
            page = context.pages[0]
            await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
            await page.goto(url + flags + "#pos", wait_until="commit")
            return context, page

        async def unlock(page, pin):
            await page.locator("#offlinePin").fill(pin, timeout=6000)
            await page.locator("#unlockRegister").click()

        context, page = await boot(False)
        try:
            await wait_for_copy(page, timeout=20000)
            async def open_sync():
                await expect(page.locator("#pos-panel-catalog [data-act=pinSetup]")).to_have_count(0)
                await page.locator("[data-act=menu]:visible").click()
                await page.locator("#rail [data-act=tSync]").click()
                await expect(page.locator("#syncCache")).to_contain_text("Доступна без сети")
            await open_sync()
            await expect(page.locator("[data-act=pinSetup]")).to_be_visible()
            await context.set_offline(True)
            await expect(page.locator("#syncCache")).to_contain_text("Остатки на")
            await expect(page.locator("[data-act=pinSetup]")).to_have_count(0)
            await context.set_offline(False)
            await expect(page.locator("#syncCache")).to_contain_text("Доступна без сети")
            await page.locator("[data-act=pinSetup]").click(timeout=3000)
            await page.locator("#newPosPin").fill("084763")
            await page.locator("#repeatPosPin").fill("084762")
            await page.locator("#savePosPin").click()
            await expect(page.locator("#pinError")).to_contain_text("не совпадают")
            await page.locator("#repeatPosPin").fill("084763")
            await page.locator("#savePosPin").click()
            await expect(page.locator("#pinForm")).to_have_count(0)
            await open_sync()
            await expect(page.locator("[data-act=pinSetup]")).to_contain_text("Изменить ПИН")
        finally:
            await context.close()

        context, page = await boot(True, "&expired")
        try:
            await unlock(page, "084762")
            await expect(page.locator("#pinError")).to_contain_text("Неверный")
            await expect(page.locator("#posQ")).to_have_count(0)
            await page.goto(url + "&otherOperator&expired#pos")
            await expect(page.locator("#login")).to_contain_text("Нет сохранённой")
            await expect(page.locator("#offlinePin")).to_have_count(0)
            await page.goto(url + "&otherOperator&expired&lateIdentity#pos")
            await expect(page.locator("#offlinePin")).to_be_visible(timeout=8000)
            await page.evaluate("window.releaseIdentity()")
            await expect(page.locator("#offlinePin")).to_have_count(0)
            await page.goto(url + "&expired#pos")
            await unlock(page, "084763")
            await mobile_search(page)
            await expect(page.locator("#pos-panel-catalog")).not_to_contain_text("ПИН")
            await expect(page.locator("#registerCache")).to_be_visible()
            assert await page.evaluate("App.restoredPos && !App.can('settings') && !window.cashierReads.length")
            await page.locator("#posQ").fill("100101")
            await page.locator("#posPick [data-pick]").first.click()
            await page.keyboard.press("F8")
            await page.locator("#payGot").fill("500")
            await page.locator("#payOk").click()
            await expect(page.locator("#localReceipt")).to_contain_text("Ожидает синхронизации")
            await page.locator("[data-act=localNext]").click()
            await context.set_offline(False)
            await expect(page.locator("[data-act=pinLogin]")).to_be_visible()
            assert not await page.evaluate("window.syncCalls?.length")
            await context.set_offline(True)
            await page.evaluate("Date.now = ((now) => () => now + 43200000)(Date.now())")
            await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            await expect(page.locator("#posQ")).not_to_be_visible()
        finally:
            await context.close()

        context, page = await boot(True, "&signedOut")
        try:
            await expect(page.locator("#offlinePin")).to_be_visible()
            for i in range(5):
                await unlock(page, "777777")
                await expect(page.locator("#pinError")).to_contain_text(
                    f"Осталось попыток — {4-i}" if i < 4 else "Войдите с интернетом")
            await page.reload()
            await expect(page.locator("#login")).to_contain_text("Войдите с интернетом")
            await expect(page.locator("#offlinePin")).to_have_count(0)
        finally:
            await context.close()

        context, page = await boot(False)
        try:
            await page.wait_for_function("window.syncCalls?.length === 1", timeout=15000)
            assert await page.evaluate("syncCalls[0].p_operator==='owner' && syncCalls[0].p_shift==='shift'")
            await expect(page.locator("[data-act=localQueue]")).to_have_count(0)
            await context.set_offline(True)
            await page.add_init_script("Date.now = ((now) => () => now + 43200000)(Date.now())")
            await page.goto(url + "&expired#pos")
            await expect(page.locator("#login")).to_contain_text("12 часов")
            await expect(page.locator("#offlinePin")).to_have_count(0)
        finally:
            await context.close()


        context, page = await boot(True, "&expired")
        try:
            await unlock(page, "084763")
            await mobile_search(page)
            await page.locator("#posQ").fill("100101")
            await page.locator("#posPick [data-pick]").first.click()
            await page.keyboard.press("F8")
            await page.locator("#payGot").fill("500")
            other = await context.new_page()
            await other.goto(url + "#pos", wait_until="commit")
            await mobile_search(other)
            await other.evaluate("App.posCache.invalidate()")
            await page.evaluate("document.getElementById('payOk')?.click()")
            await expect(page.locator("#login")).to_contain_text("Нет сохранённой", timeout=8000)
        finally:
            await context.close()

        context, page = await boot(False)
        try:
            await wait_for_copy(page)
            assert not await page.evaluate("window.syncCalls?.length")
            await context.set_offline(True)
            await page.goto(url + "&expired#pos")
            await expect(page.locator("#offlinePin")).to_be_visible()
            await page.evaluate("window.emitLogout()")
            await expect(page.locator("#login")).to_contain_text("Нет сохранённой", timeout=8000)
        finally:
            await context.close()


async def check_restart(playwright, origin):
    direct = origin + "/?ws=pos&openShift&restart#pos"
    crm = direct.replace("ws=pos","ws=crm")
    with tempfile.TemporaryDirectory() as profile:
        async def boot(offline, url=direct):
            context = await playwright.chromium.launch_persistent_context(
                profile, executable_path=os.environ.get("CHROMIUM_BIN"),
                viewport={"width": 390, "height": 850}, offline=offline)
            page = context.pages[0]
            await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
            await page.goto(url, wait_until="commit")
            return context, page

        async def lookup(page, qty):
            await expect(page.locator("#pos-panel-cart")).to_have_count(1, timeout=10000)
            await mobile_search(page)
            await page.locator("#posQ").fill("100101")
            await expect(page.locator("#posPick")).to_contain_text(f"в наличии: {qty} шт")

        context, page = await boot(False,direct.replace('#pos','&reservedStock#pos'))
        try:
            await lookup(page,1)
            await wait_for_copy(page, timeout=20000)
        finally:
            await context.close()
        context, page = await boot(True)
        try:
            await lookup(page,1)
            assert await page.evaluate('''App.restoredPos && !App.S.preorders.length &&
                App.freeQty(App.byId('products','phone'),'wh')===1 && !App.byId('units','taken') &&
                !!App.byId('units','free') && !JSON.stringify(App.S).includes('private-customer')''')
            await page.locator('[data-act=tMatch]').click()
            await page.locator('#dmQuery').fill('16 про 256')
            await expect(page.locator('.dm-item')).to_have_count(1)
            await expect(page.locator('.dm-item')).to_contain_text('АКБ 93%')
            await expect(page.locator('.dm-item')).to_contain_text('FREE')
            await page.keyboard.press('Escape')
            await page.locator('#posQ').focus()
            await page.locator('#posPick [data-pick]').first.click()
            await page.locator('#pos-step-cart').click()
            await page.locator('#tPay').click()
            await page.locator('[data-act=payOne][data-id=cash]').click()
            await page.locator('#payNotes button').first.click()
            await page.locator('#payOk').click()
            await expect(page.locator('#localReceipt')).to_contain_text('Ожидает синхронизации')
        finally:
            await context.close()

        context, page = await boot(True,direct.replace('#pos','&reservedStock#pos'))
        try:
            await expect(page.locator('[data-act=localQueue]')).to_contain_text('1')
            assert await page.evaluate('''App.byId('products','product').stock.wh===1 &&
                App.freeQty(App.byId('products','product'),'wh')===0 && App.localPos.reserved('wh','product')===1''')
            await context.set_offline(False)
            await page.wait_for_function('window.syncCalls?.length===1 && !App.restoredPos && App.posStartup===null')
            await expect(page.locator('[data-act=localQueue]')).to_have_count(0)
            assert await page.evaluate("App.freeQty(App.byId('products','product'),'wh')===0")
            await wait_for_copy(page)
            await page.evaluate('''async()=>{
              const name='icase-inventory-'+(window.ICASE_CONFIG?.supabaseUrl||location.origin);
              await new Promise((resolve,reject)=>{
                const open=indexedDB.open(name);open.onerror=reject;
                open.onsuccess=()=>{
                  const tx=open.result.transaction('register','readwrite'),store=tx.objectStore('register');
                  tx.oncomplete=()=>{open.result.close();resolve()};tx.onabort=reject;
                  const req=store.get('active');req.onsuccess=()=>store.put({...req.result,version:1},'active');
                };
              });
            }''')
        finally:
            await context.close()
        context, page = await boot(True)
        try:
            await expect(page.locator('#login')).to_contain_text('Нет сохранённой открытой смены')
            await expect(page.locator('#posQ')).to_have_count(0)
        finally:
            await context.close()

        context, page = await boot(False)
        try:
            await lookup(page, 2)
            await wait_for_copy(page, timeout=20000)
            await page.goto(crm.replace("#pos", "&disabledStaff#pos"),wait_until="commit")
            await expect(page.locator("#login")).to_contain_text("Доступ отключён")
        finally:
            await context.close()

        context, page = await boot(True, crm)
        try:
            await expect(page.locator("#login")).to_contain_text("Нет сохранённой открытой смены", timeout=5000)
            await expect(page.locator("#posQ")).to_have_count(0)
        finally:
            await context.close()

        context, page = await boot(False, crm)
        try:
            await lookup(page, 2)
            await page.evaluate("""()=>{
                localStorage.setItem('icase_theme','dark');
                localStorage.setItem('icase_density','compact');
            }""")
            await wait_for_copy(page)
        finally:
            await context.close()

        for url in (direct.replace("ws=pos&",""), crm):
            context, page = await boot(True, url)
            try:
                await lookup(page, 2)
                await expect(page.locator('html')).to_have_attribute('data-theme','light')
                await expect(page.locator('html')).to_have_attribute('data-density','compact')
                await page.wait_for_function("document.querySelector('#appFont').sheet!==null")
                assert await page.evaluate("""async()=>{
                    const fonts=await Promise.all(['Inter','JetBrains Mono'].map(
                        name=>document.fonts.load('500 14px "'+name+'"','Товар 123')));
                    return fonts.every(list=>list.length>=2 && list.every(f=>f.status==='loaded'));
                }""")
                assert await page.evaluate("App.restoredPos && !App.can('settings')")
                await context.set_offline(False)
                await page.wait_for_function("!App.restoredPos && App.posStartup === null")
                assert await page.evaluate("App.ws === 'pos' && !App.navAllowed('settings') && App.navAllowed('settings','crm')")
                await expect(page.locator(".till")).to_be_visible()
            finally:
                await context.close()

        context, page = await boot(True)
        try:
            for flag in ("otherOperator", "expired"):
                denied = await context.new_page()
                await denied.goto(direct.replace("#pos", f"&{flag}#pos"), wait_until="commit")
                await expect(denied.locator("#login")).to_contain_text("Нет сохранённой открытой смены", timeout=10000)
                await expect(denied.locator("#posQ")).to_have_count(0)
                await denied.close()
            await lookup(page, 2)
            assert not await page.evaluate("navigator.onLine")
            assert await page.evaluate("localStorage.getItem('icase_ws_owner')==='pos'")
        finally:
            await context.close()

        # Persist an actual online CRM choice before the cold offline restart.
        # Avoid injecting localStorage while navigating a page under offline emulation.
        context, page = await boot(False, crm)
        try:
            await lookup(page, 2)
            await wait_for_copy(page)
            await page.goto(crm.replace("#pos", "#settings"))
            await page.wait_for_selector("#sName")
            assert await page.evaluate("!App.restoredPos && App.ws==='crm' && localStorage.getItem('icase_ws_owner')==='crm'")
        finally:
            await context.close()

        context, page = await boot(True, crm)
        try:
            assert not await page.evaluate("navigator.onLine")
            await page.wait_for_function('App.restoredPos && App.posStartup === null')
            await lookup(page, 2)
            await expect(page.locator(".till")).to_be_visible()
            await expect(page.locator("#navlist a:not([href='#pos'])")).to_have_count(0)
            assert await page.evaluate("localStorage.getItem('icase_ws_owner')==='crm'"), await page.evaluate("[navigator.onLine,localStorage.getItem('icase_ws_owner'),location.href]")
            await expect(page.locator("#registerCache")).to_contain_text("Остатки на")
            await expect(page.locator("#registerCache")).to_be_visible()
            await expect(page.locator("#pos-panel-catalog")).not_to_contain_text("Вход по ПИН")
            assert await page.evaluate("App.restoredPos && !App.can('settings') && !App.S.customers.length")
            await expect(page.locator("#who [data-act=wsGo]")).to_have_count(0)
            assert await page.evaluate("App.wsList().join() === 'pos'")
            assert not await page.evaluate("window.cashierReads.length")
            assert await page.evaluate("!('cost' in App.S.products[0]) && !('cost' in App.S.units[0])")
            await page.locator("#posQ").fill("123456789012347")
            await expect(page.locator("#posPick")).to_contain_text("Чехол для кассы")
            await page.locator("#posPick [data-pick]").first.click()
            await page.locator("#pos-step-cart").click()
            await page.evaluate("""() => localStorage.setItem('icase_parked_'+App.point().id,JSON.stringify([{id:"foreign",name:"Other",by:"other"}]))""")
            await page.locator("[data-act=tPark]").click()
            await page.locator("[data-act=menu]:visible").click()
            await page.locator("#rail [data-act=tHeld]").click()
            await expect(page.locator("#modal [data-act=posAskResume]")).to_have_count(1)
            await expect(page.locator("#modal")).not_to_contain_text("Other")
            await page.locator("#modal [data-act=posAskResume]").click()
            assert await page.evaluate("JSON.parse(localStorage.getItem('icase_parked_'+App.point().id)).map(i=>i.id)")==["foreign"]
            await page.locator("#tPay").click()
            await page.locator('[data-act=payOne][data-id=cash]').click()
            await page.locator('#payNotes button').first.click()
            await expect(page.locator("#payGot")).to_have_value("500")
            await page.locator("#payOk").click()
            await expect(page.locator("#localReceipt")).to_contain_text("Ожидает синхронизации")
        finally:
            await context.close()

        context, page = await boot(True)
        try:
            await lookup(page, 1)
            await expect(page.locator("[data-act=localQueue]")).to_contain_text("1")
            # Interrupt cleanup after inventory was durably refreshed.
            await page.evaluate("""() => {
                window.changeStock(6);
                const remove=IDBObjectStore.prototype.delete;
                IDBObjectStore.prototype.delete=function(key){
                    if(this.name!=="receipts")return remove.call(this,key);
                    window.cleanupInterrupted=key;
                    throw new Error("Interrupted");
                };
            }""")
            await context.set_offline(False)
            await page.wait_for_function("!!window.cleanupInterrupted", timeout=15000)
            sent = await page.evaluate("window.syncCalls")
            assert len(sent) == 1 and sent[0]["p_request"] == await page.evaluate("cleanupInterrupted")
        finally:
            await context.close()

        context, page = await boot(True)
        try:
            await lookup(page, 5)
            await page.evaluate("id => {window.alreadySold=id; window.changeStock(5)}", sent[0]["p_request"])
            await context.set_offline(False)
            await page.wait_for_function("window.syncCalls?.length === 1", timeout=15000)
            assert sent == await page.evaluate("window.syncCalls")
            await expect(page.locator("[data-act=localQueue]")).to_have_count(0)
            await lookup(page, 5)
            await wait_for_copy(page)
            await page.wait_for_function("!App.restoredPos && App.posStartup === null")
            assert await page.evaluate("App.S.customers.length===1 && syncCalls[0].p_shift==='shift'")
        finally:
            await context.close()

        context, page = await boot(True)
        try:
            await lookup(page, 5)
            await page.evaluate("window.changeStock(3)")
            await context.set_offline(False)
            await page.wait_for_function("!App.restoredPos && App.posStartup === null")
            await lookup(page, 3)
            assert not await page.evaluate("window.syncCalls?.length")
            await page.evaluate("window.endShift(); App.reload(['shifts'])")
            await expect(page.locator("#registerCache")).to_have_count(0)
        finally:
            await context.close()

        context, page = await boot(True)
        try:
            await expect(page.locator("#login")).to_contain_text("Нет сохранённой открытой смены")
            await expect(page.locator("#pos-panel-cart")).to_have_count(0)
        finally:
            await context.close()


async def check_reconnect_during_sync(browser, origin):
    # The original RPC may fail AFTER the browser has reported recovery.
    context = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 850}, has_touch=True)
    url = origin + "/?ws=pos&seller&openShift&lateReply#pos"
    try:
        page = await context.new_page()
        await page.goto(url, wait_until="commit")
        await page.wait_for_function("window.App?.posStartup === null")
        await context.set_offline(True)
        for query, selector in (("100101", "[data-pick]"), ("наклей", "[data-pick-service]")):
            if not await page.locator("#posQ").is_visible():
                await mobile_search(page)
            await page.locator("#posQ").fill(query)
            await page.locator("#posPick " + selector).first.tap()
        await page.keyboard.press("F8")
        await page.locator("#payGot").fill("1490")
        await page.locator("#payOk").tap()
        copy = page.locator("#localReceipt")
        await expect(copy).to_contain_text("Ожидает синхронизации")
        await expect(copy).to_contain_text("Наклейка стекла")
        await expect(copy).not_to_contain_text("Оплачено")
        assert not await page.evaluate("window.syncCalls?.length")
        await page.close()
        await context.set_offline(False)
        page = await context.new_page()
        await page.goto(url, wait_until="commit")
        await page.wait_for_function("!!window.failOldRequest", timeout=10000)
        await page.evaluate("addEventListener('online', () => { window.backOnline = true }, {once:true})")
        await context.set_offline(True)
        await page.wait_for_function("!navigator.onLine", timeout=2000)
        await context.set_offline(False)
        await page.wait_for_function("window.backOnline === true", timeout=2000)
        assert await page.evaluate("navigator.onLine && App.localPos.reserved('wh','product') === 1")
        await page.evaluate("window.failOldRequest()")
        await page.wait_for_function("window.syncCalls.length === 2", timeout=10000)
        await page.wait_for_function("!App.localPos.reserved('wh','product')", timeout=10000)
        calls = await page.evaluate("window.syncCalls")
        assert len(calls) == 2 and calls[0] == calls[1]
        assert len(calls[0]["p"]["p_items"]) == 2
        assert calls[0]["p"]["p_payments"] == [{"method": "cash", "amount": 1490}]
        assert not await page.evaluate("App.localPos.offline()")
    finally:
        await context.close()


async def check_offline_checkout(browser, origin):
    context = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 850})
    page = await context.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
    url = origin + "/?ws=pos&openShift&offlineTest#pos"
    await page.goto(url, wait_until="commit")
    await page.wait_for_function("window.App?.posStartup === null")
    await context.set_offline(True)
    async def pick():
        if not await page.locator('#posQ').is_visible():
            await mobile_search(page)
        await page.locator("#posQ").fill("100101")
        await page.locator("#posPick [data-pick]").first.click()
        await expect(page.locator(".clist .mp-line")).to_have_count(1)

    await pick()
    await page.keyboard.press("F8")
    await page.locator("#payGot").fill("600")
    await page.locator("#payOk").click()
    copy = page.locator("#localReceipt")
    await expect(copy).to_contain_text("Ожидает синхронизации")
    assert await page.evaluate("""()=>{
      const point=App.point;
      try{
        App.point=()=>({id:'other'});
        if(!App.localPos.reconciled([]))return false;
      }finally{App.point=point}
      return !App.localPos.reconciled([]);
    }"""), "pending sale must remain only in the original register"
    await expect(copy).to_contain_text("Сдача 100")
    await expect(copy).to_contain_text("Чехол для кассы")
    await page.locator("[data-act=localNext]").click()
    await expect(page.locator(".clist .mp-line")).to_have_count(0)
    await mobile_search(page)
    await page.locator("#posQ").fill("100101")
    await expect(page.locator("#posPick")).to_contain_text("в наличии: 1 шт")
    await pick()
    await page.keyboard.press("F9")
    await expect(page.locator("#payOk")).to_be_disabled()
    await page.locator("#externalPaid").check()
    await expect(page.locator("#payOk")).to_be_enabled()
    await page.locator('[data-act="payOne"][data-id="sbp"]').click()
    await expect(page.locator("#payOk")).to_be_disabled()
    await page.locator("#externalPaid").check()
    await page.locator("#payOk").click()
    await expect(copy).to_contain_text("СБП")
    await page.locator("[data-act=localNext]").click()
    await mobile_search(page)
    await page.locator("#posQ").fill("100101")
    await expect(page.locator("#posPick")).to_contain_text("в наличии: 0 шт")
    await page.evaluate("App.ACT.closeShift()")
    await expect(page.locator("#csCash")).to_have_count(0)
    await expect(page.locator("[data-act=localQueue]")).to_contain_text("2")
    assert not await page.evaluate("window.cashierReads.includes('sync_pos_sale')")
    await page.close()
    await context.set_offline(False)
    page = await context.new_page()
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
    await page.goto(url, wait_until="commit")
    await page.wait_for_function("window.syncCalls?.length === 2", timeout=10000)
    await page.locator("[data-act=localQueue]").click()
    await expect(page.get_by_role("dialog")).to_contain_text("Смена уже закрыта")
    # Review must be local and must not retry a rejected sale or free stock.
    review = page.locator('[data-act=localReview]')
    await expect(review).to_have_count(1)
    request = await page.evaluate("window.syncCalls[1]")
    reserved = await page.evaluate("App.localPos.reserved('wh','product')")
    assert reserved == 1
    for _ in range(2):
        await review.press("Enter")
        panel = page.locator("#localReview")
        await expect(panel).to_contain_text(request["p_request"])
        await expect(panel).to_contain_text(request["p_shift"])
        await expect(panel).to_contain_text("Смена уже закрыта")
        await expect(panel).to_contain_text("СБП")
        await expect(panel).to_contain_text("Не принимайте оплату повторно")
        assert await panel.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        await page.locator('#modal [data-act=localQueue]').click()
        assert await page.evaluate("App.localPos.reserved('wh','product')") == reserved
        assert await page.evaluate("window.syncCalls.length") == 2
    await page.locator('[data-act=localCopy]').click()
    rejected = page.locator('#localReceipt')
    await expect(rejected).to_contain_text("Нужна сверка")
    await expect(rejected).not_to_contain_text("Ожидает синхронизации")
    await expect(page.get_by_role("dialog")).to_contain_text("Не принимайте оплату повторно")
    await page.locator('#modal [data-act=localQueue]').click()
    await expect(page.locator("#localList")).to_contain_text("Смена уже закрыта")
    assert await page.evaluate("window.syncCalls.length === 2")
    await page.evaluate("window.allowSync=true")
    await page.locator("[data-act=localRetry]").click()
    await expect(page.locator("[data-act=localQueue]")).to_have_count(0)
    calls = await page.evaluate("window.syncCalls")
    assert len(calls) == 3 and calls[1] == calls[2] and calls[0]["p_request"] != calls[1]["p_request"]
    assert calls[0]["p"]["p_payments"] == [{"method": "cash", "amount": 500}]
    assert calls[1]["p"]["p_payments"] == [{"method": "sbp", "amount": 500}]
    # Simulate a committed card payment with no reply while Wi-Fi remains up.
    await page.locator("#localList").wait_for()
    await page.get_by_role("button", name="Закрыть", exact=True).last.click()
    await page.evaluate("""() => {
        window.loseReply=true;
        const rpc=App.sb.rpc;
        App.sb.rpc=(fn,args)=>{
            if(fn==='sync_pos_sale' && window.loseReply){
                window.syncCalls.push(args);
                window.loseReply=false;
                return Promise.resolve({error:{message:'Failed to fetch'},status:0});
            }
            return rpc(fn,args);
        };
    }""")
    await pick()
    await page.keyboard.press("F9")
    await expect(page.locator("#payOk")).to_be_disabled()
    await page.locator("#externalPaid").check()
    await page.locator("#payOk").click()
    await expect(page.locator("#localReceipt")).to_contain_text("Карта")
    await page.locator("[data-act=localNext]").click()
    await context.set_offline(True)
    await context.set_offline(False)
    await page.wait_for_function("window.syncCalls.length === 5")
    await expect(page.locator("[data-act=localQueue]")).to_have_count(0)
    assert await page.evaluate("JSON.stringify(syncCalls[3])===JSON.stringify(syncCalls[4])")
    # Device storage failure must keep the draft and never dispatch a second sale.
    await context.set_offline(True)
    await pick()
    await page.keyboard.press("F8")
    await page.locator("#payGot").fill("500")
    await page.evaluate("""() => {
        IDBObjectStore.prototype.add=function(){throw new Error('Нет места на устройстве')};
    }""")
    await page.locator("#payOk").click()
    await expect(page.locator("#toast")).to_have_text("Нет места на устройстве")
    await expect(page.locator("#posPayment")).to_be_visible()
    assert await page.evaluate("App.pos.cart.length===1 && syncCalls.length===5")
    assert not errors, errors
    await context.close()


async def check_early_cart(browser, origin, assets):
    checkout = next(src for src in assets if src.startswith("js/runtime-pos-"))
    for width, serial, implicit, pilot, keyboard in (
        (390, False, False, False, False), (1440, True, False, False, False),
        (390, True, True, False, False), (1440, False, False, True, False),
        (1440, True, False, False, True), (390, True, True, False, True),
    ):
        page = await browser.new_page(viewport={"width": width, "height": 850}, service_workers="block")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        release = asyncio.Event()
        requested = asyncio.Event()

        loads = []
        page.on("request", lambda req: loads.append(req.url) if checkout in req.url else None)

        async def hold_checkout(route):
            requested.set()
            await release.wait()
            if serial:
                await route.fulfill(status=503, body="")
            else:
                await route.continue_()

        await page.route(origin + "/" + checkout, hold_checkout, times=2 if serial else 1)
        font_requested = asyncio.Event()

        async def font(route):
            font_requested.set()
            await route.fulfill(content_type="text/css", body="")

        await page.route("**/js/vendor/fonts/type.css*", font)
        try:
            path = "/?seller&holdColumnMap&openShift" if implicit else "/?ws=pos&openShift"
            if pilot:
                path += "&pilot"
            await page.goto(origin + path + ("&serialized" if serial else "") + "#pos", wait_until="commit")
            await asyncio.wait_for(requested.wait(), timeout=12)
            query = page.locator("#posQ")
            code = "123456789012347" if serial else "100101"
            await query.fill(code)
            await expect(page.locator("#posPick")).to_contain_text("Чехол для кассы")
            hit = page.locator("#posPick [data-pick]").first
            await expect(hit).to_be_visible(timeout=1500)
            if serial:
                await page.evaluate("window.origHeld=App.localPos.held; App.localPos.held=id=>id==='unit'")
                await query.press("Enter")
                assert await page.evaluate("!App.pos.cart.length")
                await page.evaluate("App.localPos.held=window.origHeld")
                await query.fill(code)
                await query.press("Enter")
            else:
                await hit.click()
            await expect(page.locator(".clist .cline")).to_be_visible(timeout=1000)
            await expect(page.locator("#posTotal")).to_have_text(re.compile(r"500\s*₽"))
            for _ in range(2):
                await query.fill(code)
                await query.press("Enter")
            qty = 1 if serial else 2
            assert await page.evaluate("App.pos.cart.map(i=>i.qty)") == [qty]
            if serial:
                assert await page.evaluate("App.pos.cart[0].unitId") == "unit"
            await page.keyboard.press("F9")
            await expect(page.locator("#payOk")).to_have_count(0)
            assert not release.is_set()
            assert not font_requested.is_set(), "Шрифт делит канал с загрузкой оплаты"
            if implicit:
                assert not await page.evaluate("cashierReads.some(n=>n.startsWith('costs_'))")
                await page.evaluate("window.releaseColumnMap()")
            if serial:
                await query.fill("QA-123")
                cart = await page.evaluate("App.pos.cart")
                if width == 1440:
                    await page.mouse.move(4, 390)
                    if keyboard:
                        await page.evaluate("App.menuSet(true)")
                    await expect(page.locator("#rail.open" if keyboard else "#rail.rail-peek")).to_be_visible()
            release.set()
            if serial:
                retry = page.get_by_role("button", name="Повторить загрузку оплаты")
                await expect(retry).to_be_visible()
                assert await page.evaluate("App.pos.cart[0].unitId") == "unit"
                assert len(loads) == 2
                await expect(query).to_have_value("QA-123")
                assert await retry.evaluate("""button => {
                    const r = button.getBoundingClientRect();
                    return button.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
                }"""), "Retry covered by navigation"
                if keyboard:
                    await query.focus()
                    await page.keyboard.press("Tab")
                    await expect(retry).to_be_focused()
                    await page.keyboard.press("Enter")
                else:
                    await retry.click()
            await expect(page.locator(".till")).to_be_visible()
            if serial:
                assert len(loads) == 3
                assert await page.evaluate("App.pos.cart") == cart
                await expect(query).to_have_value("QA-123")
                assert not await page.evaluate("window.syncCalls?.length")
                await expect(page.locator("#payOk")).to_have_count(0)
                if keyboard:
                    assert not errors, errors
                    continue
            if width < 961:
                await page.locator("#pos-step-cart").click()
            await expect(page.locator(".clist [data-act=tEdit]")).to_have_count(1)
            await page.locator("#tPay").click()
            await page.locator("[data-act=payOne][data-id=card]").click()
            await expect(page.locator("#pay_card")).to_have_value(str(qty * 500))
            await page.locator("#externalPaid").check()
            await expect(page.locator("#payOk")).to_be_enabled()
            assert not await page.evaluate("cashierReads.some(n=>['create_pos_sale','create_pos_sale_once','sync_pos_sale'].includes(n))")
            await page.locator("#payOk").click()
            await page.wait_for_function("window.syncCalls?.length && !App.pos.cart.length")
            sent = await page.evaluate("window.syncCalls.map(c=>c.p)")
            assert len(sent) == 1
            assert len(sent[0]["p_items"]) == 1
            item = sent[0]["p_items"][0]
            assert item["qty"] == qty and item["unit_id"] == ("unit" if serial else None)
            assert sent[0]["p_payments"][0]["amount"] == qty * 500
            await asyncio.wait_for(font_requested.wait(), timeout=5)
            assert not errors, errors
        finally:
            release.set()
            await page.close()


async def check_cold_start(browser, origin, assets):
    printing = next(src for src in assets if src.startswith("js/vendor/qrcode.js?"))
    for workspace, signed_out, blocked in (("crm",False,printing), ("pos",False,assets[-1]), ("pos",True,printing)):
        runtime = "/" + urlsplit(blocked).path
        page = await browser.new_page()
        release = asyncio.Event()
        requested = asyncio.Event()

        async def hold_runtime(route):
            requested.set()
            await release.wait()
            if signed_out:
                await route.fulfill(status=503, body="")
            else:
                await route.continue_()

        await page.route("**" + runtime + "?*", hold_runtime, times=1)
        await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        url = origin + f"/?ws={workspace}&openShift" + ("&signedOut" if signed_out else "") + "#pos"
        try:
            await page.goto(url, wait_until="commit")
            if signed_out:
                await expect(page.locator("#lgPass")).to_be_visible(timeout=12000)
                assert not requested.is_set(), "Пакет рабочих экранов запрошен до входа"
                await page.locator("#lgEmail").fill("seller@example.invalid")
                await page.locator("#lgPass").fill("test-only-password")
                await page.get_by_role("button", name="Войти", exact=True).click()
            await asyncio.wait_for(requested.wait(), timeout=12)
            await page.wait_for_function("window.cashierReads?.includes('products')", timeout=12000)
            query = page.locator("#posQ")
            panel = page.locator("#pos-panel-catalog")
            await expect(query).to_be_visible(timeout=10000)
            await query.fill("100101")
            await expect(panel.locator("#posPick")).to_contain_text("в наличии: 2 шт")
            await expect(page.locator("#pos-panel-cart")).to_be_visible(timeout=3000)
            assert not release.is_set()
            assert await page.evaluate("navigator.serviceWorker.getRegistration().then(reg => !reg)")
            if signed_out:
                assert await page.evaluate("typeof App.ACT.openClient === 'undefined'")
                assert await page.evaluate("App.battOk('99') && !App.battOk('101')")
                assert not await page.evaluate("App.lookupCode('100101')")
                await expect(page.locator("#toast")).to_have_text("Раздел ещё загружается…")
            assert await page.evaluate("typeof App.validateFor === 'function' && typeof App.bonusBal === 'function'")
            hit = panel.locator("#posPick").get_by_role("button", name=re.compile("Чехол для кассы"))
            await hit.click()
            await expect(page.locator(".clist")).to_contain_text("Чехол для кассы")
            await expect(page.locator("#posTotal")).to_have_text(re.compile(r"500\s*₽"))
            await page.keyboard.press("F9")
            await expect(page.locator("#payOk")).to_be_disabled()
            await page.locator("#externalPaid").check()
            await expect(page.get_by_role("dialog").locator("#payOk")).to_be_enabled()
            release.set()
            await page.wait_for_function("App.posStartup === null")
            assert await page.evaluate("typeof App.ACT.openClient === 'function'")
            await expect(page.locator("#pay_card")).to_have_value("500")
            await expect(page.locator("#payOk")).to_be_enabled()
            await page.get_by_role("dialog").get_by_role("button", name="Отмена", exact=True).click()
            await expect(page.locator(".clist .cline")).to_have_count(1)
            assert not await page.evaluate("window.cashierReads.some(n=>['create_pos_sale','create_pos_sale_once'].includes(n))")
            await page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=20000)
        finally:
            release.set()
            await page.close()


async def check_till(browser, origin):
    for width in (390, 1440):
        page = await browser.new_page(viewport={"width": width, "height": 850}, service_workers="block")
        page.set_default_timeout(6000)
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        await page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await page.goto(origin + "/?ws=pos&openShift#pos", wait_until="commit")
        await expect(page.locator(".till")).to_be_visible()
        await page.locator(".app").evaluate("app => app.hidden = true")
        await expect(page.locator(".till")).to_be_hidden()
        await page.locator(".app").evaluate("app => app.hidden = false")
        async def mode(key):
            if width < 761:
                await page.locator('#pos-panel-catalog [data-act=menu]').click()
                await page.locator('[data-act=mpSettings]').click()
                await page.locator(f'[data-act=mpMode][data-id={key}]').click()
            else:
                await page.select_option('#tMode',key)
        if width < 761:
            await expect(page.locator("#pos-panel-catalog .mp-total")).to_be_visible()
        await mode('folders')
        await page.locator("[data-act=tFolder],[data-act=mpFolder]").filter(has_text="Чехлы").click()
        await mode('grid')
        await expect(page.locator("#plist:is(.t-grid,.mp-grid) [data-act=posAdd]").first).to_be_visible()
        await expect(page.locator("[data-act=tStar],[data-id=favorites]")).to_have_count(0)
        await page.locator("#plist [data-act=posAdd][data-id=product]").click()
        if width < 961:
            await page.locator("#pos-step-cart").click()
        await page.locator("[data-act=tEdit]").click()
        await page.locator("#tPlus").click()
        await expect(page.locator("#tPlus")).to_be_disabled()
        await page.locator("#tQty").fill("3")
        await expect(page.locator("#tApply")).to_be_disabled()
        await page.locator("#tQty").fill("2")
        await page.locator("#tDiscount").fill("10")
        await page.locator("#tApply").click()
        await expect(page.locator("#posTotal")).to_contain_text("900")
        await page.locator("[data-act=tDiscount]").click()
        await page.locator("#tDiscount").fill("2,5")
        await expect(page.locator("#tPreview")).to_contain_text("877,5")
        await page.locator("#tRub").click()
        await page.locator("#tDiscount").fill("50,25")
        await page.locator("#tApply").click()
        await expect(page.locator("#posTotal")).to_contain_text("849,75")
        await page.locator("[data-act=tPark]").click()
        await expect(page.locator("#plist")).to_be_visible()
        await page.locator("[data-act=menu]:visible").click()
        await page.locator("#rail [data-act=tHeld]").click()
        await page.locator("[data-act=posAskResume]").click()
        await expect(page.locator("#posTotal")).to_contain_text("849,75")
        await page.evaluate("App.pos.phone = '900123456789'")
        await page.locator("#tPay").click()
        await expect(page.locator("#posPayment")).to_be_hidden()
        await page.evaluate("App.pos.phone = ''")
        await page.locator("#tPay").click()
        await page.locator("[data-act=payOne][data-id=sbp]").click()
        await expect(page.locator("#pay_sbp")).to_have_value("849.75")
        await expect(page.locator("#payOk")).to_be_disabled()
        await page.locator("#externalPaid").check()
        await expect(page.locator("#payOk")).to_be_enabled()
        await page.get_by_role("dialog").get_by_role("button", name="Отмена", exact=True).click()
        assert await page.evaluate("document.querySelector('.till').scrollWidth <= innerWidth")
        if width < 961:
            await page.locator("#pos-panel-cart [data-act=posStep]").click()
        await page.locator("[data-act=menu]:visible").click()
        await page.locator("#rail [data-act=tShift]").click()
        await expect(page.locator("#modal")).to_contain_text("Денег в кассе")
        await page.keyboard.press("Escape")
        await page.wait_for_function("App.posSalesReady()")
        await page.evaluate("""() => {
            App.S.sales = [1490.25, 2000].map((total,i) => ({
                id:'test'+i, num:'TEST-'+i, total, pointId:App.point().id,
                shiftId:App.openShift().id, createdAt:new Date().toISOString(),
                items:[{name:'Товар', qty:1, line:'line'+i, productId:'product'}], payments:[]
            }));
        }""")
        await page.locator("[data-act=menu]:visible").click()
        await page.locator("#rail [data-act=posSalesDlg]").click()
        history = page.locator('#mpHistory' if width < 761 else '#modal tbody')
        await expect(history.locator('[data-act=openSale]')).to_have_count(2)
        await page.locator("#posSalesQ").fill("1 490,25")
        await expect(history.locator('[data-act=openSale]')).to_have_count(1)
        await expect(history).to_contain_text("TEST-0")
        await expect(history).to_contain_text(re.compile('Смена №?1'))
        await page.keyboard.press("Escape")
        await page.locator("[data-act=menu]:visible").click()
        await expect(page.locator("[data-act=tLayout]")).to_have_count(0)
        await page.keyboard.press("Escape")
        nav = ".top .menu-btn" if width < 761 else "#navlist"
        await expect(page.locator("#tabbar")).to_have_count(0)
        await expect(page.locator("#navlist a.on[href='#pos']")).to_have_count(1)

        async def navigate_to(view):
            if width < 761:
                if await page.locator('.till.mp').count():
                    if not await page.locator('#pos-panel-catalog [data-act=menu]').is_visible():
                        await page.locator('#pos-panel-cart [data-act=posStep]').click()
                    await page.locator('#pos-panel-catalog [data-act=menu]').click()
                else:
                    await page.locator(nav).click()
                await expect(page.locator("#rail.open")).to_be_in_viewport()
            await expect(page.locator(f"#navlist a[href='#{view}']")).to_have_count(0)
            key = 'service' if view == 'repairs' else 'pos'
            await page.locator(f"#who [data-act=wsGo][data-id={key}]").click()

        if width >= 761:
            await expect(page.locator(nav)).to_be_visible()
            await page.locator("[data-act=tExpand]").click()
            await expect(page.locator(nav)).to_be_hidden()
            await page.locator("[data-act=tExpand]").click()
            await expect(page.locator(nav)).to_be_visible()
        else:
            await expect(page.locator('#pos-panel-catalog [data-act=menu]')).to_be_visible()
            await expect(page.locator('[data-act=tExpand]')).to_have_count(0)
        await expect(page.locator("#posTotal")).to_contain_text("849,75")
        assert await page.evaluate("App.pos.cart[0].qty === 2 && App.pos.discSum === 50.25")
        await page.evaluate("localStorage.setItem('icase_till_classic_owner','true'); localStorage.setItem('icase_rail_pin','1')")
        await page.goto(origin+"/?ws=crm&openShift#settings",wait_until="commit")
        await expect(page.locator("#title")).to_have_text("Настройки",timeout=15000)
        await expect(page.locator("#who [data-act=wsGo]")).to_have_text(["Ремонт", "Касса", "CRM"])
        await navigate_to("pos")
        await expect(page.locator(".till")).to_be_visible()
        await expect(page.locator(".pos-checkout-standard,[data-act=tLayout]")).to_have_count(0)
        await mode('all')
        if width < 961:
            for landscape in [(640,360),(810,390)]:
                await page.set_viewport_size({"width":landscape[0],"height":landscape[1]})
                # The media-query change event replaces the previous catalog on rotation.
                catalog = '.till.mp' if landscape[0] <= 760 else '.till:not(.mp)'
                await expect(page.locator(catalog+' #plist')).to_be_visible()
                assert await page.locator("#plist").evaluate("el => el.clientHeight >= 100")
                total = page.locator('#pos-panel-catalog :is(.mp-total,.t-mobile-total)')
                await total.scroll_into_view_if_needed()
                await expect(total).to_be_in_viewport(ratio=0.95)
            await page.locator("#plist [data-act=posAdd]").first.click()
            await page.locator(".t-mobile-total").click()
            await page.locator("#tPay").scroll_into_view_if_needed()
            await expect(page.locator("#tPay")).to_be_in_viewport(ratio=0.95)
            await page.set_viewport_size({"width":width,"height":850})
            await expect(page.locator('.till.mp #pos-panel-cart')).to_be_visible()
        else:
            await page.locator("#plist [data-act=posAdd]").first.click()
        await navigate_to("repairs")
        await expect(page.locator(".till")).to_have_count(0)
        await expect(page.locator(".od-list")).to_be_visible()
        if width < 761:
            await page.locator(nav).click()
        await expect(page.locator("#navlist a[href='#pos']")).to_have_count(0)
        await page.locator("#who .wsswitch [data-act=wsGo][data-id=pos]").click()
        await expect(page.locator(".till")).to_be_visible()
        if width < 961 and await page.locator("#pos-step-cart").is_visible():
            await page.locator("#pos-step-cart").click()
        await expect(page.locator("#posTotal")).to_contain_text("500")
        await page.locator("#tPay").click()
        await page.locator("[data-act=payOne][data-id=card]").click()
        await page.locator("#externalPaid").check()
        await expect(page.locator("#payOk")).to_be_enabled()
        assert not errors, errors
        await page.close()


async def check_shell_restart(playwright, origin, server):
    for width in (390, 1440):
        with tempfile.TemporaryDirectory() as profile:
            async def restart(offline, fault=None, mode=None):
                ctx = await playwright.chromium.launch_persistent_context(
                    profile, executable_path=os.environ.get("CHROMIUM_BIN"), offline=offline,
                    viewport={"width": width, "height": 850}, is_mobile=width < 500, has_touch=width < 500)
                release = Event()
                server.shell_hit = False
                server.shell_fault = (fault, mode, release) if fault else None
                try:
                    page = ctx.pages[0]
                    await page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(content_type="text/css", body=""))
                    start = asyncio.get_running_loop().time()
                    flags = {"stalled-api": "&holdContext", "denied": "&deniedContext"}.get(mode, "")
                    await page.goto(origin + "/?ws=crm&openShift&restart" + flags + "#pos", wait_until="commit", timeout=5000)
                    if mode == "denied":
                        await expect(page.locator("#login")).to_contain_text("Проверьте доступ")
                        await expect(page.locator("#posQ")).to_have_count(0)
                        return
                    if width < 761:
                        await page.locator('.mp-tabs [data-id=search]').click(timeout=6000)
                    await page.locator("#posQ").fill("100101", timeout=4500)
                    if fault:
                        assert server.shell_hit, (fault, mode)
                    if mode == "next-release":
                        assert await page.locator('script[src*="config.js?v=next-"]').count() == 1
                    await expect(page.locator("#posPick")).to_contain_text("в наличии: 2 шт")
                    assert await page.evaluate("!!window.ICASE_CONFIG && !!window.App")
                    if mode == "stalled-api":
                        assert await page.evaluate("navigator.onLine && App.restoredPos && !App.can('settings')")
                    elif offline:
                        assert await page.evaluate("App.restoredPos && !window.cashierReads.length")
                    else:
                        await wait_for_copy(page, timeout=15000)
                    if not mode and not offline:
                        return
                    await page.locator("#posPick [data-pick]").first.click()
                    if width < 961:
                        await page.locator("#pos-step-cart").click()
                    await page.locator("#tPay").click()
                    await page.locator("[data-act=payOne][data-id=sbp]").click()
                    await expect(page.locator("#pay_sbp")).to_have_value("500")
                    await expect(page.locator("#payOk")).to_be_disabled()
                    await page.locator("#externalPaid").check()
                    await expect(page.locator("#payOk")).to_be_enabled()
                    print("restart", width, fault or ("offline" if offline else "online"), mode, round(asyncio.get_running_loop().time()-start, 2), flush=True)
                    if offline:
                        draft = await page.evaluate("App.pos.cart")
                        if width == 1440:
                            # Simulate loss of tab storage on reload, before any app code.
                            await page.add_init_script("sessionStorage.removeItem('icase_reload_draft')")
                            assert await page.evaluate("""async()=>{
                                const db=await App.posCache.database();
                                const request=db.transaction('register').objectStore('register').get(window.name);
                                return new Promise(resolve=>request.onsuccess=()=>resolve(!!request.result));
                            }""")
                        await page.reload(wait_until="commit")
                        await page.wait_for_function("window.App?.restoredPos && App.posStartup === null")
                        await expect(page.locator("#tPay")).to_be_visible()
                        restored = await page.evaluate("App.pos.cart")
                        if restored != draft or len(draft) != 1:
                            fields = sorted({key for old,new in zip(draft,restored)
                                             for key in old.keys() | new.keys()
                                             if key not in old or key not in new or old[key] != new[key]})
                            state = await page.evaluate("""() => ({
                                navigation:performance.getEntriesByType('navigation')[0]?.type,
                                shift:!!App.openShift(), ready:App.posOperationsReady(),
                                restored:!!App.ui.posParkNotice, pending:!!document.querySelector('[data-act=posCheckSale]')
                            })""")
                            raise AssertionError(f"Offline reload {width}px: {len(draft)} -> {len(restored)} lines, changed fields {fields}, {state}")
                        await page.locator("#tPay").click()
                        await page.locator("[data-act=payOne][data-id=sbp]").click()
                        await expect(page.locator("#externalPaid")).not_to_be_checked()
                        await expect(page.locator("#payOk")).to_be_disabled()
                        assert not await page.evaluate("window.cashierReads.length")
                        print("offline reload", width, "draft retained, confirmation reset", flush=True)
                finally:
                    server.shell_fault = None
                    release.set()
                    await ctx.close()

            await restart(False)
            await restart(False, "/js/config.js", "next-release")
            await restart(False, mode="stalled-api")
            for path in ("/", "/js/config.js"):
                for mode in ("partial", "503", "portal"):
                    await restart(False, path, mode)
            await restart(True)
            await restart(False, mode="denied")


async def check_browser(origin, assets, directory, server):
    async with async_playwright() as playwright:
        await check_shell_restart(playwright, origin, server)
        await check_pin(playwright, origin)
        await check_restart(playwright, origin)
        browser = await playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        await check_offline_checkout(browser, origin)
        await check_reconnect_during_sync(browser, origin)
        await check_till(browser, origin)
        await check_early_cart(browser, origin, assets)
        await check_cold_start(browser, origin, assets)
        remote_search = await browser.new_page(service_workers="block")
        await remote_search.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await remote_search.goto(origin + "/?ws=pos&holdCatalogue#pos", wait_until="commit")
        await remote_search.wait_for_function(
            """typeof window.releaseCatalogue === 'function' && window.cashierReads?.includes('stock')""", timeout=12000
        )
        live_query = remote_search.locator("#posQ")
        for search in ("Чехол", "123456789012347", "100101"):
            await live_query.fill(search, timeout=10000)
            await expect(remote_search.locator("#posPick")).to_contain_text("Чехол для кассы · Чехлы · в наличии: 2 шт")
        assert await remote_search.evaluate("window.cashierReads.includes('pos_opening_search')")
        await expect(remote_search.locator("#pos-panel-cart")).to_have_count(0)
        await remote_search.evaluate("window.changeStock(1)")
        await live_query.fill("Чехол")
        await expect(remote_search.locator("#posPick")).to_contain_text("Чехол для кассы · Чехлы · в наличии: 1 шт")
        await live_query.press("Enter")
        await live_query.evaluate("el => el.setSelectionRange(2,2)")
        await remote_search.evaluate("window.releaseCatalogue()")
        await expect(remote_search.locator("#pos-panel-cart")).to_be_visible()
        await expect(live_query).to_have_value("Чехол")
        await expect(live_query).to_be_focused()
        assert await live_query.evaluate("el => el.selectionStart") == 2
        await expect(remote_search.locator(".clist")).not_to_contain_text("Чехол для кассы")
        await expect(remote_search.locator("#posPick")).to_contain_text("Чехол для кассы · Чехлы · в наличии: 1 шт")
        assert await remote_search.evaluate("window.cashierReads.filter(name => name === 'stock').length === 2")
        await remote_search.close()
        changed_imei = await browser.new_page(service_workers="block")
        await changed_imei.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await changed_imei.goto(origin + "/?ws=pos&holdCatalogue#pos", wait_until="commit")
        await changed_imei.wait_for_function(
            """typeof window.releaseCatalogue === 'function' && window.cashierReads?.includes('units')""", timeout=12000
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
            """typeof window.releaseContext === 'function' && window.cashierReads?.includes('pos_startup_context')""", timeout=12000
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
              .every(name => window.cashierReads?.includes(name))""", timeout=12000
        )
        await slow_setup.locator("#posQ").fill("123456789012347")
        await expect(slow_setup.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        await expect(slow_setup.locator("#pos-panel-cart")).to_have_count(0)
        await slow_setup.evaluate("window.releaseColumnMap()")
        await expect(slow_setup.locator("#pos-panel-cart")).to_be_visible()
        await slow_setup.close()
        recovery = await browser.new_page(service_workers="block")
        await recovery.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await recovery.goto(origin + "/?ws=pos&recoverPassword#pos", wait_until="commit")
        await recovery.wait_for_function("typeof window.finishRecovery === 'function'")
        await recovery.evaluate("window.finishRecovery()")
        await expect(recovery.locator("#lgPass2")).to_be_visible(timeout=10000)
        await recovery.close()
        slow_data = await browser.new_page(service_workers="block")
        await slow_data.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await slow_data.goto(origin + "/?ws=pos&holdSales#pos", wait_until="commit")
        await slow_data.wait_for_function("typeof window.releaseSales === 'function'")
        await slow_data.wait_for_function("typeof App.ACT.posPay === 'function'")
        await slow_data.locator("#posQ").fill("Чехол")
        await expect(slow_data.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        await expect(slow_data.locator("#pos-panel-cart")).to_be_visible()
        await slow_data.locator("#posPick [data-pick]").first.click()
        await expect(slow_data.locator(".clist")).to_contain_text("Чехол")
        await slow_data.keyboard.press("F9")
        await slow_data.locator("#externalPaid").check()
        await expect(slow_data.get_by_role("dialog").locator("#payOk")).to_be_enabled()
        await slow_data.get_by_role("dialog").get_by_role("button", name="Отмена", exact=True).click()
        await expect(slow_data.get_by_text("Загружаем историю продаж…")).to_be_visible()
        await slow_data.evaluate("window.releaseSales()")
        await expect(slow_data.get_by_text("Загружаем историю продаж…")).to_have_count(0)
        await slow_data.close()

        stock_error = await browser.new_page(service_workers="block")
        await stock_error.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await stock_error.goto(origin + "/?ws=pos&flakyStock&holdSales#pos", wait_until="commit")
        await expect(stock_error.get_by_text("Не удалось загрузить каталог кассы.")).to_be_visible()
        await expect(stock_error.locator("#posQ")).to_have_count(0)
        await stock_error.get_by_role("button", name="Повторить запрос").click()
        await stock_error.locator("#posQ").fill("Чехол")
        await expect(stock_error.locator("#posPick")).to_contain_text("в наличии: 2 шт")
        await expect(stock_error.locator("#pos-panel-cart")).to_be_visible()
        await expect(stock_error.get_by_text("Загружаем историю продаж…")).to_be_visible()
        await stock_error.evaluate("window.releaseSales()")
        await expect(stock_error.get_by_text("Загружаем историю продаж…")).to_have_count(0)
        await stock_error.close()

        holds = await browser.new_page(service_workers='block', viewport={'width':390,'height':850})
        await holds.goto(origin+'/?ws=pos&seller&openShift#pos', wait_until='commit')
        await holds.wait_for_function("window.App?.posStartup===null && typeof window.emitChange==='function'")
        await holds.evaluate("changeHolds(1);emitChange({table:'products',new:{id:'product'}})")
        await holds.wait_for_function("App.freeQty(App.S.products[0],'wh')===1")
        assert await holds.evaluate('App.S.preorders.length===0')
        await holds.evaluate("changeStock(9);window.holdsError='Недоступны резервы';App.reload(['products'])")
        await expect(holds.get_by_text('Не удалось загрузить каталог кассы.')).to_be_visible()
        assert await holds.evaluate("App.S.products[0].stock.wh===2 && !App.posOperationsReady()")
        await holds.evaluate('window.holdsError=null')
        await holds.get_by_role('button',name='Повторить запрос').click()
        await mobile_search(holds)
        await holds.locator('#posQ').fill('100101')
        await expect(holds.locator('#posPick')).to_contain_text('в наличии: 8 шт')
        await holds.close()

        shift_error = await browser.new_page(service_workers="block")
        await shift_error.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        await shift_error.route(origin + "/" + assets[-1], lambda route: route.fulfill(status=503, body=""))
        await shift_error.goto(origin + "/?ws=pos&flakyShifts#pos", wait_until="commit")
        await shift_error.wait_for_function("window.App?.posStartup === null")
        await expect(shift_error.locator("#posQ")).to_be_visible()
        await expect(shift_error.locator("[data-act=openShiftDlg]")).to_have_count(0)
        await shift_error.locator("#posQ").fill("100101")
        await expect(shift_error.locator("#posPick [data-pick]")).to_have_count(0)
        await shift_error.evaluate('App.ACT.posAdd("product"); App.ACT.openShiftDlg()')
        assert await shift_error.evaluate("App.pos.cart.length") == 0
        await expect(shift_error.get_by_role("dialog")).to_have_count(0)
        await shift_error.get_by_role("button", name="Повторить запрос").click()
        await expect(shift_error.locator("#pos-panel-cart")).to_be_visible()
        await expect(shift_error.locator("#banner")).to_contain_text("Не удалось загрузить остальные разделы")
        await shift_error.close()
        page = await browser.new_page(viewport={"width":1440,"height":900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        release_font = asyncio.Event()
        font_requested = asyncio.Event()

        async def font(route):
            if "/js/vendor/fonts/type.css" in route.request.url:
                font_requested.set()
                await release_font.wait()
            await route.fulfill(content_type="text/css", body="")

        await page.route("**/js/vendor/fonts/type.css*", font)
        try:
            await page.goto(origin + "/?ws=pos#pos", wait_until="commit")
            await asyncio.wait_for(font_requested.wait(), timeout=12)
            await expect(page.locator("#posQ")).to_be_visible(timeout=5000)
            await page.locator("#posQ").fill("Чехол")
            await expect(page.locator("#pos-panel-catalog").get_by_role("button", name=re.compile("Чехол для кассы")).first).to_be_visible()
        finally:
            release_font.set()

        await page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=20000)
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
        await page.wait_for_function("window.App?.posStartup === null")
        for path in next_assets:
            if path.startswith("js/runtime-"):
                assert server.requests["/" + path] >= 1, server.requests
        assert not errors, errors

        printing_vendor = next(src for src in next_assets if src.startswith("js/vendor/qrcode.js?"))
        checkout = next(src for src in next_assets if src.startswith("js/runtime-pos-"))
        cart = next(src for src in next_assets if src.startswith("js/runtime-cart-"))
        for number, src in enumerate((next_assets[-1], printing_vendor, checkout, cart)):
            attempts = []

            async def fail_once(route):
                attempts.append(route.request.url)
                if len(attempts) == 1:
                    await route.fulfill(status=503, body="")
                else:
                    await route.continue_()

            retry = await browser.new_page(service_workers="block", viewport={"width":1440,"height":900})
            await retry.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
            await retry.route(origin + "/" + src, fail_once)
            retry_path = f"/?ws=pos&test=shell-retry-{number}"
            await retry.goto(origin + retry_path + "#pos", wait_until="commit")
            await expect(retry.locator("#pos-panel-cart")).to_be_visible(timeout=10000)
            await retry.wait_for_function("window.App?.posStartup === null")
            assert server.requests[retry_path] == (2 if src in (checkout, cart) else 1), server.requests
            assert len(attempts) == 2, attempts
            await retry.close()

        # History cases must not inherit the worker update from the version test.
        await page.close()

        async def history_page(suffix):
            tab = await browser.new_page(service_workers="block", viewport={"width":1440,"height":900})
            tab.set_default_timeout(8000)
            tab.on("pageerror", lambda error: errors.append(str(error)))
            await tab.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
            await tab.goto(origin + "/?ws=pos&holdHistory" + suffix + "#pos", wait_until="commit")
            return tab

        page = await history_page("")
        await expect(page.locator("#posQ")).to_be_visible(timeout=12000)
        await page.select_option('#tMode','all')
        await page.locator("#plist").get_by_role("button",name=re.compile("Чехол для кассы")).click()
        draft = page.locator("#pos-panel-cart").get_by_text("Чехол для кассы",exact=True)
        await expect(draft).to_be_visible()
        await page.mouse.move(3, 100)
        await expect(page.locator("#rail")).to_have_class(re.compile(r"\brail-peek\b"))
        await page.locator("#navlist a[href='#sales']").click()
        await expect(page.get_by_text("Загружаем данные раздела…",exact=True)).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await expect(page.get_by_text("Загружаем данные раздела…",exact=True)).to_have_count(0)
        await expect(page.get_by_role("heading",name="Продажи",exact=True)).to_be_visible()
        await page.mouse.move(3, 100)
        await expect(page.locator("#rail")).to_have_class(re.compile(r"\brail-peek\b"))
        await page.locator("#navlist a[href='#pos']").click()
        await expect(draft).to_be_visible()

        await page.close()
        page = await history_page("&check=client")
        await expect(page.locator("#posQ")).to_be_visible()
        await page.locator('[data-act=tSection][data-id=customer]').click()
        await page.locator("#posPhone").fill("9000000000")
        await page.get_by_role("button",name="Карточка клиента",exact=True).click()
        dialog = page.get_by_role("dialog")
        await expect(dialog.get_by_text("Загружаем напоминания…",exact=True)).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await expect(dialog.get_by_text("Контрольный звонок",exact=True)).to_be_visible()

        await page.close()
        page = await history_page("&check=search")
        await expect(page.locator("#pos-panel-cart")).to_be_visible()
        query = page.locator("#posQ")
        await query.fill("Чехол")
        # A background render may replace the input between resolving a locator and evaluating on it.
        await page.evaluate("""() => {
            const el = document.querySelector('#posQ');
            el.dataset.beforeBackground = 'yes';
            el.setSelectionRange(2, 2);
        }""")
        await expect(page.locator("#posPick")).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await page.wait_for_function("App.posStartup === null")
        await expect(query).not_to_have_attribute("data-before-background","yes")
        await expect(query).to_be_focused()
        await expect(query).to_have_value("Чехол")
        assert await query.evaluate("(el) => el.selectionStart") == 2
        await expect(page.locator("#posPick")).to_be_visible()
        assert not errors, errors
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
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                asyncio.run(check_browser(f"http://localhost:{server.server_port}", scripts, directory, server))
            finally:
                server.shutdown()
    print(f"Касса и настройки открылись с {len(scripts)} скриптами. Проверены кэш и новая версия.")

if __name__ == "__main__":
    main()

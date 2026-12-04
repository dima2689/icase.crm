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
SCRIPTS = re.compile(r'<script src="(js/[^"]+)"></script>')
MOCK_DB = """
window.supabase={createClient(){
  const point='69cd3890-5578-4228-bde5-6428708b4f48';
  const data={
    staff:{id:'owner',role:'owner',point_id:point,full_name:'Владелец'},
    settings:[{require_shift:true}],
    points:[{id:point,name:'Точка',is_active:true,cash_wh:'wh',service_wh:'wh'}],
    warehouses:[{id:'wh',name:'Склад',is_active:true,point_id:point}],
    products:[{id:'product',name:'Чехол для кассы',price:500,category_id:'case'}],
    stock:[{product_id:'product',warehouse_id:'wh',qty:2}],
    categories:[{id:'case',name:'Чехлы'}],
    customers:[{id:'client',name:'Клиент для теста',phone:'9000000000'}],
    tasks:[{id:'task',title:'Контрольный звонок',status:'open',customer_id:'client'}]
  };
  let orderReads=0;
  const query=name=>({
    select(){return this},eq(){return this},range(){return this},order(){return this},limit(){return this},
    maybeSingle(){return Promise.resolve({data:data[name]||null})},
    then(resolve){
      if(name==="evotor_receipts"&&new URLSearchParams(location.search).has("holdHistory")){
        return new Promise(release=>window.releaseHistory=()=>release({data:[]})).then(resolve);
      }
      if(name==="site_orders"&&new URLSearchParams(location.search).get("check")==="orders"){
        const order={id:"web-order",num:"С-425",woo_id:425,status:"new",created_at:"2026-12-04T10:00:00Z",
          items:[],total:100,woo_review:++orderReads>1};
        return Promise.resolve({data:[order]}).then(resolve);
      }
      return Promise.resolve({data:name==='staff'?[]:data[name]||[]}).then(resolve)
    }
  });
  return {
    auth:{getSession:async()=>({data:{session:{user:{id:'owner'}}}}),onAuthStateChange(){}},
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
            super().do_GET()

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


async def check_browser(origin, assets, directory, server):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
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

        # Keep the asset server unavailable: both routes must work from the built shell cache.
        await page.goto(origin + "/?ws=pos#orders", wait_until="commit")
        await expect(page.get_by_role("heading", name="Приём с сайта", exact=True)).to_be_visible()
        await expect(page.get_by_text("Приём заказов выключен.", exact=True)).to_be_visible()
        await page.goto(origin + "/?ws=pos#stock", wait_until="commit")
        await page.locator('#view [data-act="openProduct"][data-id="product"]').first.click()
        await expect(page.get_by_role("region", name="Фото товара", exact=True)).to_be_visible()
        await expect(page.locator('#productPhotoEditor input[type="file"]').first).to_be_attached()
        await page.keyboard.press("Escape")
        assert all(server.requests[path] == count for path, count in counts.items()), server.requests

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
        await expect(page.locator("#posQ")).to_be_visible()
        for path in next_assets:
            if path.startswith("js/runtime-"):
                assert server.requests["/" + path] >= 1, server.requests
        assert not errors, errors

        runtime = next(path for path in next_assets if path.startswith("js/runtime-"))
        server.fail_once.add("/" + runtime)
        retry = await browser.new_page(service_workers="block", viewport={"width":1440,"height":900})
        await retry.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
        retry_path = "/?ws=pos&test=shell-retry"
        await retry.goto(origin + retry_path + "#pos", wait_until="commit")
        await expect(retry.locator("#posQ")).to_be_visible(timeout=10000)
        assert server.requests[retry_path] == 2, server.requests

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

        await page.goto(origin + "/?ws=pos&holdHistory&check=orders#pos", wait_until="commit")
        await expect(page.locator("#posQ")).to_be_visible()
        await page.evaluate("location.hash='orders'")
        await expect(page.get_by_text("Загружаем данные раздела…",exact=True)).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await expect(page.locator("#view").get_by_text("С-425 · Без имени", exact=True)).to_be_visible()
        await page.get_by_role("button", name="Обновить", exact=True).click()
        await expect(page.locator("#view").get_by_text("Заказ изменён на сайте", exact=True)).to_be_visible()
        await expect(page.get_by_role("status").filter(has_text="Список обновлён")).to_be_visible()

        await page.goto(origin + "/?ws=pos&holdHistory&check=client#pos", wait_until="commit")
        await expect(page.locator("#posQ")).to_be_visible()
        await page.locator("#posPhone").fill("9000000000")
        await page.get_by_role("button",name="Карточка клиента",exact=True).click()
        dialog = page.get_by_role("dialog")
        await expect(dialog.get_by_text("Загружаем напоминания…",exact=True)).to_be_visible()
        await page.evaluate("window.releaseHistory()")
        await expect(dialog.get_by_text("Контрольный звонок",exact=True)).to_be_visible()

        await page.goto(origin + "/?ws=pos&holdHistory&check=search#pos", wait_until="commit")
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
    print(f"Проверены касса, настройки, заказы и редактор фото: {len(scripts)} скриптов, кэш и новая версия.")

if __name__ == "__main__":
    main()

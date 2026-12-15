"""Exercise the bundled price analysis screen with isolated market and write fixtures."""
from collections import Counter
from functools import partial
from http.server import ThreadingHTTPServer
import os
from pathlib import Path
import tempfile
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from startup_assets import Handler, stage


def main():
    errors=[]
    with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
        root=Path(tmp)
        stage(root,"stock-100")
        with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=root)) as server:
            server.requests=Counter()
            server.unavailable=set()
            Thread(target=server.serve_forever,daemon=True).start()
            browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
            try:
                for w in (320,390,1024,1440):
                    p=browser.new_page(viewport={'width':w,'height':800},is_mobile=w<500,has_touch=w<500,service_workers='block')
                    p.set_default_timeout(8000)
                    p.on('pageerror',lambda e:errors.append(str(e)))
                    p.route('**/*',lambda r:r.continue_() if urlsplit(r.request.url).hostname=='localhost' else r.abort())
                    p.goto(f'http://localhost:{server.server_port}/?ws=crm&openShift#pricing')
                    p.wait_for_selector('#paSearchQ')
                    p.evaluate("""()=>{
                      window.saved=[];
                      App.api.update=async(table,id,patch)=>{saved.push([table,id,patch.price]);App.byId(table,id).price=patch.price};
                      App.reload=async()=>true;
                      const s=App.S;
                      s.products=Array.from({length:4},(_,i)=>({...s.products[0],name:'Смартфон '+i+' 256 GB '+ 'AlpineBlue'.repeat(5),id:'item'+i,price:1000000,stock:{wh:20}}));
                      Object.assign(App.marketCatalog,{loaded:true,loading:false,error:'',sourceAt:'2026-12-14T20:36:00Z'});
                      App.matchMarketForProduct=()=>({iphoriya:{price:901990,shop:'iPhoriya',inStock:true},exactColor:true,
                        advice:{refShop:'iPhoriya',equalPrice:901990,raisePrice:902090,lowerPrice:901890,suggestAction:'equal'}});
                      App.ui.paFilter='all';App.render();
                    }""")
                    p.locator('.pa-breakdown summary,.pa-suggestions summary').first.click()
                    assert p.evaluate('saved.length===0')
                    p.locator('[data-act=paQuickSet][data-id="item0|901990"]').first.click()
                    p.wait_for_function("saved.length===1")
                    assert p.evaluate('saved')==[['products','item0',901990]]
                    p.locator('[data-act=tagPick]').first.check()
                    p.locator('#paSelection summary').click()
                    assert p.locator('#stockPickCnt,[data-act=bulkEditMenuHint]').count()==0
                    assert p.locator('#paSelectedCount').inner_text()=='1'
                    assert p.locator('#stockBulkBtn').is_visible()
                    p.locator('[data-act=tagPickClear]').click()
                    assert p.evaluate('!App.ui.tagPick.size')
                    p.select_option('#paGroup','higher')
                    assert p.locator('[data-act=tagPick]').count()==3
                    p.click('#paFilters summary')
                    p.select_option('#paSortSel','name')
                    assert p.locator('#paFilters').evaluate('d=>d.open')
                    p.click('#paActions summary')
                    p.wait_for_selector('#paActions .pa-extras')
                    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    print(w,'price edit, batch controls, filters, no page overflow OK',flush=True)
                    p.close()
            finally:
                browser.close()
                server.shutdown()
    assert not errors,errors


if __name__=="__main__":
    main()

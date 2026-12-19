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


def check_comparison(p):
    p.evaluate("""()=>{
      const rows=App.S.products;
      rows[0].name='Телефон оранжевый';
      Object.assign(rows[0],{price:10490,cost:10000});
      Object.assign(rows[1],{name:'Точный порог',price:10500,cost:10000});
      rows[2].price=0;
      rows[3].price=10500.01;
      App.matchMarketForProduct=product=>{
        const iphoriya={shop:'iPhoriya',price:10000,inStock:true,eligible:true,checkedAt:new Date().toISOString()};
        if(product===rows[0])return {iphoriya:{...iphoriya,inStock:false,price:8000},
          bestMarket:{shop:'Другой магазин',price:9485.75,inStock:true,eligible:true,checkedAt:new Date().toISOString()},exactColor:true};
        if(product===rows[1])return {iphoriya:{...iphoriya,usable:false,isFresh:false}};
        return {iphoriya,exactColor:true}
      };
      App.ACT.paReset()
    }""")
    rows=p.locator('.pa-mcard,.pa-table tbody tr')
    first=rows.filter(has_text='оранжевый')
    text=first.inner_text().replace('\xa0',' ')
    assert 'Другой магазин' in text and '1 004,25' in text,text
    assert 'устарел' in rows.filter(has_text='Точный порог').inner_text().lower()
    assert 'не задана' in rows.filter(has_text='Смартфон 2').inner_text().lower()
    p.select_option('#paGroup','low_margin')
    assert rows.count()==1 and 'оранжевый' in rows.first.inner_text()
    p.select_option('#paGroup','higher')
    assert rows.count()==1 and 'Смартфон 3' in rows.first.inner_text()
    p.select_option('#paGroup','all')
    first.locator('[data-act=tagPick]').check()
    if not p.is_visible('#stockBulkBtn'):
        p.click('#paSelection summary')
    p.click('#stockBulkBtn')
    p.select_option('#bkPriceMode','set')
    p.select_option('#bkRound','none')
    p.fill('#bkPriceVal','10490.25')
    preview=p.locator('#bulkPreviewBox tbody td b').last
    assert preview.inner_text().replace('\xa0',' ').startswith('10 490,25'), preview.inner_text()
    p.select_option('#bkRound','1')
    assert '10 490 ₽' in preview.inner_text().replace('\xa0',' ')
    p.click('#bulkEditRoot [data-act=close]')
    p.fill('#paSearchQ','Точный порог')
    assert not p.is_visible('#stockPickBar') and p.evaluate('App.ui.tagPick.size')==0
    p.select_option('#paGroup','higher')
    p.click('[data-act=paShowAll]')
    assert p.input_value('#paSearchQ')=='Точный порог' and rows.count()==1
    assert p.evaluate('saved.length')==1
    p.evaluate("""()=>{
      window.reads=0;
      App.api.rpc=async name=>{
        if(name!=='market_prices_search')throw Error(name);
        if(++reads<=2)throw Error('Нет связи');
        return {items:[]};
      };
      App.invalidateMarketCatalog();App.render()
    }""")
    p.wait_for_function('reads>0 && !App.marketCatalog.loading')
    assert p.evaluate('reads')==1
    assert p.input_value('#paSearchQ')=='Точный порог'
    p.click('[data-act=paRetry]')
    p.wait_for_function('reads===2 && !App.marketCatalog.loading')
    p.click('[data-act=paRetry]')
    p.wait_for_function('reads===3 && App.marketCatalog.loaded')
    assert not p.locator('[data-act=paRetry]').count()
    assert p.input_value('#paSearchQ')=='Точный порог'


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
                for w in (320,390,970,1024,1440):
                    p=browser.new_page(viewport={'width':w,'height':800},is_mobile=w<500,has_touch=w<500,service_workers='block')
                    p.set_default_timeout(8000)
                    p.on('pageerror',lambda e:errors.append(str(e)))
                    p.route('**/*',lambda r:r.continue_() if urlsplit(r.request.url).hostname=='localhost' else r.abort())
                    p.goto(f'http://localhost:{server.server_port}/?ws=crm&openShift#pricing')
                    p.wait_for_selector('#paSearchQ')
                    p.evaluate("""()=>{
                      window.saved=[];
                      App.api.update=async(table,id,patch)=>{saved.push([table,id,patch.price]);await new Promise(resolve=>window.finishWrite=resolve)};
                      App.reload=async()=>true;
                      const s=App.S;
                      s.products=Array.from({length:4},(_,i)=>({...s.products[0],name:'Смартфон '+i+' 256 GB '+ 'AlpineBlue'.repeat(5),id:'item'+i,price:1000000,stock:{wh:20}}));
                      Object.assign(App.marketCatalog,{loaded:true,loading:false,error:'',sourceAt:'2026-12-14T20:36:00Z'});
                      App.matchMarketForProduct=()=>({iphoriya:{price:901990,shop:'iPhoriya',inStock:true,eligible:true,checkedAt:new Date().toISOString()},exactColor:true,
                        advice:{allowedPrices:[901990,902090,901890],refShop:'iPhoriya',equalPrice:901990,raisePrice:902090,lowerPrice:901890,suggestAction:'equal'}});
                      App.ui.paFilter='all';App.render();
                    }""")
                    if w>=970:
                        p.emulate_media(color_scheme="dark")
                        p.evaluate("document.documentElement.dataset.rail='pinned'")
                        p.wait_for_selector('.table-scroll .pa-col-act')
                        assert p.locator('.table-scroll').evaluate("""async el=>{
                          await document.fonts.ready;
                          const visible=()=>{
                            const box=el.getBoundingClientRect();
                            const name=el.querySelector('td.pa-col-name').getBoundingClientRect();
                            const action=el.querySelector('td.pa-col-act');
                            const r=action.getBoundingClientRect();
                            return name.left>=box.left-1 && name.right<=r.left+1 && r.right<=box.right+1 &&
                              action.scrollWidth<=action.clientWidth+1;
                          };
                          if(!visible())return false;
                          // The middle columns must fit too, even with the sidebar pinned at 1024.
                          if(el.scrollWidth>el.clientWidth+1 || [...el.querySelectorAll("th,td")].some(
                            cell=>cell.scrollWidth>cell.clientWidth+1))return false;
                          el.scrollLeft=el.scrollWidth;
                          await new Promise(requestAnimationFrame);
                          return visible();
                        }"""),w
                        if os.getenv("APPEARANCE_OUTPUT"):
                            output=Path(os.environ["APPEARANCE_OUTPUT"])
                            output.mkdir(parents=True,exist_ok=True)
                            p.screenshot(path=output/f"columns-{w}.png")
                    p.locator('.pa-breakdown summary,.pa-suggestions summary').first.click()
                    assert p.evaluate('saved.length===0')
                    p.evaluate("""()=>{
                      App.reload=async()=>false;
                      const buttons=document.querySelectorAll('[data-act=paQuickSet][data-id^="item0|"]');
                      buttons[0].click();buttons[1].click();
                    }""")
                    assert p.evaluate("saved.length")==1
                    p.evaluate("finishWrite()")
                    p.wait_for_function("App.byId('products','item0').price===901990")
                    assert "обновить" in p.locator('#toast').inner_text().lower()
                    p.evaluate("App.reload=async()=>true")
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
                    check_comparison(p)
                    print(w,'price edit, batch controls, filters, no page overflow OK',flush=True)
                    p.close()
            finally:
                browser.close()
                server.shutdown()
    assert not errors,errors


if __name__=="__main__":
    main()

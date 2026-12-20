"""One store. Fake API transport, no external traffic. SQL contract in single_shop.sql."""
from crm_workflows import setup, os, sync_playwright


def check(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm&singleShop&shopPart&openShift#receive')
    p.wait_for_selector('#rcvQ')
    p.evaluate("""async()=>{
      window.writes=[];
      const call=App.api.rpc;
      App.api.rpc=async(name,args,...rest)=>{
        if(name!=='shop_publication')return call(name,args,...rest);
        const item=fixture.products.find(p=>p.id===args.p_product);
        if(args.p_enabled!==null){
          writes.push(args.p_enabled);
          item.on_site=args.p_enabled;
          if(window.lost){window.lost=false;throw Error('offline')}
        }
        return {eligible:item.id!=='part',selected:!!item.on_site,visible:!!item.on_site,qty:item.on_site?1:0,queue:window.qaQueue||'pending'};
      };
      await App.reload(['products']);
    }""")
    assert p.evaluate("App.rcvState().wh==='wh'")
    assert p.locator('[data-act=receiptPurpose]').count()==2
    p.evaluate("location.hash='showcase'")
    p.fill('#webSearch','Чехол')
    p.click('.web-entry[data-id=product]')
    assert 'Чехол' in p.inner_text('.shop-card h3')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1 && document.querySelector("#modal").scrollWidth<=document.querySelector("#modal").clientWidth+1')
    p.evaluate('window.lost=true')
    p.click('[data-act=publishItem]')
    p.wait_for_selector('[data-act=publishItem][data-enable=false]')
    assert p.evaluate("writes") == [True]
    assert 'В очереди на отправку' in p.inner_text('.web-choice')
    p.click('#modal [data-act=close]')
    p.evaluate("window.qaQueue='error'")
    p.click('.web-entry[data-id=product]')
    p.wait_for_selector('[data-act=publishItem][data-enable=false]')
    assert 'Ошибка отправки' in p.inner_text('.web-choice')
    assert 'опубликован' not in p.inner_text('#modal').lower()
    print('PASS Woo queue error without publication claim',width,flush=True)
    p.evaluate("window.qaQueue='pending'")
    p.click('[data-act=publishItem]')
    p.wait_for_selector('[data-act=publishItem][data-enable=true]')
    assert p.evaluate("writes") == [True,False]
    p.click('[data-act=shopProductDetails]')
    p.wait_for_selector('#pName')
    assert not p.locator('#pSite').count()
    assert p.evaluate("App.whOpts().every(([id])=>!App.reserveWh(id))")
    p.click('#modal [data-act=close]')
    p.select_option('#webFilter','selected')
    assert p.locator('.web-entry').count()==0
    p.click('.web-shop [href="#orders"]')
    p.wait_for_function("App.ui.view==='orders'")
    p.evaluate("location.hash='showcase'")
    p.click('.web-shop [data-id=site]')
    p.wait_for_selector('#ssOrders',state='attached',timeout=4000)
    assert p.locator('.sswh').count()==0
    p.evaluate("location.hash='receive'")
    p.click('[data-act=receiptPurpose][data-id=svc]')
    assert p.locator('#rcvQ').get_attribute('placeholder').startswith('Деталь')
    p.fill('#rcvQ','56781234')
    p.press('#rcvQ','Enter')
    p.wait_for_selector('.rcv-line-title')
    assert p.is_disabled('[data-act=receiptPurpose][data-id=wh]')
    p.click('.rcv-line-title [data-act=openProduct]')
    assert p.inner_text('.shop-card h3')=='Дисплей'
    assert not p.locator('[data-act=publishItem]').count()
    p.click('#modal [data-act=close]')
    p.reload()
    p.wait_for_selector('[data-act=receiptPurpose][data-id=svc][aria-pressed=true]')
    assert p.evaluate("App.rcvState().wh==='svc' && App.rcvState().lines[0].productId==='part'")
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    p.close()
    assert not errors, errors
    print(width,'purpose OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for w in [390,1440,320]:
            check(b,w)
        for role in ['seller','master']:
            errors=[]
            p=setup(b,390,role,errors,'/?ws=crm&singleShop&shopPart&openShift#showcase')
            p.wait_for_function("window.App && App.me && !!App.me.id")
            assert p.evaluate("!App.navAllowed('showcase','crm')")
            assert not p.locator('.web-entry').count()
            p.close()
            assert not errors, errors
        b.close()

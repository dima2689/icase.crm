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
        return {eligible:item.id!=='part',selected:!!item.on_site,visible:!!item.on_site,qty:item.on_site?1:0,queue:'pending'};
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


def check_catalog(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm&singleShop&openShift#stock')
    p.wait_for_selector('#stockQ')
    p.evaluate("""()=>{
      const base=App.byId('products','product');
      App.S.categories.push({id:'acc',name:'Аксессуары'},
        {id:'leaf',parentId:'acc',name:'Защитные чехлы и аксессуары для смартфонов с дополнительной защитой углов'});
      for(let i=0;i<36;i++)App.S.products.push({...base,id:'qa'+i,sku:'SKU-'+i,
        name:'Кожаный чехол '+String(i).padStart(2,'0')+' для смартфона '+('ДлиннаяМодификация'.repeat(3)),
        categoryId:i<28?'leaf':'acc',photos:[],stock:{...base.stock}});
      App.render();
    }""")
    p.fill('#stockQ','Кожаный')
    p.wait_for_function('App.ui.stockFilteredIds.length===36')
    p.click('#stockFilterButton')
    p.select_option('#sf_cat','leaf')
    assert p.evaluate("!App.ui.sf.cat && App.ui.stockFilteredIds.length===36")
    apply=p.get_by_role('button',name='Применить',exact=True)
    assert apply.evaluate("""b=>{
      const r=b.getBoundingClientRect();
      return r.bottom<=innerHeight && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b;
    }"""),(width,apply.bounding_box())
    apply.click()
    p.wait_for_function('App.ui.stockFilteredIds.length===28')
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    row=p.locator('.rowlink[data-act=openProduct][data-id=qa17]').first
    row.evaluate("el=>el.scrollIntoView({block:'center'})")
    top=row.bounding_box()['y']
    row.click()
    p.wait_for_selector('#modal:visible')
    p.keyboard.press('Escape')
    p.wait_for_selector('#scrim',state='hidden')
    assert abs(row.bounding_box()['y']-top)<2
    p.click('#stockFilterButton')
    p.select_option('#sf_cat','acc')
    p.keyboard.press('Escape')
    assert p.evaluate("App.ui.sf.cat==='leaf' && App.ui.stockFilteredIds.length===28")
    p.click('[data-act=sfQuickReset]')
    assert p.input_value('#stockQ')=='Кожаный'
    assert p.evaluate("!App.ui.sf.cat && App.ui.stockFilteredIds.length===36")
    p.close()
    assert not errors,errors
    print('PASS catalog filters, search and return',width,flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for w in [360,390,1440]:
            check_catalog(b,w)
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

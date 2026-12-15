"""Offline fixtures only. Exercise sidebar, new warehouse, transfer and deletion."""
from crm_workflows import setup, os, sync_playwright


def visit(page, width, view):
    if width < 761:
        page.locator('.top .menu-btn').click()
    else:
        page.mouse.move(4,80)
    page.locator(f'#navlist a[href="#{view}"]').click()
    page.wait_for_function('v=>App.ui.view===v',arg=view)
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')


def check(browser, width):
    errors=[]
    for ws,home in [('crm','dashboard'),('pos','pos')]:
        p=setup(browser,width,'owner',errors,f'/?ws={ws}&openShift#{home}')
        visit(p,width,'repairs')
        assert p.locator('.rd-tabs button').all_text_contents()==['Главная','Заказы','Доска'],p.url
        assert p.evaluate("App.ws==='service'")
        p.locator('.rd-tabs [data-id=list]').click()
        visit(p,width,'repairs')
        p.wait_for_selector('.rd-ring')
        p.locator('.rd-tabs [data-id=board]').click()
        visit(p,width,'clients')
        visit(p,width,'repairs')
        p.locator('[data-act=rdGo][data-id=stock]').click()
        p.wait_for_selector('#serviceCategory',state='attached')
        p.wait_for_selector('#serviceRows')
        p.close()
    p=setup(browser,width,'owner',errors,'/?ws=inventory&pilot&openShift#docs')
    p.wait_for_selector('#docWh')
    assert not p.locator('#view .workflow-segmented').count()
    p.close()
    p=setup(browser,width,'owner',errors)
    visit(p,width,'stock')
    assert not p.locator('.wh-nav-strip').count()
    visit(p,width,'docs')
    assert not p.locator('.wh-nav-strip').count()
    p.evaluate("""()=>{
      window.saved=[];window.deleted=[];
      App.api.insert=async(table,data)=>{
        if(table!=='warehouses')throw Error(table);
        App.S.warehouses.push({id:'extra',name:data.name,active:true});
        return {id:'extra'};
      };
      App.api.audit=App.reload=async()=>true;
      App.api.rpc=async(fn,args)=>{
        if(fn!=='delete_warehouse')throw Error(fn);
        deleted.push(args.p_id);
        App.S.warehouses=App.S.warehouses.filter(w=>w.id!==args.p_id)
      };
      App.api.doc=async(head,lines,post)=>{saved.push({head,lines,post});return {id:'doc',num:'QA'}}
    }""")
    p.locator('#view [data-act=whForm]:not([data-id])').click()
    p.fill('#wName','Запасной')
    p.click('[data-act=whSave]')
    p.wait_for_function("document.querySelector('#docWh').value==='extra'")
    # The same SKU exists in two warehouses. Opening it via its name must keep the source.
    p.evaluate("""()=>{
      App.byId('products','product').stock.extra=3;
      App.S.movements.push({whId:'wh',productName:'Только первый',qty:1,type:'in'});
      App.render();
    }""")
    p.click('#view .whr-main')
    p.click('#modal [data-act=quickDoc][data-id="transfer|product"]')
    assert p.input_value('#dFrom')=='extra'
    p.select_option('#dFrom','wh')
    assert p.input_value('#dTo')!='wh'
    p.keyboard.press('Escape')
    p.click('#view [data-act=docsTab][data-id=moves]')
    assert 'Только первый' not in p.inner_text('#view')
    p.select_option('#docWh','wh')
    assert 'Только первый' in p.inner_text('#view')
    p.click('#view [data-act=docsTab][data-id=balance]')
    p.evaluate("delete App.byId('products','product').stock.extra")
    p.locator('#view [data-act=whDoc][data-id="transfer|wh|product"]').click()
    assert p.input_value('#dFrom')=='wh'
    assert not p.locator('#dTo option[value=wh]').count()
    p.select_option('#dTo','extra')
    p.fill('#lq0','100')
    p.click('[data-act=docPost]')
    assert not p.evaluate('saved.length')
    p.fill('#lq0','1')
    p.click('[data-act=docPost]')
    p.wait_for_function('saved.length===1')
    head=p.evaluate('saved[0].head')
    assert head['wh_from']=='wh' and head['wh_to']=='extra'
    # The mock does not persist documents. The database suite covers used warehouses.
    p.select_option('#docWh','extra')
    p.click('#view [data-act=whForm][data-id=extra]')
    p.click('#modal [data-act=whDelete]')
    assert not p.evaluate('deleted.length')
    p.click('#modal [data-act=whDelete]')
    p.wait_for_function("!document.querySelector('#docWh option[value=extra]')")
    assert p.evaluate('deleted')==['extra']
    for warehouse in ['svc','wh']:
        p.select_option('#docWh',warehouse)
        p.click('[data-act=whMore]')
        p.click('[data-act=whNewItem]')
        p.wait_for_selector('#niName')
        assert p.input_value('#rcvWh')==warehouse
        assert p.locator('#niSer').is_visible()==(warehouse=='wh')
        p.keyboard.press('Escape')
        p.click('[data-act=rcvTab][data-id=history]')
        p.click('[data-act=rcvDocuments]')
        p.wait_for_selector('#docQ')
        assert p.input_value('#docWh')==warehouse
    assert not errors,errors
    p.close()
    print(width,'OK',flush=True)


def stock_screens(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=service&openShift#stock')
    p.wait_for_selector('#serviceRows')
    assert not p.locator('#serviceStockQ').is_visible()
    assert p.locator('[data-act=serviceDoc][data-id=in]').is_visible()
    assert p.locator('[data-act=serviceDoc][data-id=transfer]').is_visible()
    p.evaluate("""()=>{
      App.S.products.push({id:'part',name:'Аккумулятор '+'Оригинал'.repeat(12),stock:{svc:2},price:45600});
      App.render()
    }""")
    p.fill('#serviceStockQ','нет такого')
    p.click('[data-act=serviceReset]')
    assert p.locator('.service-part').count()==1
    p.locator('#serviceTransfer summary').click()
    assert p.locator('[data-act=serviceDoc][data-id=back]').is_visible()
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.evaluate("App.changeWorkspace('crm','stock')")
    p.wait_for_function("App.ws==='crm' && !!document.querySelector('.stock-mode')")
    p.evaluate("""()=>{
      const s=App.S;
      s.products=Array.from({length:265},(_,i)=>({...s.products[0],id:'p'+i,
        name:(i===0?'iPad':i===1?'iPhone':'Модель')+' '+i,price:i<2?10000:9000,cost:7800,stock:{wh:i?1:0}}));
      Object.assign(App.marketCatalog,{loaded:true,loading:false});
      App.matchMarketForProduct=()=>({iphoriya:{price:9000,inStock:true,shop:'iPhoriya'},exactColor:true});
      App.ACT.sfMode('pricing');
    }""")
    items=p.locator('.pa-mcard,.pa-table tbody tr')
    items.first.wait_for()
    p.wait_for_function("()=>{const el=document.querySelector('.pa-mcard,.pa-table tbody tr');return el?.offsetHeight>0 && el.getBoundingClientRect().top<350}")
    assert items.count()==250
    if width==320:
        # Wider fallback fonts must not move the navigation to a second row.
        style=p.add_style_tag(content="""
          #view .pa-nav button, #view .pa-tools summary, #view #paGroup,
          #view .pa-group span { font-family:monospace!important; font-size:16px!important }
        """)
        assert p.locator('.pa-nav button').evaluate_all("buttons=>new Set(buttons.map(b=>b.offsetTop)).size===1")
        assert p.locator('.pa-group span').evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        assert p.locator('#paFilters summary').get_attribute('aria-label')=='Фильтры'
        assert items.first.bounding_box()['y']<350
        style.evaluate("el=>el.remove()")
    p.click('[data-act=paMore]')
    assert items.count()==265
    p.fill('#paSearchQ','iPad')
    assert items.count()==1
    p.click('#paActions summary')
    assert '1' in p.inner_text('[data-act=paSelectOverpriced]')
    p.click('[data-act=paSelectOverpriced]')
    assert p.evaluate('[...App.ui.tagPick]')==['p0']
    p.fill('#paSearchQ','нет такой модели')
    p.click('.pa-empty [data-act=paReset]')
    assert items.count()==250
    p.select_option('#paGroup','higher')
    assert items.count()==2
    p.click('#paFilters summary')
    p.select_option('#paStockSel','in')
    assert items.count()==1 and 'iPhone' in items.first.inner_text()
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.locator('[data-act=sfMode][data-id=products]').click()
    p.wait_for_selector('#stockBody')
    assert not errors,errors
    p.close()
    print(width,'stock screens OK',flush=True)



if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [390,1440,320]:
            stock_screens(b,width)
            check(b,width)
        b.close()

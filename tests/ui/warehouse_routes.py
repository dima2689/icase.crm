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
        p.wait_for_selector('#serviceCategory')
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


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [390,1440,320]:
            check(b,width)
        b.close()

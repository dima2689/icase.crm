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


def management(browser,width):
    errors=[]
    p=setup(browser,width,'manager',errors,'/?ws=crm#settings')
    p.wait_for_selector('.settings-grid')
    if p.locator('#settingsSection').is_visible():
        p.select_option('#settingsSection','points')
    else:
        p.click('[data-act=settingsTab][data-id=points]')
    p.evaluate("""()=>{
      App.api.audit=App.reload=async()=>true;
      window.changes=[];
      App.api.update=async(table,id,data)=>{
        changes.push([table,id,data]);
        if(table==='warehouses')App.byId(table,id).active=data.is_active;
      };
      App.api.insert=async(table,data)=>{
        App.S.warehouses.push({id:data.id,name:data.name,active:data.is_active,pointId:data.point_id});
        return {id:data.id}
      };
      App.api.rpc=async()=>{throw Error('Со складом связаны документы или товары. Его можно отключить')};
    }""")
    assert p.is_visible('#navBack')
    p.click('[data-act=whForm][data-id=svc]')
    assert not p.is_visible('#navBack')
    p.click('[data-act=whDelete]')
    p.click('[data-act=whReplacement]')
    assert p.input_value('#wKind')=='Сервис'
    p.fill('#wName','Резерв сервиса')
    p.click('[data-act=whSave]')
    assert p.locator('#ptSrv option:checked').inner_text()=='Резерв сервиса'
    assert p.input_value('#ptCash')=='wh'
    assert not p.evaluate('changes.length')
    p.keyboard.press('Escape')
    item='#view [data-act=whForm]:has-text("Резерв сервиса")'
    p.click(item)
    p.click('[data-act=whDelete]')
    p.click('[data-act=whConfirmDelete]')
    assert 'документы' in p.inner_text('#whRemoval')
    assert not p.evaluate('changes.length')
    p.click('[data-act=whPrepareArchive]')
    p.click('[data-act=whSave]')
    assert not p.locator(item).count()
    p.click('[data-act=whArchiveToggle]')
    p.click(item)
    p.check('#wAct')
    p.click('[data-act=whSave]')
    assert p.evaluate('changes.map(c=>c[2].is_active)')==[False,True]
    p.click(item)
    p.evaluate("""()=>{
        App.api.rpc=async()=>{throw Object.assign(Error("Нет связи"),{transport:true})};
        App.reload=async()=>false
    }""")
    p.click('[data-act=whDelete]')
    p.click('[data-act=whConfirmDelete]')
    assert 'не подтверждено' in p.inner_text('#whRemoval')
    p.evaluate("""()=>{
        App.reload=async()=>{
            App.S.warehouses=App.S.warehouses.filter(w=>w.name!=='Резерв сервиса');
            return true
        };
    }""")
    p.click('[data-act=whDelete]')
    p.click('[data-act=whConfirmDelete]')
    p.wait_for_selector('#scrim',state='hidden')
    assert not p.locator(item).count()
    p.click('#navBack')
    assert p.evaluate('App.ui.setTab')=='shop'
    p.click('#navBack')
    assert p.evaluate('App.ui.view')=='dashboard'
    assert not p.is_visible('#navBack')
    assert not errors,errors
    p.close()
    print(width,'management OK',flush=True)


def batch_and_drafts(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm#receive')
    p.wait_for_selector('#rcvQ')
    p.evaluate("""()=>{
      const data=new DataTransfer();data.setData('text/plain','100101\\nUNKNOWN-222');
      document.querySelector('#rcvQ').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true}));
    }""")
    assert p.is_visible('#rcvBulkTxt')
    p.click('[data-act=rcvBulkRun]')
    assert 'UNKNOWN-222' in p.inner_text('#rcvBulkError')
    assert p.evaluate('!App.rcvState().lines.length')
    p.fill('#rcvBulkTxt','100101\n100101')
    p.click('[data-act=rcvBulkRun]')
    assert p.evaluate('App.rcvState().lines[0].qty===2')
    p.evaluate("""()=>{
      App.rcvState().draftId='one';
      App.S.docs=['one','two','three','four'].map((id,i)=>({id,type:'in',num:i===1?'Other':'QA-'+id,
        status:i===3?'posted':'draft',whTo:i===2?'svc':'wh',createdAt:'2026-01-01',lines:[]}));
      window.removed=[];App.api.rpc=async(name,args)=>{if(name==='delete_draft_docs')removed.push(args.p_doc_ids);return 1};
      App.reload=async()=>true;
      App.selectWarehouse('wh','docs');location.hash='docs';
    }""")
    p.select_option('#docStatus','draft')
    p.fill('#docQ','QA-')
    p.wait_for_function("document.querySelectorAll('tr[data-act=openDoc]').length===1")
    button=p.locator('[data-act=deleteDraftDocs]')
    button.click()
    assert p.evaluate('!removed.length')
    button.click()
    p.wait_for_function('removed.length===1')
    assert p.evaluate('removed')==[['one']]
    assert p.evaluate('!App.rcvState().draftId && App.rcvState().lines[0].qty===2')
    assert not errors,errors
    p.close()
    print(width,'batch and draft selection OK',flush=True)


def receiving_route(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm#docs')
    p.wait_for_selector('#docWh')
    p.evaluate("""()=>{
      App.S.warehouses.push({id:'extra',name:'Дополнительный',active:true});
      App.byId('products','product').stock.extra=3;
      App.S.products.push({id:'qa221',name:'QA Phone',stock:{extra:1},price:250.25,cost:120,trackSerial:true});
      App.S.units.push({id:'serial221',productId:'qa221',whId:'extra',status:'in_stock',
        imei:'490154203237518',imei2:'359999999999998',serialNo:'QA-SN-221'});
      App.render();
    }""")
    p.select_option('#docWh','extra')
    p.click('[data-act=docsTab][data-id=balance]')
    summary=p.locator('.wh-balance .stock-summary')
    for term,n,qty in [('missing-221',0,0),('QA-SN-221',1,1),('359999999999998',1,1),('',2,4)]:
        p.fill('.whQ',term)
        assert f'{n} поз.' in summary.text_content() and f'{qty} шт.' in summary.text_content(),summary.text_content()
        assert p.locator('.whr:visible').count()==n
        if n==1:
            assert '250,25' in summary.text_content()
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    p.click('.wh-buttons [data-id="in|extra"]')
    p.wait_for_selector('#rcvQ')
    assert p.evaluate("App.rcvState().wh==='extra'")
    p.fill('#rcvQ','100101')
    p.press('#rcvQ','Enter')
    p.wait_for_function('App.rcvState().lines.length===1')
    p.evaluate("App.shopReceive('wh')")
    assert p.evaluate("App.rcvState().wh==='extra' && App.rcvState().lines.length===1")
    assert not errors,errors
    p.close()
    p=setup(browser,width,'manager',errors,'/?ws=crm#receive')
    p.wait_for_selector('#rcvQ')
    p.evaluate("App.me.denied=['docPost'];App.render()")
    p.fill('#rcvQ','100101')
    p.press('#rcvQ','Enter')
    p.wait_for_function('App.rcvState().lines.length===1')
    assert not p.locator('[data-act=rcvPost]').count()
    assert p.is_enabled('[data-act=rcvDraft]')
    p.evaluate("App.ACT.quickReceive('product')")
    assert not p.locator('#fastIn').count()
    assert not errors,errors
    p.close()
    print(width,'filtered stock and receipt OK',flush=True)


def check(browser, width):
    errors=[]
    for ws,home in [('crm','dashboard'),('pos','pos')]:
        p=setup(browser,width,'owner',errors,f'/?ws={ws}&openShift#{home}')
        assert not p.locator('#navlist [href="#repairs"]').count()
        p.evaluate("App.ACT.wsGo('service')")
        p.wait_for_selector('.od-list')
        assert not p.is_visible('#navBack')
        assert p.locator('.rd-tabs .selected').inner_text()=='Заказы'
        p.locator('.rd-tabs [data-id=home]').click()
        p.locator('.rd-detail summary').first.click()
        p.evaluate("App.render()")
        assert p.locator('.rd-detail[open]').count()==1
        assert p.locator('.rd-tabs button').all_text_contents()==['Главная','Заказы','Доска'],p.url
        assert p.evaluate("App.ws==='service'")
        p.locator('.rd-tabs [data-id=list]').click()
        p.wait_for_selector('.od-list')
        p.evaluate("App.ACT.repFilter('late')")
        p.go_back(wait_until='commit')
        p.wait_for_function('w=>App.ws===w',arg=ws)
        assert p.evaluate('[App.ws,App.ui.view]')==[ws,home]
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        p.evaluate("App.ACT.wsGo('service')")
        assert p.evaluate("App.ui.repFilter")=='all'
        assert p.locator('.od-list .rd-record[data-id=repair]').is_visible()
        p.locator('.rd-tabs [data-id=home]').click()
        p.wait_for_selector('.rd-ring')
        p.locator('.rd-tabs [data-id=board]').click()
        visit(p,width,'clients')
        visit(p,width,'repairs')
        p.evaluate("App.ACT.repView('home')")
        p.locator('[data-act=rdGo][data-id=stock]').click()
        p.wait_for_selector('#serviceCategory',state='attached')
        p.wait_for_selector('#serviceRows')
        p.click('#navBack')
        p.wait_for_selector('.rd-ring')
        p.click('#navBack')
        p.wait_for_selector('.od-list')
        p.click('#navBack')
        assert p.evaluate('App.ui.view')=='clients'
        p.close()
    p=setup(browser,width,'owner',errors,'/?ws=inventory&pilot&openShift#docs')
    p.wait_for_selector('#docWh')
    assert not p.locator('#view .workflow-segmented').count()
    p.close()
    p=setup(browser,width,'owner',errors)
    visit(p,width,'stock')
    p.click('[data-act=sfMode][data-id=categories]')
    assert p.locator('.category-actions [data-act=catForm]').is_visible()
    assert not p.locator('#top-acts [data-act=newProduct]').count()
    p.locator('.stock-folder').first.click()
    assert p.locator('.crumbs').is_visible()
    p.click('.category-tools [data-id=products]')
    assert not p.locator('.wh-nav-strip').count()
    visit(p,width,'docs')
    assert not p.locator('.wh-nav-strip').count()
    p.evaluate("App.S.warehouses.push({id:'old',active:false,name:'Старый'});App.render()")
    assert not p.locator('#docWh option[value=old]').count()
    p.click('[data-act=docArchiveToggle]')
    p.select_option('#docWh','old')
    assert not p.locator('#view .wh-buttons [data-act=whDoc]').count()
    p.click('[data-act=docArchiveToggle]')
    assert p.input_value('#docWh')=='wh'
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
        // The write succeeded but the following refresh failed.
        App.reload=async()=>false;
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
    assert 'Запасной' in p.inner_text('#whRemoval')
    p.click('[data-act=whCancelDelete]')
    assert p.input_value('#wName')=='Запасной'
    assert not p.evaluate('deleted.length')
    p.click('#modal [data-act=whDelete]')
    if width==320:
        p.wait_for_timeout(4100)
    p.click('[data-act=whConfirmDelete]')
    p.wait_for_function("!document.querySelector('#docWh option[value=extra]')")
    assert p.evaluate('deleted')==['extra']
    p.evaluate('App.reload=async()=>true')
    for warehouse in ['svc','wh']:
        p.select_option('#docWh',warehouse)
        p.click('#view [data-act=whForm][data-id='+warehouse+']')
        p.click('#modal [data-act=whDelete]')
        assert p.is_visible('#whRemoval [data-act=pointForm]')
        assert not p.locator('[data-act=whConfirmDelete]').count()
        assert p.evaluate('deleted')==['extra']
        p.keyboard.press('Escape')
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
      App.matchMarketForProduct=()=>({iphoriya:{price:9000,inStock:true,shop:'iPhoriya',eligible:true,checkedAt:new Date().toISOString()},exactColor:true});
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
            batch_and_drafts(b,width)
            receiving_route(b,width)
            management(b,width)
            stock_screens(b,width)
            check(b,width)
        b.close()

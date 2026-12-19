"""Three independent browser sessions using the same synthetic change stream."""
from crm_workflows import os, setup, sync_playwright


def check(browser, width):
    errors=[]
    # Old bookmarks may identify another workspace in the query string.
    crm=setup(browser,width,'owner',errors,'/?ws=crm&openShift#dashboard')
    pos=setup(browser,width,'seller',errors,'/?ws=crm&openShift#pos')
    service=setup(browser,width,'master',errors,'/?ws=pos&openShift#repairs')
    pages=[crm,pos,service]
    for page,key in zip(pages,['crm','pos','service']):
        assert page.evaluate('App.ws')==key and f'ws={key}' in page.url
        assert page.locator('#navlist [href="#pos"]').count()==int(key=='pos')
        assert page.locator('#navlist [href="#repairs"]').count()==int(key=='service')
        assert page.locator('#who .shift').count()==int(key=='pos')
    assert not service.evaluate("App.enterWorkspace('pos')")
    crm.evaluate('''()=>{
      const r=App.S.repairs[0];
      App.S.settings[0].storageDays=30;
      r.readyAt='2020-01-01T00:00:00Z';
      App.S.repairs.push({...r,id:'overdue',num:'Р-2',status:'work',readyAt:null,dueDate:'2020-01-01'});
      App.render();
    }''')
    stored=crm.locator('#view [data-act=openRepair][data-id=repair]')
    assert stored.count()==1 and 'не забирают' in stored.inner_text()
    crm.click('.dash-stats [data-act=repFilter][data-id=late]')
    assert crm.evaluate("App.ws==='service' && App.ui.repFilter==='late'")
    assert crm.locator('.od-table .rd-record').evaluate_all('rows=>rows.map(r=>r.dataset.id)')==['overdue']
    crm.evaluate("App.ACT.wsGo('crm')")
    pos.evaluate("App.ACT.posAdd('product');App.menuSet(true)")
    assert not pos.locator('#rail :is([data-act=newRepair],[data-act=quickReceive],[data-act=newProduct])').count()
    pos.evaluate('App.menuSet(false)')
    # Simulate a committed change in another session, including the actual
    # postgres_changes callback and the app's grouped reload, without a server.
    crm.evaluate("fixture.customers[0].name='Елена Тест'")
    service.evaluate("fixture.repairs[0].status='done'")
    pos.evaluate("""()=>{
      changeStock(1);
      fixture.cash_ops.push({...fixture.cash_ops[0],id:3,type:'repair',amount:100.25});
    }""")
    changes={'customers':crm,'repairs':service,'stock':pos,'cash_ops':pos}
    rows={table:page.evaluate('t=>fixture[t]',table) for table,page in changes.items()}
    for page in pages:
        page.evaluate('''rows=>{
          Object.assign(fixture,rows);
          for(const [table,items] of Object.entries(rows))emitChange({table,new:items[0]});
        }''',rows)
    for page in pages:
        page.wait_for_function('''()=>App.cust('client').name==='Елена Тест' &&
          App.S.repairs[0].status==='done' && App.repDue(App.S.repairs[0])===0 &&
          App.byId('products','product').stock.wh===1''')
        page.evaluate("emitSyncStatus('CHANNEL_ERROR')")
        assert 'Нет автообновления' in page.locator('#syncWarning').text_content()
        # No events for the changes missed while the channel was disconnected.
        page.evaluate("changeStock(2);fixture.repairs[0].status='ready';emitSyncStatus('SUBSCRIBED')")
    for page in pages:
        page.wait_for_function('''()=>App.S.repairs[0].status==='ready' &&
          App.byId('products','product').stock.wh===2 && !document.querySelector('#syncWarning').textContent''')
    pos.evaluate("App.ACT.openRepair('repair')")
    assert pos.evaluate("App.ws==='service' && App.ui.view==='repairs'")
    pos.evaluate("App.closeModal();App.ACT.saleFor('client')")
    assert pos.evaluate("App.ws==='pos' && App.pos.name==='Елена Тест' && App.pos.cart[0].productId==='product'")
    crm.evaluate("App.ui.clientQ='crm-only';App.ACT.repairFor('client')")
    assert crm.locator('#rName').input_value()=='Елена Тест'
    assert crm.evaluate("App.ws==='service' && !App.ui.clientQ")
    crm.evaluate("App.closeModal();App.changeWorkspace('crm','clients')")
    assert crm.locator('#clientQ').input_value()=='crm-only'
    service.evaluate("App.S.repairs[0].pointId='another';App.ACT.openRepair('repair')")
    assert not service.is_visible('#scrim')
    service.evaluate("App.S.repairs[0].masterId='other-master';App.ACT.repView('board')")
    assert not service.locator('#repMaster option[value=other-master],.rboard .rcard').count()
    for page in pages:page.close()
    assert not errors,errors
    print(width,'workspace exchange OK',flush=True)


def pilot(browser):
    errors=[]
    for role,allowed in [('owner',['service','pos','crm']),('master',['service']),
                         ('seller',['service','pos','crm']),('storekeeper',['crm'])]:
        page=setup(browser,390,role,errors,'/?ws=inventory&pilot=1#stock')
        assert page.evaluate('App.wsList()')==allowed
        assert page.evaluate('App.ws')==('service' if role=='master' else 'crm')
        assert not page.evaluate("App.wsAllowed('inventory')")
        if role=='owner':
            page.evaluate("App.changeWorkspace('service','stock')")
            if page.locator('#serviceTransfer').count():page.click('#serviceTransfer summary')
            page.click('[data-act=serviceDoc][data-id=transfer]')
            page.wait_for_function("App.ws==='crm' && App.ui.view==='docs'")
        else:
            assert not page.evaluate("App.enterWorkspace('crm','finance')")
        page.close()
    assert not errors,errors
    print('pilot OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (390,1440):check(browser,width)
        pilot(browser)
        browser.close()

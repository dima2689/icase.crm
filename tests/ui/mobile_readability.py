"""Geometry and interactions on long product and repair forms. Synthetic data only."""
from crm_workflows import setup, os, sync_playwright


def resize_viewport(page, width, height):
    page.set_viewport_size({'width':width,'height':height})
    # Playwright returns before visualViewport.resize and focus restoration on some hosts.
    page.evaluate("""()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))""")
    assert page.evaluate("""()=>Math.abs(parseFloat(getComputedStyle(document.documentElement)
        .getPropertyValue('--dialog-height'))-visualViewport.height)<1""")


def visible_field(p, selector):
    p.locator(selector).evaluate("el=>el.scrollIntoView({block:'center'})")
    assert p.locator(selector).evaluate("""el=>{
      const modal=el.closest('#rail, #modal'),box=modal.getBoundingClientRect();
      const r=el.getBoundingClientRect();
      const top=Math.max(0,box.top),bottom=Math.min(innerHeight,box.bottom);
      return r.top>=top && r.bottom<=bottom && r.left>=box.left && r.right<=box.right+1 &&
        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) &&
        modal.scrollWidth<=modal.clientWidth+1;
    }"""),selector


def exercise(p,w):
    p.wait_for_function("!!App.ACT.newProduct")
    p.evaluate("""()=>{
      for(let i=0;i<12;i++)App.S.categories.push({id:'category_'+i,name:'Тестовая группа '+i});
      App.ACT.newProduct();
    }""")
    p.wait_for_selector('#pName')
    for sel in ['#pName','#pModel','#pPrice','#pQty','#pWh']:
        visible_field(p,sel)
    p.locator('#pName').fill('Смартфон для проверки полей')
    p.locator('[data-category-search]').click()
    p.locator('.cpick-q').fill('группа 7')
    p.locator('.cpick-list button').first.click()
    assert p.locator('#pCat').input_value()=='category_7'
    p.locator('#pTrack').check()
    assert p.locator('#pQty').is_hidden() and p.locator('#pSerial').is_hidden()
    p.locator('#pTrack').uncheck()
    p.locator('[data-act=genBarcode]').click()
    assert p.locator('#pBar').input_value()
    p.locator('#pQty').fill('2')
    p.locator('#pCost').fill('120.25')
    p.locator('#pPrice').fill('150.75')
    p.locator('.price-reference summary').click()
    assert p.locator('#pPriceIntel').is_visible()
    assert p.locator('#pMk').is_visible()
    visible_field(p,'#pQty')
    if w<500:
        resize_viewport(p,w,375)
        visible_field(p,'#pPrice')
        resize_viewport(p,w,860)
    p.locator('.pmore summary').click()
    visible_field(p,'#pSku')
    assert p.locator('#pPrice').input_value()=='150.75'
    visible_field(p,'[data-act=saveProduct]')
    p.evaluate('''()=>{
        window.savedApi=App.api;
        App.api={...App.api,insert:async(t,data)=>{window.productDraft=data;return {id:'temp'}},
          doc:async(head,lines)=>{window.stockLines=lines},audit:async()=>{}};
    }''')
    p.locator('[data-act=saveProduct]').click()
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('''productDraft.category_id==='category_7' && !!productDraft.barcode &&
      productDraft.price===150.75 && productDraft.cost===120.25 && stockLines[0].qty===2''')
    p.evaluate('App.api=savedApi;App.ACT.subCatNew("category_7")')
    p.wait_for_selector('.cat-display')
    assert p.locator('#kParent').input_value()=='category_7'
    assert 'группа 7' in p.locator('.cat-display span').inner_text()
    p.evaluate('App.closeModal();App.ACT.openRepair("repair")')
    visible_field(p,'#reDiag')
    visible_field(p,'#rsName')
    p.evaluate("App.closeModal();App.changeWorkspace('pos','pos')")
    p.locator('[data-act=menu]:visible').click()
    p.locator('#rail').evaluate('el=>Promise.all(el.getAnimations().map(a=>a.finished))')
    visible_field(p,'#rail [data-act=tSync]')
    visible_field(p,'#rail [data-act=pzNew]')
    p.keyboard.press('Escape')
    if w<=960:
        p.evaluate("App.ACT.tDiscount()")
        p.wait_for_selector('#tApply')
        p.evaluate("document.querySelector('#scrim').style.setProperty('--dialog-height','320px')")
        visible_field(p,'#tApply')
        assert p.locator('#modal').evaluate('el=>el.getBoundingClientRect().bottom<=320.5')
        p.evaluate("App.closeModal();document.querySelector('#scrim').style.removeProperty('--dialog-height')")
    if w<=760:
        p.evaluate("App.ACT.mpMode('all')")
    else:
        p.select_option('#tMode','all')
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth && document.querySelector('#plist').scrollWidth<=document.querySelector('#plist').clientWidth+1")

    before=p.locator('#view').bounding_box()
    p.evaluate("emitSyncStatus('CHANNEL_ERROR');emitSyncStatus('TIMED_OUT')")
    assert p.locator('#view').bounding_box()==before
    assert not p.locator('#banner').inner_text()
    if w<=760:
        p.click('#pos-panel-catalog [data-act=menu]')
    else:
        p.locator('.top .menu-btn').click()
    retry=p.locator('#rail.open #who + #syncWarning button')
    retry.wait_for()
    assert retry.count()==1
    assert retry.evaluate("e=>e.parentElement.scrollWidth<=e.parentElement.clientWidth+1")
    retry.click()
    p.wait_for_function("document.querySelector('#syncWarning button:enabled')!==null")
    p.evaluate("App.banner('Ошибка загрузки','err');emitSyncStatus('SUBSCRIBED')")
    assert retry.count()==0
    assert p.locator('#banner').inner_text()=='Ошибка загрузки'


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for w in [390,320,768,1440]:
            p=setup(b,w,'owner',errors,'/?ws=pos&openShift#pos')
            exercise(p,w)
            print(w,'fields, scroll and menu OK',flush=True)
            p.close()
        b.close()
    assert not errors,errors

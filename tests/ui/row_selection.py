"""Selection must target the filtered records, even after refresh and pagination."""
from crm_workflows import os, setup, sync_playwright
from row_actions import activate, menu


def preorders(p, width):
    p.wait_for_selector('#pzQ')
    p.evaluate('''()=>{
      const o=App.S.preorders[0];
      o.note='ДлинныйКомментарийБезПробелов'.repeat(3);
      App.S.preorders.push({...o,id:'late',num:'ПЗ-2',status:'waiting',dueDate:'2020-01-01'},
        {...o,id:'closed',num:'ПЗ-3',status:'cancelled'});
      App.render();
    }''')
    assert p.locator('.pz-tabs').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    row = p.locator('tr[data-id=pre]:visible,article[data-id=pre]:visible')
    assert p.locator('.pz-mcard:visible,.pz-desk-wrap:visible').evaluate_all(
        'rows=>rows.length>0 && rows.every(e=>e.scrollWidth<=e.clientWidth+1)')
    assert p.locator('[data-id=late] .pill.bad:visible').inner_text() == 'Просрочен'
    activate(row.locator('.row-pick'), width)
    all_rows = p.locator('[data-act=pzPickAll]:visible')
    assert p.is_hidden('#scrim') and p.inner_text('#pzCount') == 'Выбрано: 1'
    p.evaluate('App.render()')
    assert all_rows.evaluate('e=>e.indeterminate')
    trigger = row.locator('[data-act=rowMore]')
    pop = menu(p, trigger, width)
    assert pop.locator('button').last.get_attribute('data-act') == 'pzCancel'
    p.evaluate('''()=>new Promise(done=>{App.schedule();requestAnimationFrame(()=>done(true))})''')
    activate(pop.locator('[data-act=pzPay]'), width)
    assert p.input_value('#ppAmt') == '100.25'
    p.keyboard.press('Escape')
    activate(row.locator('[data-act=pzEdit]'), width)
    assert p.locator('#peP').is_disabled() == (p.evaluate('App.me.role') == 'seller')
    p.keyboard.press('Escape')
    activate(all_rows, width)
    assert p.inner_text('#pzCount') == 'Выбрано: 2'
    p.fill('#pzQ', 'ПЗ-2')
    p.wait_for_function('document.querySelector("#pzCount").textContent==="Выбрано: 1"')
    assert all_rows.is_checked()
    p.click('[data-act=pzListPrint]')
    body = p.frame_locator('#prv iframe').locator('body')
    body.get_by_text('ПЗ-2',exact=True).wait_for()
    assert body.locator('tbody tr').count() == 1 and 'ПЗ-1' not in body.inner_text()
    p.click('#prv [data-prv=close]')
    p.fill('#pzQ', '')
    assert all_rows.evaluate('e=>e.indeterminate')
    p.click('[data-act=pzClear]')
    assert p.is_hidden('#pzSelection') and not all_rows.is_checked()
    p.click('.pz-tabs [data-id=closed]')
    assert not p.locator('#view [data-act=pzEdit],#view [data-act=rowMore]').count()
    p.click('#view [data-act=pzPrint]:visible')
    body.get_by_text('Статус: Отменён.').wait_for()
    assert '100,25' not in body.inner_text() and 'забронируем' not in body.inner_text()
    p.click('#prv [data-prv=close]')


def products(p, width):
    p.evaluate("location.hash='stock'")
    p.wait_for_selector('#stockQ')
    p.evaluate('''()=>{
      const base=App.S.products.find(p=>p.id==='product');
      for(const name of ['Чехол','Ремешок'])App.S.products.push({...base,id:name,name});
      Object.assign(App.ui,{stockLimit:2,paFilter:'all'});App.render();
    }''')
    all_rows = p.locator('[data-act=tagPickAll]')
    first = p.locator('[data-act=tagPick]').first
    for key, search in [('stock','#stockQ'),('pricing','#paSearchQ')]:
        if key == 'pricing':
            p.click('[data-act=sfMode][data-id=pricing]')
            p.wait_for_selector(search)
        activate(first, width)
        assert p.is_hidden('#scrim') and all_rows.evaluate('el=>el.indeterminate')
        p.evaluate('App.render()')
        assert all_rows.evaluate('el=>el.indeterminate')
        if not p.is_visible('#stockPickAllFilteredBtn'):
            p.click('#paSelection summary')
        p.click('#stockPickAllFilteredBtn')
        assert all_rows.is_checked() and p.is_hidden('#stockPickAllFilteredBtn')
        assert p.evaluate('App.ui.tagPick.size===App.ui.stockFilteredIds.length && App.ui.tagPick.size>=3')
        if key == 'stock':
            p.click('[data-act=moreStock]')
            assert all_rows.is_checked()
        p.fill(search,'Ремешок')
        p.wait_for_function('App.ui.stockFilteredIds.length===1')
        assert p.evaluate('[...App.ui.tagPick]') == ['Ремешок']
        p.fill(search,'')
        assert all_rows.evaluate('el=>el.indeterminate')
        if not p.is_visible('[data-act=tagPickClear]'):
            p.click('#paSelection summary')
        p.click('[data-act=tagPickClear]')
        assert p.is_hidden('#stockPickBar') and p.evaluate('!App.ui.tagPick.size')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width, role in [(320,'owner'),(390,'seller'),(1024,'owner'),(1366,'owner')]:
            errors = []
            page = setup(browser,width,role,errors,'/?ws=pos&openShift#preorders' if role=='seller' else '/?ws=crm&openShift#preorders')
            preorders(page,width)
            if role == 'owner':
                products(page,width)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            assert not errors, errors
            page.close()
            print(width,role,'selection, filtering and print OK',flush=True)
        browser.close()

"""Settings navigation and write boundaries on isolated CRM fixtures."""
from crm_workflows import setup, os, sync_playwright


def choose(page, key):
    if page.locator('#settingsSection').is_visible():
        page.select_option('#settingsSection', key)
    else:
        page.click(f'[data-act=settingsTab][data-id={key}]')


def verify(browser, width, role):
    errors = []
    p = setup(browser, width, role, errors, '/?ws=crm#settings')
    p.wait_for_selector('#sName')
    p.evaluate("""() => {
        App.ui.siteStatus={}; App.ui.authUsers={};
        window.patches=[];
        window.saved={id:1,shop_name:'Исходное',city:'Город',dead_days:60,approvals:{future:true},receive:{custom:true}};
        App.S.settings[0]=App.mapRow.settings(saved);
        App.api.rpc=async()=>({});
        App.api.audit=App.reload=async()=>{};
        App.api.update=async(t,id,patch)=>{
          if(window.failSave)throw Error('Тестовый сбой записи');
          if(window.hold)await new Promise(resolve=>window.finish=resolve);
          window.patches.push(patch);
          return Object.assign(saved,patch);
        };
        App.render();
    }""")
    p.fill('#sName', 'Черновик магазина')
    choose(p, 'points')
    choose(p, 'shop')
    assert p.input_value('#sName')=='Черновик магазина', 'lost draft'
    p.fill('#sStore', '0')
    p.evaluate('window.failSave=true')
    p.click('[data-act=saveSettings]')
    p.wait_for_function("""()=>[...document.querySelectorAll('#toast,[data-unsaved]')].some(e=>e.textContent.includes('Тестовый сбой'))""")
    assert p.evaluate("""()=>{
        const note=document.querySelector('#toast:not([hidden])')||document.querySelector('[data-unsaved]');
        const t=note.getBoundingClientRect(),b=document.querySelector('[data-act=saveSettings]').getBoundingClientRect();
        return t.top>=0 && t.bottom<=innerHeight && b.bottom<=innerHeight &&
          (t.bottom<=b.top || t.top>=b.bottom || t.right<=b.left || t.left>=b.right);
    }"""),'error covers save'
    assert p.input_value('#sName')=='Черновик магазина'
    assert not p.evaluate('patches.length')
    choose(p,'points')
    choose(p,'shop')
    assert p.input_value('#sStore')=='0'
    assert p.is_visible('[data-unsaved]')
    p.evaluate('window.failSave=false;App.render()')
    assert p.input_value('#sName')=='Черновик магазина'
    assert p.locator('[data-unsaved]').is_visible()
    p.click('[data-act=saveSettings]')
    p.wait_for_function('window.patches.length===1')
    patch = p.evaluate('window.patches[0]')
    assert patch=={'storage_days':0,'shop_name':'Черновик магазина'},patch
    assert p.evaluate('saved.approvals.future && saved.receive.custom && saved.city==="Город"')
    assert 'receipt_footer' not in patch and 'receipt_ack' not in patch
    p.evaluate('App.render()')
    assert p.input_value('#sName')=='Черновик магазина', 'stale after write'
    assert not p.locator('[data-unsaved]').is_visible()
    p.fill('#sName','Отменить')
    p.fill('#sStore','17')
    p.focus('[data-act=resetShop]')
    p.keyboard.press('Enter')
    assert p.input_value('#sName')=='Черновик магазина'
    assert p.input_value('#sStore')=='0'
    assert not p.is_visible('[data-unsaved]')
    assert p.evaluate('patches.length')==1
    keys = p.locator('#settingsSection option').evaluate_all('els=>els.map(e=>e.value)')
    assert len(keys)==(13 if role=='owner' else 12), keys
    for key in keys:
        choose(p,key)
        assert p.evaluate('App.ui.setTab') == key
        if width <= 390: assert p.locator(".settings-grid").bounding_box()["width"] >= width - 40, (key,width)
        p.wait_for_selector('.settings-body .card')
        assert p.evaluate('document.querySelector("#main").scrollWidth<=innerWidth+1'),(key,width)
    choose(p,'loyalty')
    p.fill('#lyEarn','17')
    choose(p,'site')
    field = p.locator('[data-sitef]:enabled').first
    was = field.is_checked()
    field.click()
    p.evaluate('App.render()')
    assert field.is_checked()!=was
    choose(p,'loyalty')
    assert p.input_value('#lyEarn')=='17'
    if role=='manager':
        p.evaluate("App.ui.setTab='staff'; App.render()")
        assert not p.locator('.stafflist').count()
        assert p.evaluate('App.ui.setTab')=='shop'
    assert p.evaluate('window.patches.length')==1
    choose(p,'shop')
    p.fill('#sCity','Первая правка')
    p.evaluate('window.hold=true')
    p.focus('[data-act=saveSettings]')
    p.keyboard.press('Enter')
    p.wait_for_function('!!window.finish')
    assert p.is_disabled('[data-act=resetShop]') and p.is_disabled('[data-act=saveSettings]')
    p.fill('#sCity','Вторая правка')
    p.evaluate('window.finish()')
    p.wait_for_selector('[data-act=resetShop]:enabled')
    assert p.evaluate('patches')==[patch,{'city':'Первая правка'}]
    assert p.input_value('#sCity')=='Вторая правка'
    p.click('[data-act=resetShop]')
    assert p.input_value('#sCity')=='Первая правка'
    choose(p,'loyalty')
    assert p.input_value('#lyEarn')=='17'
    assert p.evaluate('patches.length')==2
    assert not errors,errors
    p.close()
    print(width,role,'settings OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
        for width,role in [(390,'owner'),(1440,'owner'),(320,'manager'),(360,'manager'),(1024,'manager')]:
            verify(browser,width,role)
        browser.close()

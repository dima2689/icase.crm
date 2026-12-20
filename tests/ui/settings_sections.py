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
        App.api.rpc=async()=>({});
        App.api.audit=App.reload=async()=>{};
        App.api.update=async(t,id,patch)=>{
          if(window.failSave)throw Error('Тестовый сбой записи');
          window.patches.push(patch);
          return {id:1,...patch};
        };
        Object.assign(App.S.settings[0],{approvals:{future:true},receive:{custom:true},deadDays:60});
        App.render();
    }""")
    p.fill('#sName', 'Черновик магазина')
    choose(p, 'points')
    choose(p, 'shop')
    assert p.input_value('#sName')=='Черновик магазина', 'lost draft'
    p.fill('#sStore', '0')
    p.evaluate('window.failSave=true')
    p.click('[data-act=saveSettings]')
    p.wait_for_function('document.querySelector("#toast").textContent.includes("Тестовый сбой")')
    p.evaluate('window.failSave=false;App.render()')
    assert p.input_value('#sName')=='Черновик магазина'
    assert p.locator('[data-unsaved]').is_visible()
    p.click('[data-act=saveSettings]')
    p.wait_for_function('window.patches.length===1')
    patch = p.evaluate('window.patches[0]')
    assert patch['storage_days']==0 and patch['approvals']['future'] and patch['receive']['custom']
    assert 'receipt_footer' not in patch and 'receipt_ack' not in patch
    p.evaluate('App.render()')
    assert p.input_value('#sName')=='Черновик магазина', 'stale after write'
    assert not p.locator('[data-unsaved]').is_visible()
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
    assert not errors,errors
    p.close()
    print(width,role,'settings OK',flush=True)


def profile(browser,width,role):
    errors=[]
    page=setup(browser,width,role,errors)
    page.click('.menu-btn')
    page.wait_for_selector('#who .whobtn')
    assert page.locator('#navlist a[href="#settings"]').count()==int(role in ('owner','manager'))
    assert page.inner_text('#who .whorow').strip()
    page.click('#who [data-act=profile]')
    page.wait_for_selector('#prName')
    page.evaluate("""()=>{
      window.sent=[];
      App.api.rpc=async(name,args)=>{
        if(name!=='staff_me_update')throw Error('Unexpected request');
        sent.push(args);
        if(window.failWrite)throw Error('Нет связи. Повторите попытку');
        await new Promise(done=>window.finishWrite=done);
      };
    }""")
    original=page.input_value('#prName')
    page.fill('#prName','Отменённое имя')
    page.keyboard.press('Escape')
    page.wait_for_selector('#prName',state='detached')
    page.click('.menu-btn')
    page.click('#who [data-act=profile]')
    assert page.input_value('#prName')==original
    page.fill('#prName','')
    page.focus('[data-act=profSave]')
    page.keyboard.press('Enter')
    page.wait_for_selector('#prName_err')
    assert not page.evaluate('sent.length')
    page.fill('#prName','Первое имя')
    page.evaluate('window.failWrite=true')
    page.click('[data-act=profSave]')
    page.wait_for_selector('#toast:visible')
    assert 'Нет связи' in page.inner_text('#toast')
    assert page.input_value('#prName')=='Первое имя'
    assert page.locator('#toast').evaluate('el=>el.getBoundingClientRect().bottom<=innerHeight')
    page.evaluate('window.failWrite=false')
    page.click('[data-act=profSave]')
    page.wait_for_function("!!window.finishWrite")
    page.fill('#prName','Второе имя')
    page.evaluate('finishWrite()')
    page.wait_for_selector('[data-act=profSave]:enabled')
    assert page.evaluate("App.me.name===sent.at(-1).p_name && App.me.name==='Первое имя'"), 'unsubmitted name shown as saved'
    assert page.input_value('#prName')=='Второе имя'
    assert 'не сохранены' in page.inner_text('#prStatus')
    page.click('[data-act=profSave]')
    page.wait_for_function("sent.length===3")
    page.evaluate('finishWrite()')
    page.wait_for_selector('[data-act=profSave]:enabled')
    assert page.evaluate("App.me.name==='Второе имя'")
    assert not page.is_visible('#prStatus')
    # Closing a submitted form must not replace the confirmed phone with an empty value.
    page.fill('#prPhone','+70000000000')
    page.click('[data-act=profSave]')
    page.wait_for_function("sent.length===4")
    page.keyboard.press('Escape')
    page.wait_for_selector('#prPhone',state='detached')
    page.evaluate('finishWrite()')
    page.wait_for_function('App.me.phone && App.me.phone===sent.at(-1).p_phone')
    page.click('.menu-btn')
    page.click('#who [data-act=profile]')
    assert page.input_value('#prPhone')==page.evaluate('sent.at(-1).p_phone')
    assert not errors,errors
    print(width,role,'profile OK',flush=True)
    page.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
        for width,role in [(390,'owner'),(1440,'owner'),(320,'manager'),(1024,'manager')]:
            verify(browser,width,role)
        for width in (390,1440):
            for role in ('owner','manager','seller','master'):
                profile(browser,width,role)
        browser.close()

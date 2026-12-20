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
        # The catalog stats response replaces the grid on the next frame.
        p.wait_for_selector('.settings-body .imeicard .kpis' if key=='catalog' else '.settings-body .card')
        # Read the current grid and viewport together, without retaining an old element handle.
        selected, grid_width, fits = p.evaluate("""()=>{
            const grid=document.querySelector('.settings-grid');
            return [grid.querySelector('#settingsSection').value, grid.getBoundingClientRect().width,
                    document.querySelector('#main').scrollWidth<=innerWidth+1];
        }""")
        assert selected == key, (key,selected)
        if width <= 390: assert grid_width >= width - 40, (key,width,grid_width)
        assert fits, (key,width)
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


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
        for width,role in [(390,'owner'),(1440,'owner'),(320,'manager'),(1024,'manager')]:
            verify(browser,width,role)
        browser.close()

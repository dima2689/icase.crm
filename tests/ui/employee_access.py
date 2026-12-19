"""Owner edits only an individual employee. Also exercise direct links."""
from settings_sections import choose, setup, sync_playwright, os

def verify(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm#settings')
    p.wait_for_selector('#sName')
    p.evaluate("""()=>{
      App.ui.authUsers={};
      App.S.staff.push(App.mapRow.staff({id:'subject',full_name:'Тестовый сотрудник',role:'manager',is_active:true,denied_access:['shift']}));
      App.api.audit=async()=>{};
      App.api.update=async(t,id,patch)=>{window.saved={t,id,patch}; return {id,...patch}};
    }""")
    choose(p,'staff')
    p.evaluate("""()=>{App.api.invoke=async(fn,body)=>{window.created=body;return {ok:true}};App.reload=async()=>true}""")
    p.click('[data-act=staffNew]')
    p.fill('#snName','Тестовый мастер')
    p.fill('#snEmail','master@shop.test')
    p.select_option('#snRole','master')
    p.click('#staffAccess summary')
    assert not p.locator('[data-permission=ret]').count()
    p.uncheck('[data-permission=repairIssue]')
    p.uncheck('[data-permission="view:clients"]')
    p.click('[data-act=staffCreate]')
    p.wait_for_function('window.created')
    assert p.evaluate('window.created.denied_access')==['repairIssue','view:clients']
    assert p.evaluate('window.created.action')=='invite'
    p.click('[data-act=staffOpen][data-id=subject]')
    p.click('#staffAccess summary')
    assert not p.is_checked('[data-permission=shift]')
    p.click('[data-act=resetStaffAccess]')
    assert p.is_checked('[data-permission=shift]')
    p.uncheck('[data-permission=ret]')
    p.uncheck('[data-permission="view:reports"]')
    p.select_option('#soRole','master')
    assert not p.locator('[data-permission=ret]').count()
    p.evaluate('App.modalRefresh()')
    p.select_option('#soRole','manager')
    assert not p.is_checked('[data-permission=ret]')
    assert p.locator('#staffAccess .employee-fields').is_visible()
    assert p.evaluate("document.querySelector('#modal').scrollWidth<=innerWidth+1")
    p.click('[data-act=staffSave]')
    p.wait_for_function('window.saved')
    saved=p.evaluate('window.saved')
    assert saved['t']=='staff' and saved['id']=='subject'
    assert sorted(saved['patch']['denied_access'])==['ret','view:reports'],saved
    p.close()
    p=setup(browser,width,'manager',errors)
    p.evaluate("""()=>{App.me.denied=['ret','view:reports','view:dashboard']; location.hash='reports';App.route()}""")
    assert p.evaluate("!App.can('ret')&&App.can('sale')&&!App.can('staff')&&!App.navAllowed('reports')&&App.navAllowed(App.ui.view)")
    assert not p.locator('[href="#reports"]:visible').count()
    p.close()
    assert not errors,errors
    print(width,'employee access OK',flush=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
        for width in (320,390,1440):
            verify(browser,width)
        browser.close()

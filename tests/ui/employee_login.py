"""Fresh CI Supabase only. Serve this checkout's assets, keep real Auth, REST and Edge."""
import json
import os
from pathlib import Path
import secrets
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
ORIGIN='http://localhost:8000'
assert os.environ.get('CI')=='true' and os.environ['OWNER_EMAIL']=='owner@ci.icase.test'

def open_page(browser,width,route):
    page=browser.new_page(viewport=dict(width=width,height=860),is_mobile=width<500,service_workers='block')
    page.set_default_timeout(16000)
    def local(r):
        u=urlsplit(r.request.url)
        if u.netloc!='localhost:8000':
            return r.abort()
        if u.path.startswith(('/rest/v1/','/auth/v1/','/functions/v1/','/storage/v1/')):
            return r.continue_()
        if u.path=='/js/config.js':
            return r.fulfill(body='window.ICASE_CONFIG='+json.dumps(dict(supabaseUrl=ORIGIN,supabaseKey=os.environ['ANON'])),content_type='application/javascript')
        path=(ROOT/(u.path.strip('/') or 'index.html')).resolve()
        if path.is_relative_to(ROOT) and path.is_file() and path.suffix in ('.js','.css','.woff2','.html','.svg','.png','.webmanifest'):
            return r.fulfill(path=path)
        return r.abort()
    page.route('**/*',local)
    page.on('response', lambda res: print('HTTP',res.status,urlsplit(res.url).path,flush=True) if res.status>=400 else None)
    page.goto(ORIGIN+route)
    return page

def login(p,email,password):
    p.fill('#lgEmail',email)
    p.fill('#lgPass',password)
    p.click('#loginForm button[type=submit]')

def exercise(browser,width):
    p=open_page(browser,width,'/?ws=crm#settings')
    login(p,os.environ['OWNER_EMAIL'],os.environ['OWNER_PASSWORD'])
    p.wait_for_selector('#sName')
    if p.locator('#settingsSection').is_visible():
        p.select_option('#settingsSection','staff')
    else:
        p.click('[data-act=settingsTab][data-id=staff]')
    name='QA Staff '+str(width)
    email='qa'+str(width)+'@ci.icase.test'
    p.click('[data-act=staffNew]')
    p.fill('#snName',name)
    p.fill('#snEmail',email)
    p.select_option('#snHow','create')
    assert p.input_value('#snPoint')
    temp=p.input_value('#snPass')
    p.click('#staffAccess summary')
    p.uncheck('[data-permission=ret]')
    p.uncheck('[data-permission="view:clients"]')
    p.uncheck('[data-permission=shift]')
    assert p.evaluate('document.querySelector("#modal").scrollWidth<=innerWidth+1')
    p.click('[data-act=staffCreate]')
    p.get_by_text('Сотрудник добавлен',exact=True).wait_for()
    p.click('#modal .acts [data-act=close]')
    p.locator('.stafflist button').filter(has_text=name).click()
    p.click('#staffAccess summary')
    assert not p.is_checked('[data-permission=ret]')
    p.close()
    print(width,'created with limits',flush=True)
    password='Aa5!'+secrets.token_urlsafe(16)
    user=open_page(browser,width,'/?ws=pos#pos')
    login(user,email,temp)
    user.wait_for_selector('#lgPass2')
    assert not user.is_visible('.app')
    user.fill('#lgPass',password)
    user.fill('#lgPass2',password+'x')
    user.click('#loginForm button[type=submit]')
    user.get_by_text('Пароли не совпадают',exact=True).wait_for()
    user.fill('#lgPass2',password)
    user.click('#loginForm button[type=submit]')
    if width<500:
        user.click('.mp-tabs [data-id=search]')
    user.wait_for_selector('#posQ')
    user.close()
    print(width,'changed password',flush=True)
    user=open_page(browser,width,'/?ws=crm#clients')
    login(user,email,password)
    user.wait_for_selector('.app')
    user.wait_for_function("App.me.role==='seller' && App.ui.view && App.navAllowed(App.ui.view)")
    assert user.evaluate("""App.can('sale') && !App.can('shift') && !App.can('ret') && !App.can('staff') &&
        !App.navAllowed('clients','crm') && !App.menuWorkspace('clients') && !App.navAllowed('settings','crm')""")
    user.goto(ORIGIN+'/?ws=pos#pos')
    if width<500:
        user.click('.mp-tabs [data-id=search]')
    user.wait_for_selector('#posQ')
    user.fill('#posQ','SMOKE')
    user.wait_for_function("document.querySelector('#view').innerText.includes('Товар SMOKE')")
    assert user.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    user.close()
    print(width,'fresh login, direct link, allowed search and denied actions OK',flush=True)

with sync_playwright() as pw:
    chrome=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
    for w in (390,1440):
        exercise(chrome,w)
    chrome.close()

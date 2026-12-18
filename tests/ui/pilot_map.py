"""Inventory of the running bundle, synthetic catalog timing and print geometry."""
import csv
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import cashier_checkout
import crm_workflows as crm

ROOT = crm.ROOT
out = Path(os.environ.get("PILOT_OUTPUT", tempfile.mkdtemp()))
out.mkdir(exist_ok=True, parents=True)


def labels(page, browser):
    for key,w,h in [('label40',40,30),('unit58',58,40)]:
        html=page.evaluate("""key=>App.tagsHtml([{p:{name:"Блок питания USB-C 30 Вт",price:3590,
            barcode:"4600000000017"},copies:1}],App.tagTemplate(key))""",key)
        assert f'size:{w}mm {h}mm' in html
        target=browser.new_page()
        target.route('**/*',lambda r:r.abort())
        target.emulate_media(media='print')
        target.set_content(html)
        target.wait_for_selector('.tag [data-blk=barcode] svg')
        box=target.locator('.tag').bounding_box()
        assert abs(box['width']-w*96/25.4)<1 and abs(box['height']-h*96/25.4)<1
        issues=target.evaluate("""()=>{
          const t=document.querySelector(".tag").getBoundingClientRect();
          return [...document.querySelectorAll("[data-blk]")].filter(n=>{
            const b=n.getBoundingClientRect();
            return b.left<t.left-1||b.top<t.top-1||b.right>t.right+1||b.bottom>t.bottom+1||
              n.scrollWidth>n.clientWidth+1||n.scrollHeight>n.clientHeight+1
          }).map(n=>[n.dataset.blk,n.clientWidth,n.scrollWidth,n.clientHeight,n.scrollHeight,n.getBoundingClientRect().toJSON()])
        }""")
        target.locator('.tag').screenshot(path=out/(key+'.png'))
        target.pdf(path=out/(key+'.pdf'),prefer_css_page_size=True,print_background=True)
        target.close()
        print('label',key,box,issues,flush=True)
        assert not issues


def inspect(page,role,width):
    routes=page.evaluate("""()=>App.NAV.map(([id])=>id).filter(id=>App.navAllowed(id))""")
    print('nav',width,role,','.join(routes),flush=True)
    if role!='owner':return
    if width==1366:
        actions=page.evaluate('Object.keys(App.ACT).sort()')
        files={p.name:set(re.findall(r'\b\w+\b',p.read_text())) for p in (ROOT/'js').glob('*.js')}
        with (out/'controls.csv').open('w',newline='') as stream:
            writer=csv.writer(stream,lineterminator='\n')
            writer.writerow(['Действие','Исходники','Регистрация','Ручной проход всех контекстов'])
            for a in actions:
                refs=[name for name,src in files.items() if a in src]
                writer.writerow([a,','.join(sorted(refs)),'прошёл','ещё не проверен'])
        print('registered',len(actions),flush=True)
    page.evaluate("""()=>{
      const p=App.S.products[0];
      App.S.products=Array.from({length:1730},(_,i)=>({...p,id:'p'+i,
        barcode:'910000'+i,name:'Кабель питания с длинным названием для зарядки устройства '+i}));
      App.render()
    }""")
    if page.locator('.till.mp').count():page.click('.mp-tabs [data-id=search]')
    page.wait_for_selector('#posQ')
    page.evaluate('window.beforeSearch=performance.now()')
    page.fill('#posQ','9100001729')
    page.locator('#posPick [data-pick]').first.click()
    page.wait_for_function('App.pos.cart[0]?.productId==="p1729"')
    print('1730 search through add, ms',width,page.evaluate('Math.round(performance.now()-beforeSearch)'),flush=True)
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')


with tempfile.TemporaryDirectory() as folder,crm.sync_playwright() as pw:
    stage=Path(folder)
    for file in ['index.html','sw.js','styles.css']:
        shutil.copy(ROOT/file,stage/file)
    shutil.copytree(ROOT/'js',stage/'js')
    subprocess.run([sys.executable,ROOT/'deploy/bundle-web.py',stage,'pilot-qa'],check=True)
    crm.ROOT=cashier_checkout.ROOT=stage
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
    for width in [1366,390]:
        for role in crm.ROLES:
            errors=[]
            page=crm.setup(browser,width,role,errors,'/?ws=pos&openShift#pos' if role=='owner' else '/?ws=crm#dashboard')
            page.wait_for_function("!!App.ACT.pointForm")
            if role=='owner' and width==1366:
                labels(page,browser)
            inspect(page,role,width)
            assert not errors,errors
            page.close()
    browser.close()

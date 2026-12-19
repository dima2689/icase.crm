"""Exercise labels, errors and mobile input modes on real forms with local data."""
from crm_workflows import os, setup, sync_playwright


def labelled(page, selector, empty=False):
    assert page.locator(selector).evaluate('''(e,empty)=>{
      const label=e.labels[0],r=e.getBoundingClientRect(),l=label.getBoundingClientRect();
      const style=getComputedStyle(e),hint=getComputedStyle(e,'::placeholder');
      if(!label.innerText.trim()||!l.height||l.left<r.left||l.right>r.right||r.height<44)return false;
      if(innerWidth<=760)return l.bottom<=r.top && (!e.placeholder||hint.opacity!=='0');
      if(empty)return Math.abs(l.top+l.height/2-r.top-r.height/2)<1 && hint.opacity==='0';
      return l.bottom<=r.top+Number(style.paddingTop.replace('px',''))+e.clientTop+0.5 &&
        (e.value||!e.placeholder||hint.opacity!=='0');
    }''',empty),selector


def alignment(page,width):
    cases=[
        ('pzNew',[('pzPhone','pzName'),('pzPrice','pzDue'),('pzDep','pzMethod')]),
        ('rcvNewItem',[('niBar','niSku'),('niCost','niPrice'),('niQty','niCond')]),
        ('newDoc',[('dTo','dSup'),('dInvNo','dNote')]),
        ('poNew',[('poSup','poWh'),('poDate','poNote')]),
        ('newClient',[('cName','cPhone'),('cBirth','cSource')]),
        ('newRepair',[('rImei','rKind'),('rProblem','rPass')]),
        ('posCustom',[('pcPrice','pcQty')])]
    for act,pairs in cases:
        page.evaluate("act=>{App.closeModal();App.ACT[act](act==='newDoc'?'in':undefined)}",act)
        page.wait_for_selector('#'+pairs[0][0])
        for a,b in pairs:
            boxes=page.evaluate("""ids=>ids.map(id=>{
                const r=document.getElementById(id).getBoundingClientRect();
                return [r.left,r.right,r.top,r.bottom]})""",[a,b])
            x,y=boxes
            if x[1]<=y[0]:
                assert abs(x[2]-y[2])<1 and abs(x[3]-y[3])<1,(width,act,a,b,boxes)
            else:
                assert x[3]<=y[2] and abs(x[0]-y[0])<1,(width,act,a,b,boxes)
        assert page.evaluate('document.querySelector("#modal").scrollWidth<=document.querySelector("#modal").clientWidth+1'),(width,act)
    page.evaluate('App.closeModal()')

def exercise(p):
    p.wait_for_selector('#sStore')
    p.fill('#sStore','30')
    labelled(p,'#sStore')
    assert p.locator('#sOgrn').get_attribute('inputmode')=='numeric'
    p.evaluate('App.ACT.newClient()')
    p.wait_for_selector('#cPhone[aria-required=true]')
    labelled(p,'#cPhone',empty=True)
    p.click('#cPhone')
    labelled(p,'#cPhone')
    p.fill('#cName','Проверка')
    p.click('[data-act=saveClient]')
    assert p.locator('#cPhone:focus[aria-invalid=true]').count()==1
    assert p.locator('#cPhone').get_attribute('aria-describedby')=='cPhone_err'
    assert p.locator('#cPhone_err').evaluate('e=>e.getBoundingClientRect().top>=cPhone.getBoundingClientRect().bottom')
    p.fill('#cPhone','+7 912 345-67-89')
    p.keyboard.press('Tab')
    assert not p.locator('#cPhone_err,#cPhone[aria-describedby]').count()
    for selector in ('#cPhone','#cName','#cBirth','#cSource'):
        labelled(p,selector)
    p.evaluate('App.api.insert=async(t,data)=>{window.saved=data}')
    p.click('[data-act=saveClient]')
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate("saved.phone==='9123456789' && saved.name==='Проверка'")
    p.evaluate("App.ACT.editClient('client')")
    labelled(p,'#cPhone')
    p.evaluate('App.closeModal();App.ACT.rcvDevice()')
    assert p.locator('#dpCode').get_attribute('inputmode')=='numeric'
    p.evaluate("App.ACT.dpFamily('iPad')")
    assert p.locator('#dpCode').get_attribute('inputmode')!='numeric'
    p.fill('#dpCode','ABC123')
    assert p.locator('#dpCode').input_value()=='ABC123'


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (320,390,768,1440):
            p=setup(b,width,'owner',errors,'/?ws=crm&openShift#settings')
            exercise(p)
            alignment(p,width)
            p.close()
            print(width,'field labels, validation and input modes OK',flush=True)
        b.close()
    assert not errors,errors

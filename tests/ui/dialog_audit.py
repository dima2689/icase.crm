"""Workspace dialogs with synthetic data and blocked external requests."""
import os
from playwright.sync_api import sync_playwright
from crm_workflows import CRM_DIALOGS, setup
from mobile_readability import resize_viewport

SCENARIOS = {
    'crm': CRM_DIALOGS + """
    openSI:inq siBuyout:inq siPreorder:inq siMsg:inq waitOpen:wait spOpen:offer
    finOpOpen:operation debtOpen:debt poOpen:purchase dealOpen:deal evLinkDlg:ev
    unitPrep:unit rcvDevice rcvBulkModal rcvScanDoc anSeg:all newProduct newClient sfFilters bulkEditDlg quickPrice:product catTreeDlg catMergeDlg:case catMoveDlg
    whOpen:wh newDoc:supret newDoc:in newDoc:transfer newDoc:writeoff newDoc:inventory
    openUnit:unit unitHist:unit staffOpen:owner thermalTag:product pointForm:point whForm:svc
    catForm:case supForm:supplier accForm:account repLink:repair msDlg pzMsg:pre soMsg:web
    subCatNew:case prodMergeDlg:product payOpen:owner appInstall
    """.split(),
    'service': """
    newRepair openRepair:repair repIssue:repair repPay:repair repCancel:repair repCheck:repair repMsg:repair
    rqNew:repair rdInbox rdSearch rdPreview:repair rdComments:repair newDoc:in newDoc:supret newDoc:transfer
    newDoc:writeoff newDoc:inventory newProduct editClient:client openClient:client taskNew profile
    """.split(),
    'pos': """
    posSalesDlg tShift tSync tHeld posAskParkDel:held posAskResume:held posQuote posWhDlg posCustom tEdit:0 tDiscount tPay
    posPay:cash posPay:exact posPay:split posPay:sbp posPay:noncash posAskClear
    cashMove:in cashMove:out xReport closeShift openSale:ret returnDlg:ret localQueue pinSetup
    newProduct newRepair pzNew openShiftDlg
    """.split()
}

PREP = """ws=>{
  const {S}=App;
  S.sales=[{id:'ret',num:'Т1',pointId:App.point().id,whId:'wh',total:1000,subtotal:1000,
    items:[{line:1,qty:2,name:'Чехол',price:500,disc:0,productId:'product'}],
    payments:[{method:'card',amount:1000}]}];
  const suffix=' МастерскаяОченьДлинноеНазваниеБезПробеловДляПроверки';
  S.customers[0].name+=suffix;
  S.products[0].name+=suffix;
  S.repairs[0].device+=suffix;
  if(ws==='crm'){
    S.staff=[{id:'owner',role:'owner',pointId:App.point().id,fullName:'Владелец',active:true}];
    S.settings[0].siteUrl='https://example.invalid';
    S.repairs[0].approveToken='sample';
    S.waitlist=[{id:'wait',customerId:'client',productId:'product',status:'open'}];
    S.siteinquiries=[{id:'inq',num:'З1',kind:'tradein',title:'Обмен',status:'new',name:'Иван',phone:'9000000000'}];
    S.sprices=[{id:'offer',productId:'product',supplierId:'supplier',name:'Чехол',price:250}];
    S.finops=[{id:'operation',num:'Ф1',kind:'in',cashOpIds:[],accountId:'account',date:new Date().toISOString().slice(0,10),amount:100}];
    S.debts=[{id:'debt',num:'Д1',direction:'in',amount:100,paid:0}];
    S.porders=[{id:'purchase',num:'З1',supplierId:'supplier',status:'sent',lines:[{productId:'product',qty:1,received:0,cost:500}]}];
    S.deals=[{id:'deal',num:'В1',kind:'buyout',customerId:'client',status:'active'}];
    S.evotor=[{id:'ev',number:'123',items:[],at:new Date().toISOString(),amount:100}];
    App.ui.tagPick=new Set(['product']);
    App.ui.payM=new Date().toISOString().slice(0,7);
  }
  if(ws==='pos'){
    App.posCart.posAdd('product');
    App.ACT.posPark();
    App.posCart.posAdd('product');
  }
}"""

PROBE = """async actions=>{
  const issues=[], seen=[], mobile=innerWidth<=760;
  for(const pair of actions){
    const [act,id]=pair.split(':');
    const report=(type,item='')=>issues.push([pair,type,item]);
    try{
      App.closeModal();
      if(act==='openShiftDlg')App.S.shifts=[];
      let key=id||'';
      if(id==='point')key=App.point().id;
      if(id==='held'){
        App.ACT.tHeld();
        key=document.querySelector('#modal [data-act=posAskParkDel]').dataset.id;
        App.closeModal();
      }
      await App.ACT[act](key);
      const d=document.querySelector('dialog[open]')||document.querySelector('#scrim:not([hidden]) #modal');
      if(!d){report('closed');continue}
      seen.push(pair);
      if(d.scrollWidth>d.clientWidth+2)report('overflow',d.scrollWidth-d.clientWidth);
      if(!d.contains(document.activeElement))report('focus');
      if(!d.getAttribute('aria-label')&&!document.getElementById(d.getAttribute('aria-labelledby'))?.textContent)report('title');
      const visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
      if(d.scrollTop>2)report('jump',Math.round(d.scrollTop));
      const header=d.querySelector('.m-h');
      if(header&&header.offsetHeight>160&&getComputedStyle(header).position==='sticky')report('tall',header.offsetHeight);
      if(d.querySelectorAll('input[id],select[id],textarea[id]').length!==new Set([...d.querySelectorAll('input[id],select[id],textarea[id]')].map(e=>e.id)).size)report('duplicate');
      for(const label of d.querySelectorAll('label[for]'))if(visible(label)&&!label.control)report('broken',label.htmlFor);
      for(const e of d.querySelectorAll('button,a.btn,textarea,select,input:not([type=hidden]),summary')){
        if(!visible(e)||e.disabled)continue;
        const key=e.id||e.dataset.act||e.textContent.trim().slice(0,13)||e.tagName;
        const r=e.getBoundingClientRect(), c=getComputedStyle(e);
        if(e.matches('button,a.btn,summary')){
          const target=mobile||matchMedia('(pointer:coarse)').matches?44:32;
          if(e.scrollWidth>e.clientWidth+3||e.scrollHeight>e.clientHeight+3)report('clip',key);
          if(Math.min(r.width,r.height)<target-.1)report('tap',key+'('+Math.round(r.width)+'x'+Math.round(r.height)+')');
        }
        if(e.matches('textarea,select,input:not([type=radio],[type=checkbox],[type=file])')){
          if(mobile&&parseFloat(c.fontSize)<16)report('font',key);
          if(mobile&&r.height<43.9)report('height',key);
          if(!e.labels.length&&!e.matches('[aria-label],[aria-labelledby]'))report('label',key);
        }
        if(e.matches('input:placeholder-shown,select:not([multiple])')&&!e.closest('.cat-display')){
          const ctx=document.createElement('canvas').getContext('2d');
          ctx.font=e.placeholder ? getComputedStyle(e,'::placeholder').font || c.font : c.font;
          const text=e.placeholder||e.selectedOptions?.[0]?.textContent||'';
          const room=e.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight);
          if(e.matches('select')&&c.backgroundImage!=='none'&&parseFloat(c.paddingRight)<28)report('arrow',key);
          if(ctx.measureText(text).width>room+2)report('hint',key);
        }
        e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        const b=e.getBoundingClientRect();
        if(!e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))report('covered',key);
      }
      if(d.matches('dialog')){d.close();d.remove()}
    }catch(error){report('error',error.message)}
  }
  App.closeModal();return [seen.length,issues]
}"""

def layers(page):
    page.evaluate("""()=>{
      App.ACT.newRepair();
      document.querySelector('#rDevice').value='Телефон для проверки';
      document.querySelector('#rImei').focus();
      const renderFn=()=>'<title>Документ</title><p>Образец</p>';
      App.printHtml(renderFn(),{renderFn,allow80:true,docType:'receipt'});
    }""")
    bar=page.locator('#prv .prv-bar')
    assert bar.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    assert bar.evaluate("""el=>[...el.querySelectorAll('button')].every(
      b=>!b.offsetWidth||innerWidth>760||b.offsetHeight>=44)""")
    page.locator('[data-prv-var="80"]').click()
    assert not page.locator('.prv-copies').is_visible()
    page.locator('[data-prv-var]').first.click()
    page.locator('[data-prv-cp="2"]').click()
    assert page.locator('[data-prv-cp="2"]').evaluate("el=>el.classList.contains('on')")
    page.evaluate("window.open=()=>null")
    page.locator('[data-prv="open"]').click()
    assert page.locator('#prv [role=status]').is_visible()
    page.evaluate("document.querySelector('#prv iframe').contentWindow.print=()=>{}")
    page.locator('[data-prv="print"]').click()
    assert page.evaluate("document.activeElement.dataset.prv==='print'")
    page.locator('#prv iframe').evaluate('el=>el.contentWindow.focus()')
    page.keyboard.press('Escape')
    page.locator('#prv').wait_for(state='detached')
    assert page.locator('#rImei').evaluate("el=>document.activeElement===el")
    page.evaluate("""()=>{
      Object.defineProperty(navigator,'mediaDevices',{value:undefined,configurable:true});
      App.scan({onCode:code=>{document.querySelector('#rImei').value=code}});
    }""")
    assert page.locator('.cam').evaluate("""el=>[...el.querySelectorAll('button')].every(
      b=>!b.offsetWidth||innerWidth>760||b.offsetHeight>=44)""")
    assert not page.locator('[data-cam=type]').is_visible()
    assert not page.locator('.camframe').is_visible()
    page.locator('.camtype input').fill('123456789012347')
    assert page.locator('.camtype input').evaluate("""el=>{
      const r=el.getBoundingClientRect();
      return r.bottom<=innerHeight && el.scrollWidth<=el.clientWidth+2;
    }""")
    page.keyboard.press('Enter')
    assert not page.locator('.camscrim').count()
    assert page.locator('#rImei').input_value()=='123456789012347'
    assert page.locator('#rDevice').input_value()=='Телефон для проверки'
    page.evaluate('App.closeModal()')


def login(page):
    for mode in ['login','register','forgot','newpass']:
        page.evaluate('mode=>App.showLogin(mode)',mode)
        assert page.locator('#loginForm').evaluate("""form=>{
          if(form.scrollWidth>form.clientWidth+1)return false;
          return [...form.querySelectorAll('input,button')].every(el=>{
            el.scrollIntoView({block:'center'});
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) &&
              (innerWidth>760 || (r.height>=43.9 && (el.tagName!=='INPUT'||parseFloat(getComputedStyle(el).fontSize)>=16)));
          })
        }"""),mode
        if mode!='forgot':
            page.locator('[data-pw]').first.click()
            assert page.locator('#lgPass').get_attribute('type')=='text'
            page.locator('[data-pw]').first.click()
            assert page.locator('#lgPass').get_attribute('type')=='password'


def keyboard(page):
    page.evaluate("""()=>{
      for(let i=0;i<12;i++)App.S.categories.push({id:'category_'+i,name:'Группа '+i});
      App.ACT.newProduct();
    }""")
    page.locator('#pName').fill('Тестовый товар')
    for trigger,option in [('#pBrand','.combo-list [data-combo-idx]'),
                           ('[data-category-search]','.cpick-list button')]:
        page.locator(trigger).first.click()
        assert page.locator(option).first.evaluate("el=>!!el.closest('[role=listbox]')?.getAttribute('aria-label')")
        page.keyboard.press('Tab')
        assert page.locator(option).first.evaluate('el=>el===document.activeElement')
        page.keyboard.press('Escape')
        assert page.locator('#pName').is_visible() and page.locator('#pName').input_value()=='Тестовый товар',trigger
        assert page.locator(option).first.is_hidden()
    page.locator('#pBrand').click()
    page.keyboard.press('Tab')
    page.keyboard.press('Enter')
    assert page.locator('#pBrand').input_value()
    assert page.evaluate("document.activeElement.id==='pBrand'")
    page.keyboard.press('Escape')
    assert page.locator('#scrim').is_hidden()
    page.evaluate("App.ACT.mergeDlg('client')")
    page.locator('#mQ').fill('Иван')
    page.keyboard.press('Escape')
    assert page.locator('#mPick').is_hidden() and page.locator('#mQ').is_visible()
    page.keyboard.press('Escape')
    page.evaluate('App.ACT.pzNew()')
    page.locator('#pzName').fill('Проверка')
    page.locator('#pzPrice').fill('750')
    page.locator('[data-act=pzMode][data-id=search]').click()
    assert page.evaluate("document.activeElement.id==='pzQ2' && !!document.activeElement.labels.length")
    page.locator('#pzQ2').fill('100101')
    page.keyboard.press('Tab')
    page.keyboard.press('Escape')
    assert page.locator('#pzBox').is_hidden() and page.locator('#pzQ2').is_visible()
    page.locator('#pzQ2').press('Enter')
    assert page.locator('#pzPrice').input_value()=='500'
    assert page.locator('#pzName').input_value()=='Проверка'
    page.keyboard.press('Escape')


def audit(page,ws,width):
    page.evaluate(PREP,ws)
    count,issues=page.evaluate(PROBE,SCENARIOS[ws])
    print(width,page.viewport_size['height'],ws,count,len(issues),flush=True)
    for kind in sorted(set(i[1] for i in issues)):
        print(kind,' '.join(sorted(set(a+':'+str(k) for a,t,k in issues if t==kind))),flush=True)
    return issues


def product_labels(browser, width, errors):
    page=setup(browser,width,'manager',errors,'/?ws=crm#stock')
    page.wait_for_selector('#view[data-view=stock]')
    page.evaluate("""()=>{
      const p=App.byId('products','product');
      Object.assign(p,{name:'Смартфон с расширенным комплектом и защитным стеклом серебристый титан',
        price:119990,barcode:'4601234567893',trackSerial:true});
      App.S.units=[{id:'test',productId:p.id,whId:'wh',status:'in_stock',imei:'990000000000014',price:105990}];
      App.ACT.openProduct(p.id);
    }""")
    page.click('#modal [data-act=tagOne]')
    copies=page.locator('[data-tagcopy]')
    copies.fill('0')
    page.select_option('#tagTplSel','acc58')
    page.wait_for_function("App.ui.tagTpl==='acc58'")
    assert not page.locator('[data-act=tagPrint]:visible:enabled').count()
    for invalid in ('','1.5','201'):
        copies.fill(invalid)
        assert not page.locator('[data-act=tagPrint]:visible:enabled').count()
    copies.fill('3')
    button=page.locator('[data-act=tagPrint]:visible:enabled')
    assert button.count()==1, 'Missing print action after restoring copies'
    assert '3 ценника' in page.inner_text('.printbar')
    assert '3 ценника' in page.inner_text('#view .card-h .pill')
    page.frame_locator('#tagPrev').locator('.tag').first.wait_for()
    assert copies.evaluate('e=>document.activeElement===e')
    for _ in range(2):
        button.click()
        tags=page.frame_locator('#prv iframe').locator('.tag')
        tags.first.wait_for()
        assert tags.count()==3
        for text in tags.all_inner_texts():
            assert '990000000000014' in text and '105990₽' in ''.join(text.split())
        page.click('[data-prv=close]')
        assert copies.input_value()=='3'
    copies.fill('0')
    assert not page.locator('[data-act=tagPrint]:visible:enabled').count()
    page.frame_locator('#tagPrev').get_by_text('положительным тиражом',exact=False).wait_for()
    page.close()
    print(width,'product labels OK',flush=True)


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width,height in [(320,860),(390,860),(390,360),(667,375),(768,860),(1440,860)]:
            for ws,route in [('crm','dashboard'),('service','repairs'),('pos','pos')]:
                page=setup(b,width,'owner',errors,'/?ws='+ws+'&openShift#'+route)
                page.wait_for_selector('#posQ:visible,.mp-bar:visible' if ws=='pos' else '#view .tile' if ws=='crm' else '.od-list')
                if height!=860:
                    resize_viewport(page,width,height)
                errors.extend(audit(page,ws,width))
                if ws=='crm':
                    keyboard(page)
                    layers(page)
                    login(page)
                page.close()
        for width in (390,1440):product_labels(b,width,errors)
        b.close()
    assert not errors,errors[:5]

"""Exercise the CRM shell on local files with all external requests blocked."""
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from cashier_checkout import ORIGIN, ROOT, serve_fixture
from startup_assets import MOCK_DB

SAMPLE = """
    service_part_categories:[{id:'display',name:'Дисплеи'}],
    service_part_assignments:[{product_id:'zero',category_id:'display'}],
    apple_models:[{id:'model',name:'Тест',family:'iPhone',memories:['128'],colors:['Синий']}],
    fin_accounts:[{id:'account',name:'Банк',kind:'bank',is_active:true}],
    suppliers:[{id:'supplier',name:'Тестовый поставщик'}],
    repairs:[{id:'repair',num:'Р-1',point_id:point,device:'Телефон',customer_id:'client',
      estimate:100.35,created_at:new Date().toISOString(),problem:'Экран',status:'ready'}],
    preorders:[{id:'pre',num:'ПЗ-1',point_id:point,product_id:'product',customer_id:'client',
      price:100.35,created_at:new Date().toISOString(),status:'arrived'}],
    site_orders:[{id:'web',point_id:point,reserve_point_at_import:point,reserve_wh_at_import:'wh',num:'З-1',total:100.25,status:'confirmed',payment:'Карта',
      items:[{name:'Кабель',product_id:'product',price:100.25,qty:1}],created_at:new Date().toISOString()}],
    cash_ops:['Р-1','ПЗ-1'].map((ref,i)=>({id:i+1,ref,type:'prepay',amount:0.10,method:'card',
      point_id:point,created_at:new Date().toISOString(),shift_id:'shift'})),
"""
ROLES = ['owner','manager','seller','master','storekeeper']


def setup(browser, width, role, errors, route_path='/?ws=crm&openShift#dashboard', *, root=None):
    root=root or ROOT
    page=browser.new_page(viewport={'width':width,'height':860},has_touch=width<500,
                          is_mobile=width<500,service_workers='block')
    page.set_default_timeout(5000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    mock=MOCK_DB.replace("  const data={","  const data=window.fixture={"+SAMPLE).replace(
        "role:params.has('seller')?'seller':'owner'",f"role:'{role}'")
    def route(r):
        url=urlsplit(r.request.url)
        if r.request.method!='GET' or url.netloc!=urlsplit(ORIGIN).netloc:
            return r.abort()
        if url.path=='/':
            return r.fulfill(body=(root/'index.html').read_text(),content_type='text/html; charset=utf-8')
        if url.path=='/js/vendor/supabase.js':
            return r.fulfill(body=mock,content_type='application/javascript')
        return serve_fixture(r, root)
    page.route('**/*',route)
    page.goto(ORIGIN+route_path)
    page.wait_for_function('window.App?.posStartup===null && App.me.role')
    assert page.evaluate('App.me.role')==role
    return page


def workspaces(page, role, width):
    buttons=page.locator('#who .wsswitch [data-act=wsGo]')
    labels=['Ремонт','Касса','CRM']
    if role=='master':
        labels=['Ремонт','CRM']
    if role=='storekeeper':
        labels=[]
    assert buttons.all_text_contents()==labels,(role,buttons.all_text_contents())
    if role in ('master','storekeeper'):
        assert page.locator("#who .shift").count()==0
        page.evaluate("App.ACT.wsGo('pos')")
        assert page.evaluate("App.ws==='crm' && !App.navAllowed('pos')")
    if role!='owner':
        return
    page.evaluate('window.switchTest=true')

    def switch(key,view,title):
        if page.locator('.till.mp').count():
            if not page.is_visible('#pos-panel-catalog [data-act=menu]'):
                page.click('#pos-panel-cart [data-act=posStep]')
            page.click('#pos-panel-catalog [data-act=menu]')
        elif width < 761:
            page.locator('.top .menu-btn').click()
        else:
            page.mouse.move(4,80)
        page.locator(f'#who .wsswitch [data-act=wsGo][data-id={key}]').click()
        assert f"ws={key}" in urlsplit(page.url).query.split("&") and urlsplit(page.url).fragment==view,(page.url,page.evaluate("App.ws"))
        assert page.evaluate('window.switchTest && App.ws')==key
        assert page.evaluate('App.ui.view')==view
        assert page.locator('#who .wsswitch [data-act=wsGo].on').text_content()==title
        assert page.title()=='iCase · '+title
        assert page.locator('#lnkManifest').get_attribute('href')==('manifest.webmanifest' if key=='crm' else f'manifest-{key}.webmanifest')

    switch('pos','pos','Касса')
    # A purchase order that was visible in CRM must still refresh after receiving it.
    assert page.evaluate("""async () => {
        App.S.porders.push({id:'previous',status:'sent'});
        await App.reload(['porders']);
        return !App.S.porders.some(order=>order.id==='previous')
    }""")
    if page.locator('.till.mp').count():
        page.click('[data-act=mpTab][data-id=search]')
    page.locator('#posQ').fill('100101')
    page.locator('#posPick [data-pick]').first.click()
    switch('service','repairs','Ремонт')
    switch('crm','dashboard','CRM')
    switch('pos','pos','Касса')
    if width < 961:
        page.locator('#pos-step-cart').click()
    assert '500' in page.locator('#posTotal').text_content()
    page.locator('#tPay').click()
    page.locator('[data-act=payOne][data-id=cash]').click()
    page.locator('#payNotes button').first.click()
    assert page.locator('#payGot').input_value()=='500'
    page.keyboard.press('Escape')
    switch('crm','dashboard','CRM')
    page.evaluate("location.hash='clients'")
    page.wait_for_function("App.ui.view==='clients'")
    switch('service','repairs','Ремонт')
    page.go_back(wait_until='commit')
    page.wait_for_function("App.ws==='crm' && App.ui.view==='clients'")
    page.go_forward(wait_until='commit')
    page.wait_for_function("App.ws==='service' && App.ui.view==='repairs'")
    switch('crm','dashboard','CRM')
    print('workspaces',width,'OK',flush=True)


def navigation(page, role, width, errors):
    result=page.evaluate("""async () => {
      const views=App.NAV.map(n=>n[0]).filter(k=>k!=='pos'&&App.navAllowed(k));
      const errors=[],tabs=new Set(),acts=new Set();
      function check(view,label){
        if(App.ui.view!==view||!document.querySelector('#main').innerText.trim())errors.push(label+' blank');
        if(document.documentElement.scrollWidth>innerWidth+1)errors.push(label+' overflow');
        for(const el of document.querySelectorAll('#main [data-act],#actions [data-act]')){
          const act=el.dataset.act;
          if(!act||el.disabled||!el.getClientRects().length)continue;
          acts.add(act);
          if(typeof App.ACT[act]!=='function')errors.push(label+' missing '+act);
        }
      }
      for(const view of views){
        try{
          App.closeModal();
          history.replaceState(null,'','#'+view);App.route();
          check(view,view);
          if(App.me.role!=='owner')continue;
          const controls=[...document.querySelectorAll('[data-act$="Tab"][data-id]')]
            .filter(e=>e.getClientRects().length).map(e=>[e.dataset.act,e.dataset.id]);
          const section=document.querySelector('#settingsSection');
          if(view==='settings' && section?.getClientRects().length){
            for(const option of section.options)controls.push(['settingsTab',option.value]);
          }
          for(const [act,id] of controls){
            const label=view+'/'+act+'/'+id;
            if(tabs.has(label))continue;
            tabs.add(label);
            try{
              const select=document.querySelector('#settingsSection');
              if(act==='settingsTab' && select?.getClientRects().length){
                select.value=id;
                select.dispatchEvent(new Event('change',{bubbles:true}));
                if(App.ui.setTab!==id)errors.push(label+' wrong section');
              }else await App.ACT[act](id);
              check(view,label);
            }catch(e){errors.push(label+' '+e.message)}
          }
        }catch(e){errors.push(view+' '+e.message)}
      }
      return {views,tabs:tabs.size,acts:acts.size,errors:[...new Set(errors)]}
    }""")
    print(width,role,len(result['views']),result['tabs'],result['acts'],result['errors'],flush=True)
    if role=='owner':
        assert len(result['views'])==18 and result['tabs']>=45
        assert not {'pos','repairs'}.intersection(result['views'])
        print(result['views'],flush=True)
    errors.extend(result['errors'])


CRM_DIALOGS = 'newRepair openRepair:repair repIssue:repair repPay:repair repCancel:repair repCheck:repair repMsg:repair rqNew:repair mpOpen openClient:client editClient:client mergeDlg:client waitNew:client openProduct:product prodReqDel:product pzNew pzOpen:pre pzEdit:pre pzPay:pre pzCancel:pre pzSell:pre taskNew taskEdit:task lostNew dealNew dealsList debtNew finOp:out finOp:in finOp:transfer accForm fcatForm finPlan rcvNewItem rcvSupNew exportDlg importDlg catalogNew modelForm catForm pointForm whForm svcForm supForm staffNew profile bonusHist:client openSO:web soNew soEdit:web soPay:web spImport bankImport showDups anBuy poNew'.split()


def dialogs(page, errors):
    actions=CRM_DIALOGS
    issues=page.evaluate('''async actions=>{
      const issues=[];
      for(const pair of actions){
        const [act,id]=pair.split(':');
        App.closeModal();
        try{
          if(act==='openClient')await App.ACT.wsGo('crm');
          await App.ACT[act](id||'');
          const modal=document.querySelector('#modal');
          if(document.querySelector('#scrim').hidden)issues.push(pair+' did not open');
          if(modal.scrollWidth>modal.clientWidth+2)issues.push(pair+' overflow');
          for(const e of modal.querySelectorAll('[data-act]')){
            if(e.dataset.act&&!App.ACT[e.dataset.act])issues.push(pair+' missing '+e.dataset.act);
          }
        }catch(e){issues.push(pair+' '+e.message)}
      }
      App.closeModal();return issues;
    }''',actions)
    print('dialogs',len(actions),issues,flush=True)
    errors.extend(issues)


def payments(page, errors):
    failures=page.evaluate("""async () => {
      const {ACT,S}=App, issues=[], calls=[];
      const eq=(value,want,label)=>{if(value!==want)issues.push(label+' '+String(value)+' expected '+String(want))};
      const old=App.api;
      App.api=new Proxy(old,{get:(_,key)=>async(name,p)=>{
        calls.push([key,name,p]);throw new Error("Тестовая остановка записи");
      }});
      const el=id=>document.getElementById(id);
      const input=(id,v)=>{
        const e=el(id);e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));
      };
      function open(act,id){App.closeModal();ACT[act](id)}
      async function invoke(act,id){
        const btn=document.querySelector('#modal [data-act="'+act+'"]');
        calls.length=0;await ACT[act](id,btn);
        await new Promise(resolve=>setTimeout(resolve,5));
        return calls[0]?.[1]||null;
      }
      try{
        for(const [act,id,fields,save,table] of [
          ['editClient','client',{cName:'Новое имя'},'saveClient','customers'],
          ['taskNew','',{tkT:'Контрольный звонок'},'taskSave','tasks'],
          ['supForm','',{uName:'Тестовый поставщик 2'},'supSave','suppliers'],
          ['catForm','',{kName:'Тестовая категория'},'catSave','categories'],
          ['finOp','in',{foAmt:'100.25'},'finOpSave','fin_op_create_payee'],
          ['debtNew','in',{dnCp:'Клиент',dnAmt:'100.25'},'debtCreate','debt_create']
        ]){
          App.closeModal();await ACT[act](id);
          for(const [key,value] of Object.entries(fields))input(key,value);
          eq(await invoke(save,id),table,act+' save');
        }
        App.closeModal();
        const offers=App.offersFor;
        App.offersFor=()=>[{supplierId:'supplier',price:15.25}];
        calls.length=0;
        try{await App.poFromNeeds([{p:S.products[0],need:2}])}catch(e){
          if(e.message!=="Тестовая остановка записи")throw e;
        }finally{App.offersFor=offers}
        eq(calls[0]?.[1],'save_purchase_order','analytics draft single request');
        S.finops=[{id:'instalment',amount:0.1,debtId:'debt'}];
        eq(App.debtLeft({id:'debt',amount:11.3}),11.2,'remaining debt');
        open('openProduct','product');
        ACT.pSetCost('100.25');ACT.pSetPrice('125.75');
        eq(el('pCost').value,'100.25','supplier cost');
        eq(el('pPrice').value,'125.75','catalog price');
        open('quickPrice','product');ACT.qpSetPrice('125.75');
        eq(el('qpPrice').value,'125.75','quick price');
        open('pzPay','pre');eq(el('ppAmt').value,'100.25','preorder balance');
        open('pzCancel','pre');eq(el('pcR').value,'0.1','preorder cancellation');
        open('repPay','repair');eq(el('rpAmt').value,'100.25','repair balance');
        eq(document.querySelector('[data-act=repPayQ]:last-child').dataset.id,'100.25','repair shortcut');
        for(const [act,id,field,summary,submit,rpc] of [
          ['repIssue','repair','ri_','riDue','repIssueOk','repair_issue'],
          ['pzSell','pre','ps_','psDue','pzSellGo','preorder_sell'],
          ['soPay','web','sop_','soPayLeft','soPayOk','site_order_complete']]){
          open(act,id);
          for(const bad of ['100.24','100.26','100.249']){
            input(field+'card',bad);
            eq(el(summary).classList.contains('ok'),false,act+' indicator '+bad);
            eq(await invoke(submit,id),null,act+' rejected '+bad);
          }
          input(field+'cash','10.1');input(field+'card','90.15');
          eq(el(summary).classList.contains('ok'),true,act+' exact');
          eq(await invoke(submit,id),rpc,act+' split');
        }
        open('repIssue','repair');
        const repair=App.byId('repairs','repair'),original={warrantyOf:repair.warrantyOf,approvedSum:repair.approvedSum};
        const summary=()=>document.querySelector('#modal .rlns').textContent;
        eq(summary().includes('Гарантийный'),false,'paid repair incorrectly marked as warranty');
        eq(summary().includes('Предварительная оценка'),true,'estimate source');
        eq(el('riDue').textContent,App.money(100.25),'estimate due after deposit');
        repair.approvedSum=105.35;open('repIssue','repair');
        eq(summary().includes('Согласованная стоимость'),true,'approved source');
        eq(el('riDue').textContent,App.money(105.25),'approved due after deposit');
        repair.warrantyOf='previous';open('repIssue','repair');
        eq(summary().includes('Гарантийный ремонт'),true,'actual warranty');
        eq(el('riFinal').value,'0','warranty default');
        input('riFinal','11.30');
        eq(summary().includes('без оплаты'),false,'edited warranty price');
        Object.assign(repair,original);open('repIssue','repair');
        input('riFinal','0.10');input('riFinal','11.30');
        ACT.riAll('card');eq(el('ri_card').value,'11.2','exact repair remainder');
        open('soEdit','web');
        const qty=document.querySelector('[data-so-k=qty]');
        qty.value='1.5';qty.dispatchEvent(new Event('input',{bubbles:true}));
        eq(await invoke('soSave',''),null,'fractional order quantity');
        App.closeModal();
        ACT.poNew(null,null,{supplierId:'supplier',whId:'wh',lines:[{productId:'product',qty:1.5,cost:100.25}]});
        eq(await invoke('poSave','draft'),null,'fractional purchase quantity');
        const orderQty=document.querySelector('#modal input[data-k=qty]');
        orderQty.value='2';orderQty.dispatchEvent(new Event('input',{bubbles:true}));
        eq(orderQty.closest('tr').innerText.includes(App.money(200.5)),true,'purchase line total');
        eq(await invoke('poSave','draft'),'save_purchase_order','purchase single request');
        App.closeModal();
        history.replaceState(null,'','#receive');
        App.rcvLoad({wh:'wh',supplierId:'supplier',lines:[{productId:'product',qty:1,cost:100.25}]});
        App.rcvState().invTotal='100.26';App.route();
        eq(document.querySelector('#main').textContent.includes('Расхождение с накладной'),true,'invoice off by one kopek');
        App.rcvState().draftId='draft';
        calls.length=0;
        await ACT.rcvDraft('',document.createElement('button'));
        eq(calls.length,1,'draft retry must not recreate document');
        eq(calls[0]?.[0],'doc','draft save');
        ACT.rcvSetCost('0|99.25');ACT.rcvSetPrice('0|125.75');
        eq(App.rcvState().lines[0].cost,'99.25','receipt cost');
        eq(App.rcvState().lines[0].price,'125.75','receipt price');
        ACT.rcvNewItem();input('niName','Товар');input('niQty','0.5');
        eq(await invoke('rcvNewItemSave',''),null,'invalid quantity before new product creation');
        App.closeModal();
        const state=App.rcvState(), saveReceipt=()=>ACT.rcvDraft('',document.createElement('button'));
        state.draftId='';state.payMode='split';
        for(const amt of ['-1','10.001']){
          state.pays=[{acc:'bank',amt},{acc:'cash',amt:'10.25'}];
          calls.length=0;await saveReceipt();
          eq(calls.length,0,'invalid payment '+amt);
        }
        state.pays=[{acc:'cash',amt:'10.25'}];
        calls.length=0;await saveReceipt();await saveReceipt();
        eq(calls.length,2,'retry on lost response');
        eq(!!calls[0]?.[1].request_id,true,'new receipt request ID');
        eq(calls[1]?.[1].request_id,calls[0]?.[1].request_id,'stable receipt ID');
        const xml='<?xml version="1.0"?><Файл ВерсФорм="5"><СвТов НаимТов="Чехол для кассы" КолТов="1.5" ЦенаТов="100.25"/></Файл>';
        ACT.rcvScanDoc('',null,new File([xml],'invoice.xml',{type:'application/xml'}));
        for(let i=0;i<100&&!el('ocrApplyBtn');i++)await new Promise(r=>setTimeout(r,20));
        const change=(field,v)=>{
          const e=document.querySelector('[data-ocr="0|'+field+'"]');
          e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));
        };
        eq(document.querySelector('[data-ocr="0|qty"]').value,'1.5','XML fractional quantity');
        change('salePrice','125.75');change('qty','1.5');calls.length=0;
        const apply=App.rcvApplyInvoice;let invoice=null;
        App.rcvApplyInvoice=o=>{invoice=o};
        try{
          await ACT.ocrApplyGo('',el('ocrApplyBtn'));
          eq(calls.length,0,'invalid import writes');eq(invoice,null,'fractional import');
          if(el('ocrApplyBtn')){
            change('qty','2');await ACT.ocrApplyGo('',el('ocrApplyBtn'));
            eq(invoice?.lines[0].price,'125.75','import retail price');
            eq(invoice?.lines[0].qty,2,'import quantity');
          }
        }finally{App.rcvApplyInvoice=apply}
        App.closeModal();
        const reload=App.reload;
        try{
          history.replaceState(null,'','#suppliers');App.route();
          const lines=[{productId:'product',qty:2,cost:100.25,received:0}];
          App.api={...old,rpc:async name=>name==='save_purchase_order'?'order-a':null};
          App.reload=async()=>{S.porders=[{id:'order-a',num:'QA-567',status:'sent',supplierId:'supplier',whId:'wh',lines}]};
          ACT.poNew(null,null,{supplierId:'supplier',whId:'wh',lines});
          await ACT.poSave('sent',document.querySelector('[data-act=poSave][data-id=sent]'));
          eq(!el('scrim').hidden&&el('modal').innerText.includes('QA-567'),true,'open sent order');
        }finally{App.reload=reload}
      }finally{App.api=old;App.closeModal()}
      return issues
    }""")
    print("settlement tests",failures,flush=True)
    errors.extend(failures)


def manual_preorder(b,width):
    errors=[]
    p=setup(b,width,'seller',errors,'/?ws=crm&openShift#preorders')
    p.wait_for_selector('[data-act=pzNew]')
    p.evaluate("App.ACT.pzNew('client')")
    assert p.locator('[data-id=manual][data-act=pzMode]').count()
    p.click('[data-id=manual][data-act=pzMode]')
    p.fill('#pzDevice','  Samsung  Galaxy S25 256 ГБ  ')
    p.click('[data-id=search][data-act=pzMode]')
    p.click('[data-id=manual][data-act=pzMode]')
    assert 'Galaxy' in p.input_value('#pzDevice')
    p.fill('#pzPhone','79001234567')
    p.fill('#pzPrice','22900')
    p.evaluate("""()=>{window.calls=[];App.api.customer=async()=>'client';App.api.rpc=async(n,a)=>{calls.push([n,a.p]);return 'pre'}}""")
    assert p.evaluate("document.querySelector('#modal').scrollWidth<=innerWidth+1")
    p.click('[data-act=pzSave]')
    p.wait_for_function('calls.length>0',timeout=3500)
    assert p.evaluate("calls[0][0]==='preorder_manual_create'&&calls[0][1].device_name==='Samsung Galaxy S25 256 ГБ'&&calls[0][1].price===22900")
    assert not errors,errors
    p.close()


def extra_entries(browser,width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm&openShift#suppliers')
    p.wait_for_function('!!App.ACT.poNew')
    p.evaluate("""()=>{
      App.S.siteinquiries=[{id:'inq',num:'З1',kind:'preorder',title:'Galaxy QA',status:'new',productId:'product',customerId:'client'}];
      App.ACT.siPreorder('inq');
      window.requests=[];
      App.api.rpc=async(n,a)=>{requests.push([n,a]);return 'pre'};
      App.api.insertAndCache=async(t,r)=>{
        requests.push([t,r]);const item={id:'extra'+requests.length,name:r.name,trackSerial:r.track_serial,stock:{}};
        App.S.products.push(item);return item;
      };
    }""")
    p.fill('#siPzPrice','34000')
    p.fill('#siPzDep','1200')
    p.click('#siChange')
    assert p.locator('#siPzQ').count() and p.input_value('#siPzDep')=='1200'
    p.click('#siManual')
    p.fill('#siDevice','OnePlus 13 512 ГБ')
    p.click('[data-act=siPreorderOk]')
    p.wait_for_function('requests.length===1')
    assert p.evaluate("requests[0][0]==='inquiry_preorder_create'&&requests[0][1].p.device_name==='OnePlus 13 512 ГБ'&&requests[0][1].p.price===34000")
    p.wait_for_selector('#siDevice',state='detached')
    for action,name in [("poNew()","QA Galaxy"),("newDoc('in')","QA Pixel")]:
        p.evaluate("App.closeModal();App.ACT."+action)
        p.click('#quickProduct summary')
        p.fill('#quickName',name)
        assert p.evaluate("document.querySelector('#modal').scrollWidth<=innerWidth+1")
        p.click('#quickCreate')
        p.wait_for_function("name=>document.querySelector('#modal').textContent.includes(name)",arg=name)
        assert p.evaluate("requests.at(-1)[1].track_serial===true&&!requests.at(-1)[1].on_site")
    p.evaluate("App.closeModal();App.ACT.newDoc('writeoff')")
    assert not p.locator('#quickProduct').count()
    p.evaluate("App.closeModal();App.ACT.lostNew()")
    p.fill('#lReq','OnePlus 13 512 ГБ')
    p.fill('#lQty','3')
    p.click('[data-act=lostToWait]')
    assert p.input_value('#wReq')=='OnePlus 13 512 ГБ' and p.input_value('#wQty')=='3'
    for action,field in [('dealNew()','dlDev'),('newRepair()','rDevice'),('rcvNewItem()','niName'),("posCustom();App.ACT.pcKind('goods')",'pcName')]:
        p.evaluate("App.closeModal();App.ACT."+action)
        p.fill('#'+field,'OnePlus 13')
        assert p.input_value('#'+field)=='OnePlus 13'
    assert not errors,errors
    p.close()


def paid_site_order(browser, width):
    errors=[]
    p=setup(browser,width,'seller',errors,'/?ws=crm&openShift#orders')
    p.wait_for_selector('[data-act=openSO]')
    p.evaluate("""()=>{
        window.attempts=[];
        App.api.rpc=async name=>attempts.push(name);
        App.S.siteorders[0].paid=true;
        App.render();
    }""")
    p.click('[data-act=openSO]')
    assert 'Не принимайте оплату повторно' in p.inner_text('#modal')
    assert p.is_disabled('[data-act=soPay]')
    assert p.is_enabled('[data-act=soCancel]')
    p.click('[data-act=soEdit]')
    assert not p.locator('#soPaid').count()
    p.keyboard.press('Escape')
    p.evaluate("App.ACT.soPay('web')")
    assert not p.locator('[data-act=soPayOk]').count()
    p.evaluate("App.S.siteorders[0].paid=false;App.ACT.soPay('web')")
    p.wait_for_selector('[data-act=soPayOk]')
    p.evaluate("App.S.siteorders[0].paid=true")
    p.click('[data-act=soPayOk]')
    assert not p.evaluate('attempts.length') and not errors,errors
    p.close()


def lost_order_response(browser, width):
    errors=[]
    for cancel in [False,True]:
        p=setup(browser,width,'manager',errors,'/?ws=crm&openShift#orders')
        p.wait_for_selector('[data-act=openSO]')
        p.evaluate("""()=>{
            window.calls=[];
            App.api.rpc=async name=>{
                calls.push(name);
                const row=fixture.site_orders[0];
                if(name==='site_order_complete'){row.status='done';row.sale_id='sale';row.paid=true}
                if(name==='site_order_cancel')row.status='cancelled';
                throw Object.assign(Error('Нет связи'),{transport:true});
            };
        }""")
        p.click('[data-act=openSO]')
        if cancel:
            p.click('[data-act=soCancel]')
            p.click('[data-act=soCancel]')
        else:
            p.click('[data-act=soPay]')
            p.click('[data-act=soPayOk]')
        status='cancelled' if cancel else 'done'
        p.wait_for_function('s=>App.S.siteorders[0].status===s',arg=status)
        p.wait_for_selector('[data-act=soPayOk],[data-act=soCancel]',state='hidden')
        assert p.evaluate('calls')==['site_order_cancel' if cancel else 'site_order_complete']
        assert not errors,errors
        p.close()


def payment_review_queue(browser,width,role):
    errors=[]
    pilot='' if role=='seller' else '&pilot=1'
    p=setup(browser,width,role,errors,'/?ws=crm&openShift'+pilot+'#orders')
    p.wait_for_selector('#soQ')
    p.evaluate("""async()=>{
        const o=fixture.site_orders[0];
        Object.assign(o,{paid:true,source:'woocommerce',num:'С-101',
            items:[{name:'Товар',qty:1,price:500,from:[{wh:'wh',qty:1}]}],total:500});
        fixture.site_orders.push({...o,paid:false,id:'second',num:'С-102'},
            {...o,paid:false,payment_review:true,id:'unclear',num:'С-105'},
            {...o,status:'done',id:'completed',num:'С-103'},
            {...o,source:'store',id:'manual',num:'С-104',items:[]});
        fixture.settings[0].site_orders=true;
        await App.reload(['settings','siteorders']);App.render();
        window.writes=[];App.api.rpc=async name=>writes.push(name);
        App.printHtml=html=>window.preview=html;
    }""")
    p.evaluate('''async()=>{
        fixture.site_orders.push({...fixture.site_orders[1],id:'shared',num:'С-110',reserve_point_at_import:null});
        await App.reload(['siteorders']);App.render();
    }''')
    shared=p.locator('[data-act=openSO][data-id=shared]')
    assert 'Сверить резерв' in shared.inner_text()
    shared.click()
    assert p.is_disabled('[data-act=soPay]') and p.is_disabled('[data-act=soEdit]')
    assert 'Не принимайте оплату' in p.inner_text('#modal')
    p.keyboard.press('Escape')
    row=p.locator('[data-act=openSO][data-id=web]')
    assert 'Сверить оплату' in row.inner_text() and not row.locator('.pill.ok').count()
    for key in ['second','manual']:
        assert 'Сверить оплату' not in p.inner_text(f'[data-act=openSO][data-id={key}]')
    unclear=p.locator('[data-act=openSO][data-id=unclear]')
    assert 'Сверить оплату' in unclear.inner_text()
    unclear.click()
    assert p.is_disabled('[data-act=soPay]')
    assert 'Не принимайте оплату повторно' in p.inner_text('#modal')
    p.keyboard.press('Escape')
    row.click()
    assert p.is_disabled('[data-act=soPay]')
    assert ('Передайте' if role=='seller' else 'Сверьте') in p.inner_text('#modal')
    p.click('#modal [data-act=printSO]')
    assert 'Сверить оплату' in p.evaluate('preview')
    p.keyboard.press('Escape')
    p.evaluate("App.ACT.soSt('done')")
    assert 'Сверить оплату' not in p.inner_text('[data-act=openSO][data-id=completed]')
    if pilot:
        p.evaluate("App.changeWorkspace('pos','pos')")
        q=p.locator('.pos-issue')
        q.wait_for()
        assert 'Ждут выдачи' not in q.inner_text()
        assert 'Сверить оплату' in q.locator('[data-id=web]').inner_text()
        assert 'Сверить оплату' not in q.locator('[data-id=second]').inner_text()
        assert not q.locator('[data-id=completed]').count()
        assert q.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        q.locator('[data-id=web]').click()
        assert p.is_disabled('[data-act=soPay]')
    assert p.evaluate('writes')==[] and not errors,errors
    p.close()


def incoming_orders(browser, width, role):
    errors=[]
    p=setup(browser,width,role,errors,'/?ws=crm#orders')
    p.wait_for_selector('#soQ')
    p.evaluate("""async rows=>{
        fixture.settings[0].site_orders=true;
        fixture.site_orders=rows;
        await App.reload(['settings','siteorders']);App.render();
    }""",[dict(id=key,num=key,status='new',source='site',point_id='A',reserve_point_at_import='A',reserve_wh_at_import='wh',payment_review=key=='unclear',paid=paid,total=500,
                      created_at='2026-01-01',items=[]) for key,paid in [('paid',True),('waiting',False),('unclear',False)]])
    def select(key,expected):
        if p.is_visible('#soStSelect'):
            p.select_option('#soStSelect',key)
        else:
            p.click(f'[data-act=soSt][data-id={key}]')
        assert p.input_value('#soStSelect')==key
        assert p.locator('.site-status .chip.on').get_attribute('data-id')==key
        assert p.locator('[data-act=openSO]').count()==expected
    select('open',3)
    for key,paid in [('paid',True),('unpaid',False)]:
        assert p.locator(f'[data-act=soSt][data-id={key}] b').all_text_contents()==['1'],key
        select(key,1)
        row=p.locator('[data-act=openSO]')
        assert row.get_attribute('data-id')==('paid' if paid else 'waiting')
        row.click()
        assert p.is_disabled('#modal [data-act=soPay]')==paid
        for action in ['soConfirm','soPay','soCancel']:
            assert p.is_visible(f'#modal [data-act={action}]')
        p.keyboard.press('Escape')
    select('open',3)
    if role in ('owner','manager'):
        p.evaluate("""async()=>{
            fixture.site_orders.push({...fixture.site_orders[1],id:'blocked',num:'QA',
                route_blocked:true,problems:'Склады сайта не относятся к одной активной точке. Резерв не создан.'});
            await App.reload(['siteorders']);App.render();
        }""")
        select('unpaid',1)
        select('open',4)
        p.click('[data-act=openSO][data-id=blocked]')
        assert 'Резерв не создан' in p.inner_text('#modal')
        assert not p.locator('#modal [data-act=soConfirm],#modal [data-act=soEdit],#modal [data-act=soPay]').count()
        p.keyboard.press('Escape')
    p.evaluate("async()=>{fixture.site_orders=[];await App.reload(['siteorders']);App.render()}")
    assert 'дождитесь заказа с сайта' in p.inner_text('#view')
    p.evaluate("async()=>{fixture.settings[0].site_orders=false;await App.reload(['settings']);App.render()}")
    assert 'отключены' in p.inner_text('#view') and 'дождитесь' not in p.inner_text('#view')
    assert p.is_visible('[data-act=settingsTab][data-id=site]')==p.evaluate("App.can('settings')")
    p.evaluate("""async()=>{
        const original=App.sb.from;
        App.sb.from=function(name){
            const q=original.call(this,name);
            if(name==='site_orders')q.then=resolve=>resolve({error:{message:'Failed to fetch'}});
            return q;
        };
        await App.reload(['siteorders']);App.render();
        App.sb.from=original;
    }""")
    assert 'Не удалось загрузить заказы' in p.inner_text('#view')
    assert 'Заказов пока нет' not in p.inner_text('#view') and not p.locator('#soStSelect').count()
    p.click('#banner button')
    p.wait_for_selector('#soQ')
    assert 'отключены' in p.inner_text('#view')
    assert not errors,errors
    p.close()
    print(width,role,'incoming orders OK',flush=True)


def main():
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (390,1440):
            for role in ("owner","manager","seller"):
                incoming_orders(browser,width,role)
                payment_review_queue(browser,width,role)
            paid_site_order(browser,width)
            lost_order_response(browser,width)
            manual_preorder(browser,width)
            extra_entries(browser,width)
            page=setup(browser,width,'owner',errors,'/?ws=pos&openShift#pos')
            assert page.evaluate("App.wsSkip('porders') && App.wsSkip('docs') && !cashierReads.includes('service_part_categories')")
            page.evaluate("location.hash='receive'")
            page.wait_for_function("App.ui.view==='receive'")
            assert page.evaluate("!App.wsSkip('docs') && !App.wsSkip('porders') && !App.wsSkip('sprices')")
            page.wait_for_function("['purchase_orders','stock_docs','supplier_prices'].every(t=>cashierReads.includes(t))")
            assert page.evaluate("App.ws==='crm' && App.can('stock')")
            assert page.locator('#rcvWh option[value=svc]').count()==1
            page.evaluate("App.changeWorkspace('service','stock')")
            page.wait_for_selector('#serviceCategory option[value=display]',state='attached')
            assert page.locator('#serviceCategory option[value=display]').count()==1
            page.close()
            for role in ROLES:
                page=setup(browser,width,role,errors)
                workspaces(page,role,width)
                navigation(page,role,width,errors)
                if role=='owner':
                    dialogs(page,errors)
                    payments(page,errors)
                page.close()
        browser.close()
    assert not errors,errors


if __name__=='__main__':
    main()

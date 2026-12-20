"""Dedicated cash register. Only synthetic data and stubbed writes."""
from crm_workflows import os, setup, sync_playwright


def payment_recovery(page):
    page.wait_for_function('App.localPos.available()')
    page.evaluate("""() => {
        window.sent=[];
        App.sb.rpc=async(name,args)=>{
            if(name!=='sync_pos_sale')throw Error(name);
            sent.push(args);
            return {error:{code:'23514',message:'Исходная смена закрыта или изменилась. Нужна сверка'}};
        };
        window.refreshed=[];
        App.reload=async cols=>{refreshed.push(...cols);return true};
        App.posCart.posAdd('product');
        App.ACT.posPay('cash');
        const transaction=IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction=function(store,mode,...args){
            if(store==='receipts' && mode==='readwrite'){
                IDBDatabase.prototype.transaction=transaction;
                this.close();
            }
            return transaction.call(this,store,mode,...args);
        };
    }""")
    page.fill('#payGot','500')
    page.click('#payOk')
    page.wait_for_function("sent.length===1")
    page.wait_for_function("refreshed.includes('shifts') && !document.querySelector('#payOk')")
    assert page.evaluate("App.pos.cart.length===1 && sent.length===1 && App.localPos.reconciled([])")
    page.evaluate("""()=>{
        App.localPos.available=()=>false;
        App.api.rpc=async(name,args)=>{
            if(name==='pos_register_result')return args.p_request===sent[1].p_request?'bad60000-0000-4000-8000-000000000201':null;
            sent.push(args);return innerWidth<500?null:'ok';
        };
        App.ACT.posPay('cash');
    }""")
    page.fill('#payGot','500')
    page.click('#payOk')
    page.wait_for_function("document.querySelector('#payOk')?.pendingRequest")
    assert page.evaluate("App.pos.cart.length===1 && sent.length===2")
    page.click('#payOk')
    page.wait_for_function("!App.pos.cart.length")
    assert page.evaluate("sent.length===2")


def register_rail(page):
    if page.locator('.till.mp').count():
        page.click('#pos-panel-catalog [data-act=menu]')
    else:
        page.click('.menu-btn')


def workspace_exit(page, width):
    page.wait_for_selector('.till')
    if width<=760:
        page.get_by_role('button',name='Разделы',exact=True).click(timeout=1500)
        assert page.is_visible('#rail.open')
        page.click('#railDim',position={'x':width-4,'y':20})
    else:
        page.click('[data-act=tExpand]')
        assert page.is_visible('#main.t-expanded')
    page.evaluate("App.ACT.posAdd('product')")
    draft=page.evaluate("JSON.stringify(App.pos.cart)")
    assert draft!='[]'
    for key,view in [('service','repairs'),('crm','dashboard')]:
        register_rail(page)
        assert page.is_visible('#rail.open') and not page.is_visible('#main.t-expanded')
        assert not page.locator('[data-act=tMenu],.sale-drawer').count()
        assert "ремонт" not in page.inner_text('.pos-rail').lower()
        assert not page.locator('.pos-rail [data-id=service]').count()
        link=page.locator(f'#who [data-act=wsGo][data-id={key}]')
        assert link.is_visible() and link.bounding_box()['y']<page.viewport_size['height']
        link.click()
        page.wait_for_function('v=>App.ui.view===v',arg=view)
        assert not page.is_visible('#scrim') and not page.is_visible('#main.t-expanded')
        assert page.evaluate('App.ws')==key
        page.evaluate("App.ACT.wsGo('pos')")
        page.wait_for_selector('.till')
        assert page.evaluate("JSON.stringify(App.pos.cart)")==draft
    if width>760:
        page.click('[data-act=tExpand]')
        page.set_viewport_size({'width':390,'height':844})
        page.wait_for_selector('.mp')
    if not page.is_visible('#pos-panel-cart'):
        page.click('#pos-step-cart')
    page.click('#pos-panel-cart [data-act=menu]')
    assert page.is_visible('#rail.open')
    page.click('#who [data-act=wsGo][data-id=crm]')
    page.wait_for_selector('#view[data-view=dashboard]')
    page.evaluate("App.ACT.wsGo('pos')")
    assert page.evaluate("JSON.stringify(App.pos.cart)")==draft
    page.evaluate("App.restoredPos=true;App.render();App.menuSet(true)")
    assert page.locator('#rail.open').is_visible()
    assert not page.locator('#rail [data-act=wsGo], #rail [data-act=posSalesDlg], #rail [data-act=tShift], #rail [data-act=pzNew]').count()
    assert page.is_visible('#rail [data-act=tSync]')


def register_menu(page, width, height):
    page.set_viewport_size({'width':width,'height':height})
    page.click('.menu-btn')
    if width<=760:
        assert page.locator('#who [data-act=wsGo][data-id=pos]').evaluate('''el=>{
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        }''')
    page.click('#who [data-act=wsGo][data-id=pos]')
    page.wait_for_selector('.till')
    register_rail(page)
    assert not page.locator('#navlist a[href="#receive"],#navlist a[href="#repairs"]').count()
    page.click('#navlist a[href="#clients"]')
    page.wait_for_selector('#clientQ')
    page.click('.menu-btn')
    assert page.locator('#rail [data-act=tShift]').count()==1
    page.click('#navlist a[href="#pos"]')
    page.wait_for_selector('.till')
    page.click('[data-act=menu]:visible')
    page.click('#rail [data-act=tSync]')
    page.wait_for_selector('#modal #syncCache')
    page.keyboard.press('Escape')
    page.wait_for_selector('#railDim',state='hidden')
    register_rail(page)
    page.click('#who [data-act=wsGo][data-id=crm]')
    page.wait_for_function("App.ws==='crm' && App.ui.view==='dashboard'")
    assert not page.locator('#rail [data-act=tShift]').count()


def exercise(page, width, role):
    if width==810:
        page.set_viewport_size({'width':810,'height':390})
    if width==320:
        page.set_viewport_size({'width':320,'height':568})
    if width>760:
        page.select_option('#tMode','all')
    page.wait_for_selector('#plist button')
    assert not page.locator('#pos-panel-catalog [data-act=pinSetup]').count()
    product = page.locator('#plist button').first
    assert 44 <= product.bounding_box()['height'] <= (180 if width<=760 else 56)
    name_size,price_size=product.evaluate('''e=>['.t-name,.mp-name','b'].map(s=>Number(getComputedStyle(e.querySelector(s)).fontSize.replace('px','')))''')
    if width<=760:
        assert min(name_size,price_size)>=14
    elif width<=960:
        assert 13<=name_size<=14 and 14<=price_size<=15
    else:
        assert min(name_size,price_size)>=15
    assert page.locator('.t-tools button,.t-context button,#tMode,.mp-tabs button').evaluate_all('controls=>controls.length>=4 && controls.every(b=>b.offsetHeight>=44 && b.offsetWidth>=44)')
    page.locator('[data-act=menu]:visible').click()
    page.locator('#rail [data-act=tSync]').click()
    page.wait_for_selector('#modal #syncCache')
    if page.evaluate('!!crypto.subtle'):
        page.wait_for_selector('#modal [data-act=pinSetup]')
    page.keyboard.press('Escape')
    if width<=760:page.click('.mp-tabs [data-id=search]')
    page.locator('#posQ').fill('100101')
    page.locator('#posPick [data-pick]').first.click()
    page.wait_for_function('App.pos.cart.length===1')
    page.evaluate("App.pos.phone='abc9001112233'")
    for key in ('F8','F9'):
        page.keyboard.press(key)
        assert not page.is_visible('#posPayment'), 'Invalid phone accepted by '+key
    page.evaluate("App.pos.phone=''")
    page.evaluate("""() => {
        window.writes=[];
        App.localPos.available=()=>false;
        App.api.rpc=async (name,args)=>{
            if(name==='pos_resolve_sale'){
                writes.push({name,args});
                return 'closed';
            }
            if(name==='pos_register_result'){
                if(args.p_request!==writes[0].args.p_request)throw Error('Другая операция');
                return window.committed||null;
            }
            writes.push({name,args});
            if(writes.length===1)throw Error('Ответ потерян');
            return name==='pos_shift_operation'?'1':'a1234567-abcd-4123-a234-123456789abc';
        };
        App.api.insert=async name=>{writes.push({name});return {}};
        App.api.audit=App.reload=async()=>{};
    }""")
    if page.locator('#pos-step-cart').is_visible():
        page.locator('#pos-step-cart').click()
    page.locator('#tPay').click()
    page.locator('[data-act=payOne][data-id=card]').click()
    submit=page.locator('#payOk')
    assert not page.locator('#payCash').is_visible()
    assert page.locator('#modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    assert submit.is_disabled(), 'Unconfirmed online card payment'
    page.locator('#externalPaid').check()
    assert submit.is_enabled()
    page.locator('[data-act=payOne][data-id=sbp]').click()
    assert submit.is_disabled() and not page.locator('#externalPaid').is_checked()
    page.locator('#externalPaid').check()
    page.evaluate("App.pos.phone='9000000000'")
    submit.click()
    assert not page.evaluate('writes') and not submit.is_visible()
    page.evaluate("App.ACT.posPay('cash')")
    for wrong in ['500,009','1 2 3 4','5e2','500,','текст']:
        page.fill('#payGot',wrong)
        assert submit.is_disabled() and page.inner_text('#payChange')=='—',wrong
    page.fill('#payGot','1 000,01')
    assert '500,01' in page.inner_text('#payChange') and submit.is_enabled()
    page.evaluate("App.S.customers[0].id='reassigned'")
    submit.click()
    assert not page.evaluate('writes') and not submit.is_visible(), 'Customer changed under payment dialog'
    page.evaluate("App.pos.phone='';App.ACT.posPay('cash')")
    page.locator('#payGot').fill('500')
    page.evaluate("App.S.products[0].stock.wh=0")
    submit.click()
    assert not page.evaluate('writes')
    page.evaluate("App.closeModal();App.S.products[0].stock.wh=2;App.ACT.posPay('cash')")
    page.locator('#payGot').fill('500')
    submit.click()
    submit.click()
    calls=page.evaluate('writes')
    assert len(calls)==1 and calls[0]['name']=='create_pos_sale_once'
    original=calls[0]['args']
    assert original['p_request'] and original['p_shift']=='shift'
    assert not submit.count() and not page.locator('.till').count()
    page.click('[data-act=posResolveSale]')
    page.wait_for_selector('.till')
    assert page.evaluate('writes')==calls+[{'name':'pos_resolve_sale','args':{
        'p_request':original['p_request'],'p_point':original['p_point']}}]
    assert not page.evaluate('App.pos.cart.length')
    page.evaluate("""() => {
        writes=[];
        App.posCart.posAdd('product');
        App.ACT.posPay('cash');
    }""")
    page.locator('#payGot').fill('500')
    submit.click()
    assert page.evaluate('writes[0].args.p_request')!=original['p_request']
    page.evaluate("window.committed='a1234567-abcd-4123-a234-123456789abc';App.S.products[0].stock.wh=0")
    submit.click()
    assert page.evaluate('writes.length===1 && !App.pos.cart.length')
    page.evaluate("writes=[];window.committed=null;App.ACT.posStep('catalog')")
    page.locator('#pos-panel-catalog [data-act=tCustom]').click()
    page.locator('[data-act=pcKind][data-id=goods]').click()
    page.locator('#pcName').fill('Работа')
    page.locator('#pcPrice').fill('0.30')
    page.locator('#pcQty').fill('2')
    page.locator('[data-act=pcKind][data-id=service]').click()
    assert page.input_value('#pcName')=='Работа' and page.input_value('#pcQty')=='2'
    assert '0,6' in page.inner_text('#pcSum')
    page.locator('#pcQty').fill('')
    page.locator('[data-act=pcAdd]').click()
    assert page.evaluate('App.pos.cart.length===0')
    page.locator('#pcQty').fill('1')
    page.locator('[data-act=pcAdd]').click()
    page.evaluate("Object.assign(App.pos,{discSum:0.1,tiAmt:0.2,tiDev:'Телефон'});App.ACT.posPay()")
    assert submit.is_visible(), 'Trade-in and discount must add up exactly'
    page.evaluate("""() => {
        App.closeModal();App.ACT.posClear();
        App.S.cashops.push(...['Р-5','ПЗ-5','В-5'].map(ref=>({
          shiftId:'shift',type:'refund',method:'card',ref,amount:-0.10
        })));
    }""")
    assert page.evaluate("""() => {
        const t=App.shiftTotals(App.openShift());
        return t.refunds===0.1 && t.repairs===0 && t.preorders===0;
    }""")
    page.evaluate("""() => {
        App.S.sales=[{id:'ret',num:'Т1',pointId:App.point().id,whId:'wh',total:1000,subtotal:1000,
          items:[{line:1,qty:2,name:'Чехол',price:500,disc:0,productId:'product'}],
          payments:[{method:'card',amount:1000}]}];
        App.ACT.returnDlg('ret');
    }""")
    page.locator('#rq0').fill('1')
    page.locator('#rWh').select_option('__defect')
    page.evaluate('App.reload=async()=>false')
    page.locator('[data-act=returnOk]').click()
    page.locator('[data-act=returnOk]').click()
    calls=page.evaluate('writes')
    assert len(calls)==2 and calls[0]==calls[1] and calls[0]['args']['p_defect']
    assert calls[0]['args']['p_amount']==500 and calls[0]['args']['p_items'][0]['qty']==1
    assert calls[0]['name']=='pos_return_once' and calls[0]['args']['p_shift']=='shift'
    assert not page.locator('#modal').is_visible()
    assert 'Возврат оформлен' in page.locator('#toast').inner_text()
    page.evaluate("""()=>{
      Object.assign(App.S.sales[0],{total:800,tradeIn:{device:'Телефон',amount:200}});
      App.ACT.returnDlg('ret')
    }""")
    refund=page.locator('#modal [data-act=returnOk]')
    if role=='seller':
        assert not refund.count() and 'управляющ' in page.inner_text('#modal')
    else:
        assert refund.is_disabled() and page.input_value('#rAmount')==''
        page.fill('#rAmount','800')
        assert refund.is_disabled()
        page.fill('#rNote','Проверил зачёт')
        assert refund.is_enabled()
        page.fill('#rq0','1')
        assert refund.is_disabled() and page.input_value('#rAmount')==''
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    page.evaluate("App.closeModal();writes=[];App.reload=async()=>true;App.openShift().openCash=100;App.ACT.tShift()")
    payout=page.locator('#modal [data-act=cashMove][data-id=out]')
    assert payout.is_visible()==(role=='owner')
    if role=='owner':
        payout.click()
        page.locator('#cmSum').fill('80')
        page.locator('#cmNote').fill('Инкассация')
        page.locator('[data-act=cashMoveOk]').click()
        page.evaluate("""window.committed='1';App.S.cashops.push({
          shiftId:'shift',type:'cashout',amount:-80,method:'cash'
        })""")
        page.locator('[data-act=cashMoveOk]').click()
        assert page.evaluate('writes.length===1 && document.querySelector("#scrim").hidden')
    page.evaluate("writes=[];window.committed=null;App.closeModal();App.ACT.cashMove('in')")
    page.locator('#cmSum').fill('9.25')
    page.locator('#cmNote').fill('Размен')
    page.evaluate("App.openShift().id='replacement'")
    page.locator('[data-act=cashMoveOk]').click()
    assert not page.evaluate('writes')
    page.evaluate("App.closeModal();App.ACT.closeShift()")
    page.locator('#csCash').fill('0')
    page.locator('#csNote').fill('Пересчёт')
    page.evaluate("App.openShift().status='closed'")
    page.locator('[data-act=closeShiftOk]').click()
    assert not page.evaluate('writes')
    page.evaluate("App.closeModal();App.ACT.openShiftDlg()")
    page.locator('#shCash').fill('100.25')
    page.locator('#shNote').fill('Начало смены')
    page.locator('[data-act=openShiftOk]').click()
    page.locator('[data-act=openShiftOk]').click()
    calls=page.evaluate('writes')
    assert len(calls)==2 and calls[0]==calls[1]
    assert calls[0]['name']=='pos_shift_operation' and calls[0]['args']['p_note']=='Начало смены'
    assert calls[0]['args']['p_amount']==100.25 and calls[0]['args']['p_request']
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')


def continuous_catalog(page, width):
    def change_mode(mode):
        if width<=760:
            page.click('#pos-panel-catalog [data-act=menu]')
            page.click('[data-act=mpSettings]')
            page.click(f'[data-act=mpMode][data-id={mode}]')
        else:
            page.select_option('#tMode',mode)
    page.evaluate("""localStorage.setItem("icase_till_mode_"+App.me.id, '"favorites"')""")
    page.reload()
    page.wait_for_selector('#plist')
    if width<=760:
        assert page.is_visible('.mp-grid')
    else:
        assert page.input_value('#tMode')=='all'
    page.evaluate("""()=>{
      const s=App.S;
      s.products=Array.from({length:139},(_,i)=>({
        ...s.products[0],id:'item'+i,name:'Кабель '+String(i).padStart(3,'0'),
        sku:'TESTSKU-'+i,barcode:'B'+i,stock:{wh:3},price:1234
      }));
      s.services=[{id:'service',name:'Установка',price:340}];
      App.render();
    }""")
    feed=page.locator('#plist')
    assert not page.locator('#pos-panel-catalog :is(.t-pages,.t-bar,.t-state,.t-code,[data-act=tStar],[data-id=favorites])').count()
    assert 'TESTSKU' not in feed.inner_text()
    assert page.locator('#pos-panel-catalog [data-act=posStep][data-id=cart]').count()==1
    if width<=760:
        assert page.locator('#pos-step-cart.mp-total').is_visible()
    def load_all(count):
        start=feed.locator('button').count()
        assert 0 < start < count
        assert feed.evaluate('e=>e.scrollTop')==0
        while start < count:
            feed.evaluate('e=>e.scrollTop=e.scrollHeight')
            page.wait_for_function("n=>document.querySelectorAll('#plist button').length>n",arg=start)
            start=feed.locator('button').count()
        return feed.locator('button').evaluate_all('items=>items.map(el=>el.dataset.id)')
    products=['item'+str(i) for i in range(139)]
    assert load_all(140)==products+['service']
    item=feed.locator('[data-id=item133]')
    item.scroll_into_view_if_needed()
    offset=feed.evaluate('e=>e.scrollTop')
    item.click()
    page.wait_for_function("App.pos.cart[0]?.productId==='item133' && document.querySelector('#plist [data-id=item133] :is(.mp-stock,small)').innerText.includes('2')")
    if width<961:
        page.locator('#pos-step-cart').click()
        page.locator('#pos-panel-cart [data-act=posStep]').click()
    assert abs(feed.evaluate('e=>e.scrollTop')-offset)<2
    if width<=760:page.click('.mp-tabs [data-id=search]')
    page.locator('#posQ').fill('TESTSKU-137')
    page.wait_for_selector('#posPick [data-pick=item137]')
    page.locator('#posQ').fill('')
    if width<=760:page.click('.mp-tabs [data-id=catalog]')
    feed.wait_for()
    assert abs(feed.evaluate('e=>e.scrollTop')-offset)<2
    for mode in ['folders','grid']:
        change_mode(mode)
        if mode=='folders':
            page.locator('[data-act=tFolder],[data-act=mpFolder]').filter(has_text='Чехлы').click()
        if width<=760 and mode=='grid':
            assert load_all(140)==products+['service']
        else:
            assert load_all(139)==products
    change_mode('all')
    assert feed.evaluate("e=>!e.scrollTop && e.querySelectorAll('button').length<140")

    # Walk a full-size local inventory with no network, then back to the start.
    page.evaluate("""()=>{
      App.S.products=Array.from({length:1730},(_,i)=>({
        ...App.S.products[0],id:'deep'+i,name:'Кабель '+String(i).padStart(4,'0')+
          (i%2?' очень длинное название '.repeat(3):''),barcode:'C'+i
      }));
      App.S.services=[];
      App.ACT.tMode('all');
    }""")
    page.context.set_offline(True)
    visited=page.evaluate("""async ()=>{
      const seen=new Set();
      for(let i=0;i<120;i++){
        // The offline event can replace the view between animation frames.
        const list=document.querySelector('#plist');
        const ids=Array.from(list.querySelectorAll('button'),row=>row.dataset.id);
        if(new Set(ids).size!==ids.length)throw Error('duplicate feed row');
        for(const id of ids)seen.add(id);
        if(seen.has('deep1729'))break;
        list.scrollTop=list.scrollHeight;
        await new Promise(requestAnimationFrame);
      }
      return [...seen]
    }""")
    assert visited==['deep'+str(i) for i in range(1730)],(len(visited),visited[-3:])
    assert feed.locator('button').count()<=240
    feed.locator('[data-id=deep1729]').click()
    page.wait_for_function("App.pos.cart.some(i=>i.productId==='deep1729')")
    page.wait_for_function("document.querySelector('#plist [data-id=deep1729] :is(.mp-stock,small)')?.innerText.includes('2')")
    if width<961:
        page.locator('#pos-step-cart').click()
        page.locator('#pos-panel-cart [data-act=posStep]').click()
    assert feed.evaluate('e=>e.scrollHeight-e.clientHeight-e.scrollTop<3')
    feed.evaluate('e=>e.scrollTop=0')
    feed.locator('[data-id=deep0]').wait_for()
    assert feed.locator('button').first.get_attribute('data-id')=='deep0'
    assert feed.locator('button').count()<=240
    page.context.set_offline(False)


def match_devices(page):
    page.evaluate('''()=>{
      const {S}=App;
      const phone={id:'p16',name:'Apple смартфон',model:'iPhone 16 Pro',memory:'256GB',color:'Титан',
        trackSerial:true,price:110000,condition:'Новый',stock:{wh:4,remote:1}};
      S.products=[...S.products,phone,{...phone,id:'pending',approval:'pending_create'},
        {...phone,id:'other',model:'iPhone 15',sku:'Pro',barcode:'1616256',memory:'128 ГБ',trackSerial:false}];
      const u={productId:'p16',whId:'wh',status:'in_stock',condition:'Б/у отличное',batteryHealth:96,price:89990.15};
      S.units=[{...u,id:'first',imei:'490154203237518',imei2:'356938035643809'},
        {...u,id:'second',serialNo:'ABC-9955',batteryHealth:80,price:79990},
        {...u,id:'pending1',productId:'pending',serialNo:'notapproved'},
        {...u,id:'away',whId:'remote',serialNo:'otherpoint'},
        {...u,id:'hold',status:'reserved',serialNo:'reserved'},
        {...u,id:'unsynced',serialNo:'offline'}];
      App.localPos.held=id=>id==='unsynced';App.render();
    }''')
    if page.viewport_size['width']<=760:page.click('.mp-tabs [data-id=search]')
    page.fill('#posQ','айфон16 про 256')
    page.click('[data-act=tMatch]')
    rows=page.locator('.dm-item')
    assert rows.count()==2 and '9955' in rows.first.inner_text(),page.inner_text('#modal')
    assert page.evaluate('''()=>['#modal','.device-match','.dm-fields','.dm-item'].every(s=>{
      const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth+1})''')
    for code,expected in [('pro','128 ГБ'),('1616256','128 ГБ'),('abc-9955','9955')]:
        page.fill('#dmQuery',code)
        assert rows.count()==1 and expected in rows.first.inner_text()
    page.fill('#dmQuery','iPhone16 Pro 256 ГБ')
    page.select_option('#dm-memory','256 ГБ')
    page.select_option('#dm-color','Титан')
    page.select_option('#dm-condition','Б/у отличное')
    page.select_option('#dmBattery','90')
    page.fill('#dmMax','89 990,14')
    assert not rows.count()
    page.fill('#dmMax','89 990,155')
    assert 'копеек' in page.inner_text('#dmStatus')
    page.fill('#dmMax','89 990,15')
    assert rows.count()==1 and '7518' in rows.first.inner_text()
    page.evaluate('App.S.units[0].price=90000')
    rows.first.click()
    assert not rows.count() and not page.evaluate('App.pos.cart.length')
    page.click('#dmReset')
    page.fill('#dmQuery','356938035643809')
    assert rows.count()==1
    rows.first.click()
    page.wait_for_selector('#scrim',state='hidden')
    assert page.evaluate("App.pos.cart.length===1 && App.pos.cart[0].unitId==='first' && App.pos.cart[0].price===90000")
    page.click('[data-act=tMatch]')
    page.fill('#dmQuery','16 про')
    assert rows.count()==1 and '9955' in rows.first.inner_text()
    page.evaluate("App.S.units[1].status='reserved'")
    rows.first.click()
    assert not rows.count() and page.evaluate('App.pos.cart.length===1')
    page.click('#dmReset')
    page.fill('#dmQuery','16')
    assert not rows.count()
    page.fill('#dmQuery','15')
    rows.first.click()
    assert page.evaluate("App.pos.cart.length===2 && App.pos.cart[1].productId==='other'")
    page.click('[data-act=tMatch]')
    page.fill('#dmQuery','15')
    assert '3 шт.' in rows.first.inner_text()
    page.evaluate("App.point().cashWh='svc'")
    rows.first.click()
    assert page.is_hidden('#scrim') and page.evaluate('App.pos.cart.length===2')


def main():
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width,role,shift in [(320,'seller',True),(1440,'owner',True),(390,'owner',False),(810,'seller',False)]:
            page=setup(browser,width,role,errors,'/?ws=pos'+('&openShift' if shift else '')+'#pos')
            workspace_exit(page,width)
            page.close()
        for width in (320,1366):
            page=setup(browser,width,'seller',errors,'/?ws=pos&openShift#pos')
            payment_recovery(page)
            print(width,'payment recovery OK',flush=True)
            page.close()
            page=setup(browser,width,'seller',errors,'/?ws=pos&openShift#pos')
            match_devices(page)
            print(width,'device matcher OK',flush=True)
            page.close()
        for width,height in ((375,667),(1280,600)):
            page=setup(browser,width,'owner',errors)
            register_menu(page,width,height)
            print(width,height,'register menu OK',flush=True)
            page.close()
        for width in (390,1440):
            page=setup(browser,width,'seller',errors,'/?ws=pos&openShift#pos')
            continuous_catalog(page,width)
            print(width,'continuous catalog OK',flush=True)
            page.close()
        for width in (390,1440,320,810):
            for role in ('owner','seller'):
                page=setup(browser,width,role,errors,'/?ws=pos&openShift#pos')
                exercise(page,width,role)
                print(width,role,'OK',flush=True)
                page.close()
        browser.close()
    assert not errors,errors


if __name__=='__main__':
    main()

"""Exercise retail availability, purchase planning and draft writes against local fixtures."""
from crm_workflows import os, setup, sync_playwright

SEED = '''()=>{
  const {S}=App,pt=App.point().id,p=S.products[0];
  S.points.push({id:'second',name:'Центр',cashWh:'other'});
  S.warehouses.push({id:'reserve',name:'Заказы сайта',pointId:pt},{id:'other',name:'Центр',pointId:'second'},
    {id:'held',kind:'Резерв',name:'Резерв магазина',pointId:pt});
  S.settings[0].siteReserveWh='reserve';
  Object.assign(p,{stock:{wh:4,reserve:2,held:1,svc:40,other:0},minQty:8,name:'Чехол MagSafe для iPhone 16 Pro'});
  S.products=[p,{...p,id:'phone',name:'iPhone 16 Pro 256 ГБ',minQty:0,trackSerial:true,stock:{wh:3,reserve:1}}];
  S.units=['in_stock','in_stock','reserved','reserved'].map((status,i)=>({id:'sn'+i,productId:'phone',
    status,whId:i===3?'reserve':'wh',serialNo:'TEST-'+i}));
  S.preorders=[{productId:p.id,status:'arrived',pointId:pt},{productId:'phone',unitId:'sn2',status:'arrived',pointId:pt}];
  S.preorders.push({productId:p.id,status:'waiting',pointId:pt},{productId:p.id,status:'waiting',pointId:'second'});
  S.waitlist=[{productId:p.id,status:'open',qty:7,pointId:pt},{productId:p.id,status:'open',qty:4,pointId:'second'}];
  S.lostdemand=[{productId:p.id,qty:3,pointId:pt,createdAt:new Date().toISOString()}];
  S.porders=['partial','draft','cancelled','done','sent','sent'].map((status,i)=>({id:'po'+i,num:'З-'+(100+i),
    whId:i===4?'other':i===5?'svc':'wh',status,supplierId:'supplier',lines:[{productId:p.id,qty:i===1?1:5,received:i?0:3,cost:1250.55}]}));
  App.offersFor=()=>[{supplierId:'supplier',price:1250.55}];
  App.ui.anPoint=pt;App.render();
}'''


def check(browser, width, role):
    errors=[]
    page=setup(browser,width,role,errors,'/?ws=crm&openShift#stock')
    page.wait_for_selector('.stock-balance-btn')
    page.evaluate(SEED)
    page.evaluate('''async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}''')
    hit=page.tap if width<500 else page.click
    def fit():
        assert page.evaluate('''()=>[document.documentElement,...document.querySelectorAll('#modal, #modal .tbl-wrap')]
          .every(el=>el.scrollWidth<=el.clientWidth+1)'''),(width,page.locator('#modal').inner_text())
    def capture(name):
        if role=='owner' and os.getenv('STOCK_OUTPUT'):
            page.evaluate('document.activeElement.blur()')
            page.evaluate('''async()=>{await document.fonts.ready;await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{})))}''')
            page.wait_for_selector('#toast',state='hidden')
            page.screenshot(path=os.path.join(os.environ['STOCK_OUTPUT'],name+('' if width==390 else str(width))+'.png'))
    assert page.evaluate('''()=>{
      const [p,phone]=App.S.products,b=App.stockBalance(p),s=App.stockBalance(phone);
      const old=App.localPos;
      App.localPos={held:id=>id==='sn0',reserved:wh=>wh==='wh'?1:0};
      const free=[App.freeQty(p),App.freeQty(phone)];App.localPos=old;
      return b.free===3&&b.total===7&&b.reserved===4&&s.total===4&&s.free===2&&s.reserved===2&&
        free.join()==='2,1'&&!App.whereElse(p,'wh')&&App.qtyIn(p,'wh')===4;
    }''')
    badge=page.locator('.stock-balance-btn[data-id=product]').first
    assert 'Резерв 4' in badge.inner_text(),badge.inner_text()
    assert 'Свободно' in page.inner_text('.stock-summary-line')
    hit('.stock-balance-btn[data-id=product]')
    page.wait_for_selector('.stock-detail')
    fit(); capture('balance')
    assert page.locator('.stock-detail dd').all_text_contents()==(['7','4','3','7'] if role=='owner' else ['7','4','3'])
    page.evaluate('''()=>{
      App.closeModal();const {S}=App;
      S.porders.shipments=[{src:'other',dst:'wh',product_id:'product',qty:'2',dispatched:true},
        {src:'wh',dst:'other',product_id:'product',qty:3,dispatched:true},
        {src:'other',dst:'wh',product_id:'product',qty:8,dispatched:false},
        {src:'other',dst:'wh',product_id:'phone',qty:1,dispatched:true}];
    }''')
    hit('.stock-balance-btn[data-id=product]')
    assert page.locator('.stock-detail dd').all_text_contents()==(['7','4','3','12'] if role=='owner' else ['7','4','3'])
    if role=='owner':
        assert 'Центр →' in page.inner_text('.stock-detail') and '→ Центр' in page.inner_text('.stock-detail')
        assert page.evaluate('''()=>{
          const r=App.anProdStats(90,App.ui.anPoint).find(x=>x.p.id==='product');
          return r.incoming===4 && r.draft===1 && r.need===2 && App.incomingStock('second').get('product').qty===8;
        }''')
        fit()
        page.evaluate('''()=>{
          const rpc=App.api.rpc;
          App.api.rpc=async(name,args)=>{
            if(name!=='shipment_board')return rpc(name,args);
            window.lookup=args;return {stores:[],docs:[]};
          };
        }''')
        hit('.stock-detail [data-act=stockShipments]')
        assert page.input_value('#shFilter')=='road' and page.input_value('#shSearch')=='Чехол MagSafe для iPhone 16 Pro'
        assert page.evaluate('lookup.p_state==="road" && lookup.p_query===App.S.products[0].name && !lookup.p_archive')
    else:
        assert not page.locator('[data-act=stockShipments]').count()
    page.evaluate('App.closeModal();App.ui.stockWh="wh";App.render()')
    hit('.stock-balance-btn[data-id=product]')
    assert page.locator('.stock-detail dd').all_text_contents()==(['4','1','3','4'] if role=='owner' else ['4','1','3'])
    assert page.inner_text('.stock-scope')==page.evaluate('App.whName("wh")')
    assert 'Сверьте остаток' not in page.inner_text('.stock-detail')
    assert '→ Центр' not in page.inner_text('.stock-detail')
    assert page.locator('.stock-detail [data-act=poOpen]').count()==int(role=='owner')
    fit()
    page.evaluate('App.closeModal()')
    hit('.stock-balance-btn[data-id=phone]')
    assert page.locator('.stock-detail dd').all_text_contents()==(['3','1','2','1'] if role=='owner' else ['3','1','2'])
    assert 'TEST-3' not in page.inner_text('.stock-detail')
    assert 'TEST-2' in page.inner_text('.stock-detail')
    fit()
    page.evaluate('App.closeModal();App.ui.stockWh="";App.S.porders=[...App.S.porders];App.render()')
    hit('.stock-balance-btn[data-id=product]')
    hit('.stock-detail [data-act=quickReceive]')
    page.wait_for_selector('#fastIn .fi-line')
    page.evaluate("App.closeModal()")
    hit('.stock-balance-btn[data-id=phone]')
    hit('.stock-detail [data-act=unitHist][data-id=sn2]')
    page.wait_for_selector('.device-passport')
    assert 'TEST-2' in page.inner_text('.device-codes') and 'В резерве' in page.inner_text('.device-passport header')
    page.evaluate("App.closeModal()")
    hit('.stock-balance-btn[data-id=product]')
    hit('.stock-detail [data-act=openProduct]')
    page.wait_for_selector('#modal .pstock')
    page.evaluate("App.closeModal()")
    hit('.stock-balance-btn[data-id=product]')
    if role=='seller':
        assert not page.locator('[data-act=poOpen]').count()
        page.evaluate('''()=>{App.closeModal();window.audit=[];
            const p=App.S.products[0];p.stock.wh=1;App.posCart.posAdd(p.id);
            if(App.pos.cart.length)throw Error('sold pooled reserve');
            p.stock.wh=2;App.posCart.posAdd(p.id);App.ACT.posClear();
            App.posCart.posAdd(p.id);App.ACT.posClearConfirmed();
            App.posCart.posAdd(p.id);App.ACT.posDel(0);}''')
        assert page.evaluate("audit.length===2&&audit[0].action.includes('очищен')&&audit[1].action.includes('удалена')&&audit.every(a=>a.staff_id===App.me.id&&a.entity==='shift'&&a.entity_id===App.openShift().id)")
    else:
        hit('.stock-detail [data-act=poOpen][data-id=po0]')
        page.wait_for_selector('[data-act=poReceive]')
        page.evaluate("App.closeModal();location.hash='analytics'")
        hit('[data-act=anTab][data-id=stock]')
        hit('[data-act=anBuy]')
        hit('.buy-list details:first-of-type summary')
        fit(); capture('plan')
        assert 'Цель 10 − свободно 3 − в пути 2 − в черновиках 1 = 4 шт.' in page.locator('.buy-list').inner_text()
        assert 'Предзаказы 1, лист ожидания 7' in page.locator('.buy-list').inner_text()
        page.evaluate('''()=>{window.calls=[];App.reload=async()=>true;
          App.api.rpc=async(name,a)=>{calls.push([name,a]);return 'saved'};
          App.authorizeExport=async()=>true;App.download=(_,text)=>window.csv=text}''')
        hit('[data-act=anBuyCsv]')
        assert page.evaluate("csv.includes('10;2;1;4')"),page.evaluate('csv')
        hit('[data-act=anBuyPo]')
        page.wait_for_function('calls.length===1')
        assert page.evaluate("calls[0][1].p_head.wh_id==='wh'&&calls[0][1].p_lines[0].qty===4")
        page.wait_for_selector('[data-act=poNew]')
        page.evaluate('''()=>{App.S.porders=[...App.S.porders,{...App.S.porders[1],id:'new',lines:[{productId:'product',qty:4}]}];
          if(App.anProdStats(90,App.ui.anPoint)[0].need)throw Error('duplicate purchase');
          App.ACT.poNew(null,null,{supplierId:'supplier',whId:'wh',lines:[{productId:'product',qty:2,cost:111}]})}''')
        for value in ('1 25,00','1.255','bad',''):
            page.fill('#poCost0',value)
            assert page.inner_text('#poTotal')=='—'
            hit('[data-act=poSave][data-id=draft]')
            assert page.evaluate('calls.length')==1
        page.fill('#poCost0','1 250,55')
        page.select_option('#poWh','other')
        assert page.input_value('#poCost0')=='1 250,55'
        assert page.evaluate("App.$('#poTotal').textContent===App.money(2501.1)")
        assert '501,10' in page.inner_text('#poTotal')
        fit();capture('order')
        hit('[data-act=poSave][data-id=draft]')
        page.wait_for_function('calls.length===2')
        assert page.evaluate("calls[1][1].p_lines[0].cost===1250.55&&calls[1][1].p_head.wh_id==='other'")
        assert page.evaluate('''async()=>{
          const items=App.S.products.map((p,i)=>({p,need:2,offer:{supplierId:'s'+i,price:25}}));
          const attempts=[];App.api.rpc=async(name,args)=>{if(name!=='save_purchase_drafts')throw Error(name);
            attempts.push(args.p_orders.map(o=>o.p_head.request_id));throw Error('connection lost')};
          for(const rows of [items,items.slice().reverse()])try{await App.poFromNeeds(rows)}catch(e){if(e.message!=='connection lost')throw e}
          App.api.rpc=async(_,args)=>{
            App.S.porders=args.p_orders.map(o=>({id:o.p_head.request_id,lines:[],status:'draft'}));
            throw Object.assign(Error('lost response'),{transport:true});
          };
          await App.poFromNeeds(items);
          return new Set(attempts[0]).size===2&&attempts[0].join()===attempts[1].join()&&
            App.S.porders.map(o=>o.id).join()===attempts[0].join();
        }''')
    assert not errors,errors
    page.close()
    print(width,role,'OK')


def purchase_selection(browser,width):
    errors=[]
    page=setup(browser,width,'owner',errors,'/?ws=crm&openShift#stock')
    page.wait_for_selector('.stock-balance-btn')
    page.evaluate(SEED.replace("App.offersFor=()=>[{supplierId:'supplier',price:1250.55}];",''))
    page.evaluate('''()=>{
      const {S}=App,[p,phone]=S.products;
      phone.minQty=3;p.sku='same';
      S.sprices=[{id:1,productId:'phone',sku:p.sku,name:p.name,supplierId:'supplier',price:1},
        {id:2,productId:p.id,supplierId:'supplier',price:1250.55}];
      S.warehouses=[...S.warehouses,{id:'new',pointId:App.point().id,name:'Второй склад'}];
      window.calls=[];App.api.rpc=async(name,a)=>{calls.push([name,a]);return 'saved'};
      App.authorizeExport=async()=>true;App.download=(_,text)=>window.csv=text;
      App.reload=async()=>true;App.ACT.anBuy();
    }''')
    hit=page.tap if width<500 else page.click
    assert page.evaluate("App.$('#buySum b').textContent===App.money(5003.2)")
    assert not page.is_visible('#buyMore')
    hit('#buyAll')
    assert page.is_disabled('[data-act=anBuyPo]') and page.is_disabled('[data-act=anBuyCsv]')
    hit('.buy-row:has-text("Чехол") input')
    assert page.evaluate("App.$('#buySum b').textContent===App.money(5002.2)&&App.$('#buyAll').indeterminate")
    hit('[data-act=anBuyCsv]')
    assert page.evaluate("csv.includes('Чехол')&&!csv.includes('256 ГБ')")
    page.evaluate("App.S.points=App.S.points.map((pt,i)=>i?pt:{...pt,cashWh:'new'})")
    hit('[data-act=anBuyPo]')
    page.wait_for_selector('.buy-list:has-text("Второй склад")')
    assert page.evaluate("!calls.length&&App.$('#buyAll').indeterminate")
    page.evaluate("App.S.sprices=App.S.sprices.map(o=>o.id===2?{...o,price:123.45}:o)")
    hit('[data-act=anBuyPo]')
    page.wait_for_function("App.$('#buySum b').textContent===App.money(493.8)")
    assert page.evaluate("!calls.length&&App.$('#buyAll').indeterminate")
    hit('[data-act=anBuyPo]')
    page.wait_for_function('calls.length===1')
    assert page.evaluate('''()=>{const {p_head:h,p_lines:l}=calls[0][1];
      return h.wh_id==='new'&&l.length===1&&l[0].product_id==='product'&&l[0].qty===4&&l[0].cost===123.45}''')
    page.wait_for_selector('[data-act=poNew]')
    page.evaluate('''()=>{
      const {S}=App;
      S.products=Array.from({length:51},(_,i)=>({...S.products[0],id:'test'+i,sku:'a'+i,name:'Товар '+i,
        stock:{},minQty:1,costKnown:false}));
      S.sprices=S.products.slice(1).map(p=>({sku:p.sku,supplierId:'supplier',price:12.39}));
      App.ACT.anBuy();
    }''')
    assert 'Без цены: 1' in page.inner_text('#buySum')
    assert page.evaluate("App.$('#buySum b').textContent===App.money(619.5)")
    hit('#buyAll')
    hit('#buyMore')
    assert not page.is_visible('#buyMore') and not page.locator('.buy-row input:checked').count()
    hit('.buy-row:has-text("Товар 50") input')
    hit('[data-act=anBuyCsv]')
    assert page.evaluate("csv.includes('Товар 50;')&&csv.split('\\n').length===2")
    assert not errors,errors
    page.close()
    print(width,'purchase selection OK')


def serial_stock(browser,width,role):
    errors=[]
    p=setup(browser,width,role,errors,'/?ws=crm&openShift#stock')
    p.wait_for_selector('.stock-balance-btn')
    p.evaluate(SEED)
    p.evaluate('''()=>{
      const {S}=App;
      Object.assign(S.units[0],{imei:'490154203237518',imei2:'356938035643809'});
      S.units.push({...S.units[0],id:'shipping',status:'in_transit'},
        {...S.units[0],id:'old',status:'sold'});
      App.localPos={...App.localPos,held:id=>id==='sn0',reserved:(w,id)=>w==='wh'&&id==='phone'?1:0};
    }''')
    p.select_option('#stockAvailability','serial')
    assert 'расхождений нет' in p.inner_text('#stockBody')
    p.evaluate('''()=>{App.S.products[1].stock.wh=4;
      App.S.units.push({id:'extra',whId:'other',productId:'phone',status:'in_stock',serialNo:'EXTRA'});App.render()}''')
    result=p.inner_text('#stockBody')
    assert 'остаток 4, устройств 3' in result,result
    assert ('остаток 0, устройств 1' in result)==(role=='owner'),result
    p.evaluate('App.S.products[1].stock.other=8;App.render()')
    p.click('.stock-balance-btn[data-id=phone]')
    assert p.locator('.stock-detail dd').first.inner_text()==('13' if role=='owner' else '5')
    assert ('Центр' in p.inner_text('.stock-detail'))==(role=='owner')
    p.evaluate('App.closeModal();delete App.S.products[1].stock.other;App.render()')
    if role=='owner':
        p.evaluate('App.ui.stockWh="other";App.render()')
        assert 'остаток 0, устройств 1' in p.inner_text('#stockBody')
        assert 'остаток 4' not in p.inner_text('#stockBody')
    p.evaluate('''()=>{App.ui.stockWh='wh';App.S.products[1].stock.wh=3;
      App.S.units[1].serialNo=App.S.units[0].imei2;App.render()}''')
    assert 'повтор кода 356938035643809' in p.inner_text('#stockBody')
    p.click('.stock-balance-btn[data-id=phone]')
    assert 'повтор кода' in p.inner_text('.stock-detail')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.evaluate('App.closeModal();App.S.units[1].serialNo="";App.render()')
    assert 'без кода: 1' in p.inner_text('#stockBody')
    p.evaluate('App.S.products.stockIncomplete=true;App.render()')
    assert 'нужны полные остатки' in p.inner_text('#stockBody')
    assert not errors,errors
    p.close()
    print(width,role,'serial stock OK',flush=True)


def idle_stock(browser,width,role):
    errors=[]
    page=setup(browser,width,role,errors,'/?ws=crm&openShift#stock')
    page.wait_for_selector('.stock-balance-btn')
    page.evaluate(SEED)
    page.evaluate('''()=>{
      const {S}=App,[p,phone]=S.products;
      const ago=n=>{const d=App.shiftCalendarDays(new Date(),-n);d.setHours(23,59,59);return d.toISOString()};
      S.settings[0].deadDays=45;
      Object.assign(p,{cost:1250.55,costKnown:true,createdAt:ago(45)});
      phone.createdAt=ago(90);S.units=S.units.map(u=>({...u,status:'reserved'}));
      S.products=[p,phone,{...p,id:'recent',createdAt:ago(44)},
        {...p,id:'heldOnly',stock:{wh:1}},{...p,id:'undated',createdAt:null}];
      S.preorders=[...S.preorders,{productId:'heldOnly',status:'arrived',pointId:App.point().id}];
      S.sales=[];App.render();
    }''')
    page.select_option('#stockAvailability','dead')
    ids=lambda:page.locator('.stock-balance-btn').evaluate_all('els=>els.map(el=>el.dataset.id)')
    assert ids()==['product'],page.inner_text('#stockBody')
    summary=page.inner_text('.stock-summary-line').replace('\xa0',' ')
    assert '45+' in summary and 'Свободно: 3 шт.' in summary,summary
    if role=='owner':
        assert '3751,65' in summary.replace(' ',''),summary
    else:
        assert 'Заморожено' not in summary
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    page.evaluate('''()=>{
      App.S.sales=[{id:'s',createdAt:new Date().toISOString(),pointId:'second',whId:'other',items:[{productId:'product',qty:1}]}];App.render();
    }''')
    assert not ids()
    wh='[data-stock-quick=wh]'
    page.select_option(wh,'wh')
    assert ids()==['product']
    page.select_option(wh,'other')
    assert not ids()
    page.select_option(wh,'wh')
    page.evaluate('App.S.products[0].costKnown=false;App.render()')
    if role=='owner':assert 'Заморожено: —' in page.inner_text('.stock-summary-line')
    page.evaluate('''()=>{
      App.ui.tagPick.add('product');const ready=App.dataReady;
      App.dataReady=k=>k!=='sales'&&ready(k);App.render();
    }''')
    assert 'нужны полные данные' in page.inner_text('#stockBody') and not ids()
    assert page.evaluate('!App.ui.tagPick.size && !App.ui.stockFilteredIds.length')
    page.select_option('#stockAvailability','all')
    assert 'product' in ids()
    assert not errors,errors
    page.close()
    print(width,role,'idle stock OK')


def opening_stock(browser,width):
    errors=[]
    page=setup(browser,width,'owner',errors)
    page.evaluate('''()=>{
      window.docs=[];window.calls=[];window.connectionLost=true;
      App.reload=async()=>{App.S.docs=docs.slice();return !window.incomplete};
      App.api.invoke=async(_,args)=>{
        if(args.action==='check')return {counts:{store:2,product:1,variant:0,folder:0,counterparty:0},
          stores:[{id:'a',name:'Точка 1'},{id:'b',name:'Точка 2'}],priceTypes:[]};
        const rows={product:[{id:'cover',name:'Чехол',barcodes:['100101'],prices:{},variants:0,buy:25.55}],
          stock:[{id:'cover',by:{a:2,b:5}}]}[args.kind]||[];
        return {rows,size:rows.length,next:null};
      };
      App.api.doc=async(head,lines)=>{
        calls.push([head,lines]);const doc={type:'in',num:'П-'+calls.length,whTo:head.wh_to,status:'posted',note:head.note};
        docs.push(doc);if(connectionLost){window.connectionLost=false;throw Error('Связь прервана')}return doc;
      };
    }''')
    hit=page.tap if width<500 else page.click
    def open_form():
        page.evaluate('App.ACT.msDlg()')
        page.fill('#msTok','fixture')
        hit('[data-act=msCheck]')
        page.uncheck('#msGoods')
        page.check('#msStock')
        for store in ('a','b'):
            page.select_option('#msWh_'+store,'wh')
    open_form()
    hit('[data-act=msRun]')
    page.wait_for_selector('#msLog :text("Связь прервана")')
    hit('[data-act=msRun]')
    page.wait_for_selector('#msLog .ok')
    assert page.evaluate('calls.map(([,lines])=>lines[0].qty)')==[2,5]
    page.evaluate('App.closeModal()')
    open_form()
    hit('.ms-history summary')
    assert 'П-2' in page.inner_text('.ms-history')
    assert page.evaluate("document.querySelector('#modal').scrollWidth<=document.querySelector('#modal').clientWidth+1")
    page.select_option('#msWh_a','new')
    hit('[data-act=msRun]')
    page.wait_for_selector('#msLog .ok')
    assert page.inner_text('#msLog').count('уже перенесено')==2
    assert page.evaluate('calls.length')==2
    assert not errors,errors
    page.close()
    print(width,'opening stock retry OK')


def unit_search(browser,width,role):
    errors=[]
    p=setup(browser,width,role,errors,'/?ws=crm&openShift#stock')
    p.wait_for_selector('.stock-balance-btn')
    p.evaluate("""()=>{
      const s=App.S,pt=App.point().id,base=s.products[0];
      s.warehouses.push({id:'b',name:'Б',pointId:pt},{id:'outside',name:'Другая точка',pointId:'other'});
      s.products=[{...base,id:'held',name:'Резервный телефон',trackSerial:true,stock:{wh:4}},
        {...base,id:'both',name:'Два склада',trackSerial:true,stock:{wh:1,b:1,outside:1}}];
      s.units=['wh','wh','wh','wh','wh','b','outside','wh'].map((whId,i)=>({
        whId,id:'u'+i,productId:i<4?'held':'both',status:i<4?'reserved':i===7?'sold':'in_stock',
        imei:'49015420323751'+i,imei2:'35693803564380'+i,serialNo:'TESTSN000'+i}));
      App.render();
    }""")
    def matches(wh,i,expected,avail='all'):
        for field in ['imei','imei2','serialNo']:
            actual=p.evaluate("""([wh,i,field,avail])=>{
              App.ui.stockWh=wh;App.ui.sf.avail=avail;App.ui.stockQ=App.S.units[i][field];App.render();
              return [...document.querySelectorAll('#view .stock-balance-btn')].map(e=>e.dataset.id);
            }""",[wh,i,field,avail])
            assert actual==expected,(role,width,wh,i,field,actual,expected)
    p.select_option('#stockAvailability','out')
    p.fill('#stockQ','TESTSN0007')
    p.wait_for_selector('#view .stock-balance-btn',state='detached')
    p.fill('#stockQ','490154203237510')
    p.wait_for_selector('#view .stock-balance-btn[data-id=held]')
    matches('',0,['held'],'out')
    p.click('.stock-balance-btn[data-id=held]')
    assert p.locator('.stock-detail dd').all_text_contents()[:3]==['4','4','0']
    p.evaluate('App.closeModal()')
    for wh,own,other in [('wh',4,5),('b',5,4)]:
        matches(wh,own,['both'])
        matches(wh,other,[])
    matches('',6,['both'] if role=='owner' else [])
    matches('',7,[])
    assert not errors,errors
    p.close()
    print(width,role,'unit search OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in [360,390,1440]:
            for role in ('owner','seller'):unit_search(browser,width,role)
        for width in [390,320,810,1024,1440]:
            if width in (320,1440):purchase_selection(browser,width)
            opening_stock(browser,width)
            for role in ('owner','seller'):
                check(browser,width,role)
                if width in (320,1440):
                    serial_stock(browser,width,role)
                    idle_stock(browser,width,role)
        browser.close()

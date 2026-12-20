"""Synthetic payroll, report and cash-flow regressions. External requests blocked."""
from crm_workflows import os, setup, sync_playwright, select_analysis


def manager_navigation(browser,width):
    errors=[]
    page=setup(browser,width,'manager',errors,'/?ws=crm#analytics')
    page.wait_for_selector('#anPer')
    assert page.locator('#anReport').is_visible()
    assert page.locator('#anReport option').count()==13
    assert not page.locator('.an-tabs').is_visible()
    assert page.locator('#anPer').bounding_box()['y']<300
    assert 'Продаж пока нет' in page.inner_text('#view')
    page.select_option('#anPer','7')
    page.focus('#anReport')
    page.keyboard.press('End')
    page.wait_for_function("App.ui.anTab==='dem'")
    assert page.evaluate("document.activeElement.id==='anReport'")
    for report in page.locator('#anReport option').evaluate_all('rows=>rows.map(r=>r.value)'):
        page.select_option('#anReport',report)
        assert page.evaluate("App.ui.anTab") == report
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),report
        assert not page.locator('#view .hint.bad[role=alert]').count(),report
    page.select_option('#anReport','over')
    assert page.input_value('#anPer')=='7'
    page.evaluate("location.hash='reports'")
    page.wait_for_selector('#repPeriod')
    page.select_option('#repPeriod','prev')
    page.go_back()
    page.wait_for_selector('#anPer')
    assert page.input_value('#anPer')=='7'
    page.evaluate("""async()=>{
        const original=App.sb.from;
        App.sb.from=function(name){
            const q=original.call(this,name);
            if(name==='repairs')q.then=resolve=>resolve({error:{message:'Failed to fetch'}});
            return q;
        };
        await App.reload(['repairs']);App.sb.from=original;
    }""")
    for report in ['over','svc']:
        page.select_option('#anReport',report)
        assert 'не полностью' in page.inner_text('#view [role=alert]')
        assert not page.locator('#view .tile').count()
    page.evaluate("location.hash='reports'")
    page.wait_for_selector('#repPeriod')
    assert page.input_value('#repPeriod')=='prev'
    assert 'не полностью' in page.inner_text('#view [role=alert]')
    page.click('#banner button')
    page.wait_for_selector('#view .tile')
    page.evaluate("App.S.movements=Array(1000).fill({at:new Date().toISOString()});App.render()")
    assert 'Нет данных' in page.locator('.tile').filter(has_text='Списано').inner_text()
    assert not errors,errors
    page.close()
    print(width,'manager reports OK',flush=True)


def analytics(page):
    page.wait_for_selector('#anReport',state='attached')
    page.evaluate('''()=>{
      const S=App.S;
      S.staff=[{id:'a',fullName:'Алла'},{id:'b',fullName:'Борис'}];
      S.points=[{id:'east',name:'Восток',cashWh:'wh'},{id:'west',name:'Запад',cashWh:'other'}];
      S.warehouses=[{id:'wh',pointId:'east',name:'Первый'},{id:'other',pointId:'west',name:'Второй'}];
      const p={...S.products[0],name:'Кабель',createdAt:'2025-01-01',cost:1,costKnown:true,stock:{wh:2,other:6},minQty:4};
      S.products=[p,{...p,id:'case',name:'Чехол',cost:2,stock:{wh:1},minQty:0}];
      S.preorders=[];S.waitlist=[];S.lostdemand=[];S.porders=[];S.repairs=[];
      const cable={line:1,productId:p.id,qty:1,price:10,cost:1},cover={line:2,productId:'case',qty:1,price:10,cost:2,disc:5};
      S.sales=[{id:'old',pointId:'west',by:'b',createdAt:'2026-02-08T00:15',total:10,items:[{...cable,line:3}]},
        {id:'sale',pointId:'east',by:'a',createdAt:'2026-03-08T00:00',total:10.99,tradeIn:{amount:4},discount:.01,items:[cable,cover]},
        ...[15,22,29].map(d=>({id:'s'+d,pointId:'east',by:'a',createdAt:'2026-03-'+d+'T00:00',total:10,items:[cable]})),
        {id:'outside',pointId:'east',by:'a',createdAt:'2026-04-05T00:00',total:1000,items:[cable]}];
      S.returns=[{id:'ret',saleId:'old',by:'a',createdAt:'2026-03-10T12:00',amount:9.99,items:[{...cable,line:3}]}];
      Object.assign(App.ui,{anPer:'custom',anFrom:'2026-03-08',anTo:'2026-04-04',anPoint:'east',anTab:'prod'});
      App.authorizeExport=async()=>true;App.download=(_,text)=>window.csv=text;
      App.render();
    }''')
    assert '39,99' in page.inner_text('.antbl') and '35,99' in page.inner_text('.antbl')
    page.fill('#anQ','чех')
    assert 'Кабель' not in page.inner_text('.antbl') and 'Чехол' in page.inner_text('.antbl')
    page.fill('#anQ','')
    page.select_option('#anBasis','abcP')
    page.select_option('#anAbc','A')
    page.select_option('#anXyz','X')
    assert page.locator('.antbl tbody tr').count()==1 and 'Кабель' in page.inner_text('.antbl')
    page.evaluate('App.ACT.anExport()')
    assert page.evaluate("csv.includes('4;39.99;35.99;90;A;A;X')&&!csv.includes('Чехол')"),page.evaluate('csv')
    select_analysis(page,'team')
    page.select_option('#anPoint','')
    page.select_option('#anRank','ret')
    assert 'Борис' in page.locator('.an-team').nth(1).locator('tbody tr').first.inner_text()
    assert page.evaluate('''()=>{
      const [a,b]=document.querySelectorAll('.an-team')[0].tBodies[0].rows;
      const st=App.periodStats(...App.anRange('custom'));
      return a.cells[1].innerText.includes(App.money(-9.99))&&a.cells[2].innerText.includes(App.money(-8.99))&&
        a.cells[4].innerText==='0'&&a.cells[5].innerText==='—'&&a.querySelector('.dlt')&&
        b.cells[1].innerText.includes(App.money(44.99))&&b.cells[6].innerText.includes(App.money(5.01))&&st.rev===35&&st.profit===30;
    }'''),page.locator('.an-team').first.inner_text()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    page.evaluate('''()=>{App.S.sales=App.S.sales.map(s=>s.id==='sale'?{...s,items:[{...s.items[0],costKnown:false}]}:s);App.render()}''')
    assert 'себестоимости' in page.inner_text('.an')
    page.evaluate('''()=>{
      const S=App.S,at=n=>App.shiftCalendarDays(new Date(),-n).toISOString();
      S.sales=[{id:'recent',pointId:'east',by:'a',createdAt:at(0),total:10,items:[{productId:'product',qty:1,price:10,cost:1}]}];
      S.returns=[];S.products=S.products.map(p=>({...p,createdAt:at(120)}));
      S.movements=[{productId:'product',whId:'wh',qty:2,at:at(9)},{productId:'case',whId:'wh',qty:1,at:at(89)}];
      App.ui.anPoint='east';App.render();
    }''')
    select_analysis(page,'stock')
    assert page.inner_text('#anTurn')=='200 дн.' and page.inner_text('#anFrozen').startswith('2')
    page.evaluate('''()=>{
      const S=App.S,moves=S.movements;S.movements=Array(1000).fill(moves[0]);App.render();
      App.turnoverMoves=async()=>moves;
    }''')
    page.click('[data-act=anTurnover]')
    assert page.inner_text('#anTurn')=='200 дн.'
    page.evaluate("App.S.preorders=[{productId:'product',status:'arrived'}]")
    page.click('[data-act=anMove]')
    assert not page.locator('#dFrom,[data-act=anMove]').count()
    page.evaluate('App.S.preorders=[];App.render()')
    page.evaluate('''()=>{
      const S=App.S;
      S.products=S.products.map(p=>p.id==='product'?{...p,trackSerial:true}:p);
      S.units=Array.from({length:8},(_,i)=>({id:'u'+i,productId:'product',whId:i<2?'wh':'other',serialNo:'S'+i,status:i===7?'reserved':'in_stock'}));
      App.render();
    }''')
    assert not page.locator('[data-act=anMove]').count()
    page.evaluate("App.S.units=App.S.units.map(u=>({...u,status:'in_stock'}));App.render()")
    page.click('[data-act=anMove]')
    assert page.input_value('#dFrom')=='other' and page.input_value('#dTo')=='wh'
    page.evaluate('''()=>{
      App.api.rpc=async name=>{if(name!=='shipment_board')throw Error(name);
        return {stores:App.S.warehouses.map(w=>({...w,local:true})),docs:[]}};
    }''')
    page.click('[data-act=shipFromDoc]')
    assert page.input_value('#shFrom')=='other' and page.input_value('#shTo')=='wh'
    assert page.input_value('#shRows input')=='2'
    page.evaluate('''()=>{
      App.closeModal();App.S.porders=Object.assign([],{shipments:[{src:'other',dst:'wh',product_id:'product',qty:2,dispatched:true}]});App.render();
    }''')
    assert not page.locator('[data-act=anMove]').count()
    page.evaluate('''()=>{App.closeModal();App.S.products.stockIncomplete=true;App.render()}''')
    assert page.is_visible('#view [role=alert]') and not page.locator('[data-act=anMove]').count()
    assert page.evaluate("()=>{App.me.role='seller';return !App.VIEWS.analytics.render()}")


def control(page):
    page.evaluate('''()=>{
      const S=App.S,at=h=>new Date(Date.now()-h*36e5).toISOString(),day=n=>App.shiftCalendarDays(new Date(),n).toLocaleDateString('sv');
      S.staff=[{id:'seller',fullName:'Кассир <А>'}];
      const closed={...S.shifts[0],id:'closed',num:'С-2',status:'closed',closedAt:at(1),openCash:10,expectedCash:10,countedCash:9.99,diff:-0.01,hasCount:true};
      S.shifts=[...S.shifts,closed,{...closed,id:'old',closedAt:at(200)}];
      const event={by:'seller',action:'Касса: удалена позиция',entity:'shift',entityId:'closed',at:at(2)};
      S.log=[{...event,id:1},{...event,id:1},{...event,id:2},{...event,id:3,action:'Касса: очищен неоплаченный чек'},
        {...event,id:4,by:'other'},{...event,id:5,entityId:'shift'},{...event,id:6,at:at(200)},{...event,id:7,action:'Касса: изменена цена'}];
      const pre=S.preorders[0],late={...pre,id:'late',num:'ПЗ-2',status:'waiting',dueDate:day(-1)};
      S.preorders=[{...pre,arrivedAt:at(72)},late,{...late,id:'today',dueDate:day(0)},{...late,id:'done',status:'done'}];
      const web=S.siteorders[0];S.siteorders=[{...web,createdAt:at(74),items:[{...web.items[0],from:[{wh:'wh',qty:1}]}]},
        {...web,id:'unheld',createdAt:at(150)},{...web,id:'new',createdAt:at(71),items:[{from:[{qty:1}]}]}];
      const po={id:'po',num:'ЗП-1',status:'partial',supplierId:'supplier',whId:'wh',expectedDate:day(-2),createdAt:at(120),lines:[{productId:'product',qty:3,received:2,cost:300}]};
      S.porders=[po,{...po,id:'draft',status:'draft'},{...po,id:'filled',lines:[]},{...po,id:'due',expectedDate:day(0)}];
      S.products=[{...S.products[0],minQty:1},{...S.products[0],minQty:2,id:'part',stock:{svc:1}}];
      App.api.rpc=async(name,args)=>{window.historyRead=[name,args.p_shift,args.p_staff];return []};
      App.render();
    }''')
    assert page.evaluate('App.control.snapshot().counts')==dict(all=7,cash=1,staff=1,orders=2,hold=2,stock=1)
    assert page.inner_text('#rdBell b')=='7'
    page.click('#rdBell')
    assert '0,01' in page.inner_text('#controlRows') and 'Кассир <А>' in page.inner_text('#controlRows')
    assert page.evaluate('''()=>['#modal','#controlRows','html'].every(s=>{const el=document.querySelector(s);return el.scrollWidth<=el.clientWidth+1})''')
    page.click('#modal [data-act=rdInbox]')
    page.click('#modal [data-act=controlInbox]')
    for group,item,selector in [('cash','Недостача','#fcOps'),('staff','Кассир <А>','#chStaff'),
            ('orders','ЗП-1','#modalTitle:has-text("ЗП-1")'),('orders','ПЗ-2','#modalTitle:has-text("ПЗ-2")'),
            ('hold','ПЗ-1','#modalTitle:has-text("ПЗ-1")'),('hold','Заказ З-1','#modalTitle:has-text("З-1")'),('stock','Чехол','#modalTitle')]:
        page.select_option('#controlGroup',group)
        page.locator('.control-row').filter(has_text=item).click()
        page.wait_for_selector(selector,state='attached')
        assert not page.locator('#controlRows').count(),item
        if group=='staff':assert page.evaluate('window.historyRead')==['cashier_history','closed','seller']
        page.keyboard.press('Escape')
        page.click('.control-summary')
    page.evaluate('App.S.porders=[]')
    page.locator('.control-row').filter(has_text='ЗП-1').click()
    page.wait_for_function("document.querySelectorAll('.control-row').length===6 && document.querySelector('#rdBell b').textContent==='6'")
    page.evaluate('''()=>{App.S.products=Array.from({length:41},(_,i)=>({...App.S.products[0],id:'p'+i,stock:{wh:0}}));App.schedule()}''')
    page.wait_for_selector('[data-key=more]')
    page.select_option('#controlGroup','stock')
    for expected in [40,41]:
        page.click('[data-key=more]')
        assert page.locator('.control-row').count()==expected
    assert not page.locator('[data-key=more]').count()
    page.evaluate('''async()=>{
      const from=App.sb.from,at=new Date().toISOString(),events=App.S.log.slice(0,4).map(e=>({id:e.id,created_at:at,staff_id:e.by,entity:e.entity,entity_id:e.entityId,action:e.action}));
      App.sb.from=name=>name!=='audit_log'?from.call(App.sb,name):{
        select(){return this},order(){return this},limit(){return this},range(){return this},eq(){return this},gte(){return this},
        in(){this.filtered=true;return this},then(resolve){resolve(this.filtered&&window.failEdits?{error:{message:'unavailable'}}:{data:this.filtered?events:Array.from({length:500},(_,i)=>({id:500+i,created_at:at,action:'Продажа'}))})}
      };
      await App.reload(['log']);
    }''')
    assert page.evaluate('App.control.snapshot().counts.staff')==1
    page.evaluate('''async()=>{window.failEdits=true;await App.reload(['log'])}''')
    page.wait_for_selector('#controlRows [role=status]:has-text("кассиры")')
    page.evaluate('''()=>{App.me.role='seller';App.schedule()}''')
    page.wait_for_selector('#controlRows',state='detached')
    assert not page.evaluate('App.control.snapshot()') and not page.locator('.control-summary').count()


def calculations(page):
    result=page.evaluate('''()=>{
      const S=App.S,staff={id:'seller',role:'seller',fullName:'Продавец',createdAt:'2026-01-01T16:00:00'};
      S.staff=[staff];S.payrules=[{staffId:staff.id,base:31000.25}];
      S.sales=[];S.returns=[];S.repairs=[];S.shifts=[];S.finops=[];
      const month=App.payCalc(staff,'2026-01').total;
      const all=App.payCalcRange(staff,[new Date(0),new Date(2026,1,1)]).total;
      const last=App.payCalc({...staff,active:false,blockedAt:'2026-01-02T15:00:00'},'2026-02').total;
      S.points=['a','b','c'].map(id=>({id,name:id}));
      const d=new Date(2026,2,8),e=new Date(2026,2,9);
      S.settings=[{finConfig:{accrual:false,psn:{patents:[{from:'2026-03-08',to:'2026-03-08',cost:240.01}]}}}];
      S.cashops=[{amount:100,at:d,type:'sale',method:'card',pointId:'a'}];
      S.sales=[{id:'x',total:50,tradeIn:{amount:70},items:[{qty:1,cost:80}],createdAt:d,pointId:'a'}];
      const {acq,pat,cogs,rev,net}=App.finPnl(d,e);
      const next=App.finPnl(e,new Date(2026,2,10)).pat;
      S.sales=[];S.cashops=[];S.finops=[{amount:100.01,kind:'out',date:'2026-03-08'}];
      const rows=S.points.map(p=>App.finPnl(d,e,p.id));
      const distributed=rows.reduce((s,r)=>s+App.kopeks(r.net),0);
      const total=App.kopeks(App.finPnl(d,e).net);
      S.sales=[{id:'original',createdAt:'2026-02-05',pointId:'b',total:30},{id:'new',createdAt:d,pointId:'a',total:100}];
      S.returns=[{saleId:'original',amount:30,createdAt:d}];
      const shares=S.points.map(p=>App.finPnl(d,e,p.id).share);
      return {month,all,last,acq,pat,next,cogs,rev,net,distributed,total,shares};
    }''')
    assert result==dict(month=31000.25,all=31000.25,last=0,acq=1.8,pat=240.01,next=0,cogs=80,
                        rev=120,net=-201.81,distributed=-34002,total=-34002,shares=[1,0,0]),result


def sales(page):
    data=page.evaluate('''()=>{
      const S=App.S,createdAt=new Date();
      S.sales=[{id:'receipt',createdAt,by:'seller',total:70.25,tradeIn:{amount:20},discount:9.75,
        payments:[{method:'cash',amount:70.25}],items:[{line:1,name:'Товар',qty:2,cost:25,price:50,kind:'goods'}]}];
      S.returns=[{createdAt,saleId:'receipt',by:'other',amount:45.12,method:'cash',items:[{line:1,qty:1,price:50,cost:25,name:'Товар'}]}];
      const root=document.createElement('div');root.innerHTML=App.VIEWS.reports.render();
      const sections=Object.fromEntries([...root.querySelectorAll('section')].map(s=>[s.querySelector('h2')?.textContent,s]));
      const values=key=>[...sections[key].querySelectorAll('.hb')].map(el=>[el.querySelector('.hb-l').textContent,el.querySelector('b').textContent]);
      return [values('Продавцы'),values('Продажи по категориям'),[...sections['Топ товаров'].querySelectorAll('td')].map(el=>el.textContent)];
    }''')
    assert data==[[['Продавец','45,13\xa0₽']],[['Товары вне каталога','45,13\xa0₽']],
                  ['Товар','1','45,13\xa0₽','20,13\xa0₽']],data


def payment(page,role):
    page.evaluate('''()=>{
      const S=App.S;S.sales=[];S.returns=[];S.finops=[];
      S.staff=['one','two'].map(id=>({id,role:'seller',fullName:id}));
      S.payrules=S.staff.map(s=>({staffId:s.id,base:100.35}));
      App.ACT.finTab('pay');
      window.previous=document.querySelector('#payM').options[1].value;
      window.current=document.querySelector('#payM').options[0].value;
      S.finops=[{kind:'out',payee:'one',date:previous+'-10',amount:0.10},
                {kind:'out',payee:'two',date:previous+'-10',amount:125.35}];
      App.ui.payM=previous;App.render();
      App.api.rpc=async(name,{p})=>{
        if(name!=='fin_op_create_payee')throw Error(name);
        window.sent=p;S.finops.push({kind:p.kind,payee:p.payee_staff,amount:p.amount,date:p.op_date,payrollMonth:p.payroll_month});
      };
      App.reload=async()=>true;
    }''')
    assert '100,25' in page.locator('.fin .tile').last.inner_text()
    page.click('[data-act=payOpen][data-id=one]')
    if role=='owner':
        page.fill('#prBase','-25')
        page.click('[data-act=payRuleSave]')
        assert page.is_visible('#prBase_err')
        page.fill('#prBase','100.35')
    else:
        assert not page.locator('[data-act=payRuleSave]').count()
    page.click('[data-act=payOut]')
    assert page.input_value('#foAmt')=='100.25'
    assert page.input_value('#foDate')[:7]==page.evaluate('current')
    assert not page.locator('#modal [data-act=finOp]').count()
    page.click('[data-act=finOpSave]')
    page.wait_for_selector('#scrim',state='hidden')
    assert page.evaluate('sent.payroll_month===previous && sent.expected_paid===0.1 && sent.payee_staff==="one"')
    assert page.evaluate('App.payCalc(App.S.staff[0],previous).left===0 && App.payCalc(App.S.staff[0],current).paid===0')
    page.evaluate('''()=>{App.S.cashops=[];App.ui.repFinPeriod='month';App.ACT.finTab('report')}''')
    assert '100,25' in page.locator('.fin .pl').last.inner_text()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')


def reconciliation(page):
    result=page.evaluate('''()=>{
      const S=App.S,at=new Date(),date=at.toLocaleDateString('sv'),old='2020-01-01',pointId='a';
      S.settings=[{finConfig:{accrual:false}}];S.sales=[];S.returns=[];S.repairs=[];
      S.points=[{id:'a',name:'Центр'},{id:'b',name:'Юг'}];
      S.finaccounts=S.points.map(p=>({id:p.id,pointId:p.id,name:p.name,kind:'drawer',active:true}));
      S.shifts=[{id:'one',num:'С-1',status:'closed',pointId,openedAt:old,closedAt:at,closedBy:'one',openCash:100,expectedCash:180.01,countedCash:175,diff:-5.01},
        {id:'two',num:'С-2',status:'closed',pointId:'b',openedAt:at,closedAt:at,openCash:100,expectedCash:100,countedCash:105.01,diff:5.01},
        {id:'live',num:'С-3',status:'open',pointId,openedAt:old,openCash:175}];
      S.finops=[{id:'x',num:'Ф-1',accountId:'a',date,amount:20,kind:'out',cashOpIds:['4'],pointId},
        {id:'y',num:'Ф-2',accountId:'a',toAccountId:'b',date,amount:10,kind:'transfer',cashOpIds:[5,6]},
        {id:'z',num:'Ф-3',accountId:'a',date:old,amount:5,kind:'out',cancelledAt:at,cashOpIds:[7]},
        {id:'g',num:'Ф-4',accountId:'a',date:old,amount:10,kind:'out',cashOpIds:[9]}];
      S.cashops=[['sale',100.01],['cashin',30],['refund',-10],['cashout',-20],['cashout',-10],['cashin',10,'two'],
        ['cashout',-5],['cashin',5,'one','cash','Ф-3'],['cashout',-10,'two'],['cashout',-50,'one','card'],
        ['sale',240,'one','debt'],['sale',25,'one','prepaid'],['prepay',25,'two','sbp'],['sale',-10,'one','cash','Ч-0',old]]
        .map(([type,amount,shiftId='one',method='cash',ref='Ч-1',when=at],i)=>({id:i+1,at:when,pointId:shiftId==='two'?'b':pointId,method,shiftId,type,amount,ref}));
      const range=App.periodRange('today'),check=App.shiftCheck(...range),flow=App.finFlow(...range);
      App.ACT.finTab('sum');
      return [check.errors,check.shortage,check.surplus,check.opened,flow.received,flow.paid,flow.net,App.finFlow(...range,'a').net];
    }''')
    assert result==[2,501,501,1,15501,8000,7501,5001],result
    page.click('.fin-alert')
    assert page.locator('.fc-row').count()==2 and '5,01' in page.inner_text('.fc-totals')
    assert 'Сверить журнал' not in page.inner_text('.fin-check')
    page.select_option('#repFinPoint','a')
    assert page.locator('.fc-row').count()==1 and 'Недостача' in page.inner_text('.fc-row')
    page.click('.fc-row')
    assert '180,01' in page.inner_text('.srep') and 'Ч-0' in page.inner_text('#fcOps')
    assert not page.is_visible('#fcNext')
    assert page.locator('#modal [data-act=cashierHistory][data-id=one]').count()==1
    page.evaluate('''()=>{App.api.rpc=async(name,args)=>{if(name!=='cashier_history'||args.p_shift!=='one')throw Error(name);return []}}''')
    page.click('#modal [data-act=cashierHistory]')
    page.wait_for_selector('#chStatus:has-text("Действий не найдено")')
    page.click('#modal [data-act=openShift]')
    assert 'Z-отчёт' in page.inner_text('#modalTitle')
    page.keyboard.press('Escape')
    page.click('[data-act=finIssues]')
    assert page.locator('.fc-row').count()==2
    page.click('.fc-row[data-id=live]')
    page.click('#modal [data-act=openShift]')
    assert 'X-отчёт' in page.inner_text('#modalTitle')
    page.keyboard.press('Escape')
    page.select_option('#repFinPeriod','custom')
    page.fill('#finFrom','2026-03-09')
    page.fill('#finTo','2026-03-08')
    assert page.is_visible('.fin [role=alert]') and not page.locator('.fc-row').count()
    page.select_option('#repFinPeriod','today')
    page.evaluate('''()=>{App.S.cashops[0].amount=102;App.S.sales=[{id:'missing',pointId:'a',total:100,createdAt:new Date(),items:[{qty:1,cost:0,costKnown:false}]}];App.render()}''')
    assert 'Сверить журнал' in page.inner_text('.fin-check') and 'Прибыль не рассчитана' in page.inner_text('.fin')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    page.evaluate('''()=>{const ok=App.dataReady;App.dataReady=k=>k!=='cashops'&&ok(k);App.render()}''')
    assert page.is_visible('.fin [role=alert]') and not page.locator('.fc-row,.fin .pl').count()
    page.evaluate('''()=>{App.me.role='seller';App.ACT.finShift('one')}''')
    assert not page.is_visible('#fcOps') and not page.evaluate('App.VIEWS.finance.render()')


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in (360,390):manager_navigation(browser,width)
        for width,role,zone in [(320,'owner','Europe/Moscow'),(1440,'manager','America/New_York')]:
            errors=[]
            page=setup(browser,width,role,errors,'/?ws=crm#analytics')
            page.context.new_cdp_session(page).send('Emulation.setTimezoneOverride',{'timezoneId':zone})
            analytics(page)
            assert not errors,errors
            page.close()
            page=setup(browser,width,role,errors)
            page.context.new_cdp_session(page).send('Emulation.setTimezoneOverride',{'timezoneId':zone})
            control(page)
            assert not errors,errors
            page.close()
            page=setup(browser,width,role,errors,'/?ws=crm&openShift#finance')
            page.wait_for_selector('[data-act=finTab]')
            page.context.new_cdp_session(page).send('Emulation.setTimezoneOverride',{'timezoneId':zone})
            calculations(page)
            sales(page)
            payment(page,role)
            reconciliation(page)
            assert not errors,errors
            print(width,role,zone,'payroll, allocation, trade-in, discounts, returns, cash flow and reconciliation OK')
            page.close()
        browser.close()

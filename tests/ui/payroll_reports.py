"""Synthetic payroll, report and cash-flow regressions. External requests blocked."""
from crm_workflows import os, setup, sync_playwright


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
        for width,role,zone in [(320,'owner','Europe/Moscow'),(1440,'manager','America/New_York')]:
            errors=[]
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

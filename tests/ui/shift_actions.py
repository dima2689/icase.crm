"""Click through real entry points; only the cash ledger and refresh are simulated."""
from pathlib import Path
from crm_workflows import os, setup, sync_playwright
from mobile_readability import visible_field


def check(browser, width, height, role, ws, route, errors):
    p=setup(browser,width,role,errors,f'/?ws={ws}#{route}')
    p.set_viewport_size({'width':width,'height':height})
    p.wait_for_selector('#view')
    p.evaluate('''()=>{
      const S=App.S;
      S.points[0].name='Дзержинск';
      window.writes=[];
      App.api.rpc=async (name,op)=>{
        if(name!=='pos_shift_operation')throw Error(name);
        writes.push(op);
        return '42';
      };
      App.reload=async()=>{
        const op=writes.at(-1);
        if(op.p_kind==='open')S.shifts=[{id:'new',num:'42',status:'open',pointId:op.p_point,
          openCash:op.p_amount,openedAt:new Date().toISOString(),openedBy:App.me.id}];
        if(['in','out'].includes(op.p_kind))S.cashops.push({id:writes.length,shiftId:'new',method:'cash',
          type:'cash'+op.p_kind,amount:op.p_amount*(op.p_kind==='in'?1:-1)});
        App.render();return true;
      };
      App.render();
    }''')
    def shot(name):
        if width==390 and os.getenv('SHIFT_OUTPUT'):
            p.screenshot(path=Path(os.environ['SHIFT_OUTPUT'])/(name+'.png'),animations='disabled')
    def click(sel):
        if width<500:p.tap(sel)
        else:p.click(sel)
    def open_menu():
        if p.locator('.till.mp').count():
            click('#pos-panel-catalog [data-act=menu]')
        else:click('.top .menu-btn')
    def rail():
        open_menu()
        p.wait_for_selector('#rail.open')
        assert p.locator('#who .shift').bounding_box()['height']>=44
        shot('menu' if not p.evaluate('App.openShift()') else 'open')
        click('#who .shift small')
        p.wait_for_selector('#railDim',state='hidden')
        assert p.evaluate('[App.ws,App.ui.view]')==['pos','pos']
    if ws!='pos':
        assert not p.locator('[data-act=tShift], [data-act=closeShift], #who .shift').count()
        if ws=='crm':click('.dash-hero a[href="#pos"]')
        else:
            if width < 761:open_menu()
            else:p.mouse.move(4,80)
            click('#who [data-act=wsGo][data-id=pos]')
        p.wait_for_selector('.till')
    if ws=='pos':
        click('#plist [data-id=product]')
        p.wait_for_function('App.pos.cart.length===1')
        for selector in ['#pos-panel-catalog [data-act=tShift]','#rail [data-act=tShift]']:
            if selector.startswith('#rail'):click('[data-act=menu]:visible')
            click(selector)
            p.wait_for_selector('#shCash')
            click('.shift-acts [data-act=close]')
        if width<961:click('#pos-step-cart')
        click('#tPay')
        p.wait_for_selector('#shCash')
        click('.shift-acts [data-act=close]')
        if width<961:click('#pos-panel-cart [data-act=posStep]')
    rail()
    p.wait_for_selector('#shCash')
    visible_field(p,'#shCash')
    p.keyboard.type('12 345,67')
    assert p.input_value('#shCash')=='12 345,67',p.input_value('#shCash')
    shot('amount')
    for value in ('','1,005','-5','2e3','12,3,4','12 34'):
        p.fill('#shCash',value)
        click('[data-act=openShiftOk]')
        assert p.is_visible('#shCash_err') and not p.evaluate('writes.length'),value
    p.fill('#shCash','12\u202f345,67')
    click('[data-act=openShiftOk]')
    p.wait_for_selector('#who .shift.on',state='attached')
    assert p.evaluate('writes.length===1 && writes[0].p_amount===12345.67 && writes[0].p_point===App.point().id')
    rail()
    p.wait_for_selector('#modal [data-act=xReport]')
    shot('totals')
    assert p.is_visible('#modal [data-act=cashMove][data-id=out]')==(role=='owner')
    click('#modal [data-act=cashMove][data-id=in]')
    p.fill('#cmSum','4.33')
    click('[data-act=cmNoteQ][data-id="Размен"]')
    click('[data-act=cashMoveOk]')
    p.wait_for_selector('#scrim',state='hidden')
    rail()
    click('#modal [data-act=xReport]')
    p.wait_for_selector('#modal .srep')
    assert p.is_visible('#modal [data-act=cashierHistory]')==(role=='owner')
    if role=='owner' and ws=='crm':
        p.evaluate('''()=>{
          const rpc=App.api.rpc;
          window.historyReads=[];
          App.S.staff.push({id:'anna',fullName:'Анна Лебедева'});
          App.api.rpc=async(name,args)=>{
            if(name!=='cashier_history')return rpc(name,args);
            historyReads.push(args);
            const event={at_time:'2026-12-17T12:41:00.123456Z',employee:'Анна Лебедева',
              event_name:'Касса: изменена цена',location_ref:'Дзержинск · 42',description:'Кабель USB-C · 1 490 ₽ → 1 250 ₽'};
            if(args.p_query==='позже')return new Promise(r=>window.finishRead=()=>r([event]));
            if(args.p_query)return [];
            if(args.p_before_id){
              if(historyReads.length===2)throw Error('offline');
              return [{...event,description:'<img id=unsafe> '+ 'X'.repeat(120)}];
            }
            return Array.from({length:51},(_,i)=>({...event,event_id:String(9007199254741092n-BigInt(i))}));
          };
        }''')
        click('#modal [data-act=cashierHistory]')
        p.wait_for_selector('#chList li')
        assert p.evaluate("historyReads[0].p_shift==='new' && !historyReads[0].p_from")
        assert p.locator('#chList li').count()==50
        click('#chMore')
        assert 'Повторить' in p.inner_text('#chMore')
        click('#chMore')
        assert p.locator('#chList li').count()==51 and not p.locator('#unsafe').count()
        assert p.evaluate("historyReads.slice(1).every(r=>r.p_before_id==='9007199254741043' && r.p_before_at.endsWith('.123456Z'))")
        assert p.evaluate("[...document.querySelectorAll('#modal,.cash-history,#chList')].every(e=>e.scrollWidth<=e.clientWidth+1)")
        p.select_option('#chStaff','anna')
        p.select_option('#chAction','Касса: изменена цена')
        p.fill('#chQuery','позже')
        click('#cashFilters button')
        p.fill('#chQuery','нет')
        click('#cashFilters button')
        p.evaluate('finishRead()')
        assert 'не найдено' in p.inner_text('#chStatus') and not p.locator('#chList li').count()
        assert p.evaluate("historyReads.at(-1).p_staff==='anna' && !historyReads.at(-1).p_before_id && historyReads.at(-1).p_action==='Касса: изменена цена'")
        for action in ['чек отложен','возвращён в кассу отложенный чек','удалён отложенный чек']:
            p.select_option('#chAction','Касса: '+action)
            click('#cashFilters button')
            assert p.evaluate('historyReads.at(-1).p_action')=='Касса: '+action
        click('#modal [data-act=openShift]')
        p.wait_for_selector('#modal .srep')
    click('#modal .acts [data-act=close]')
    rail()
    click('#modal [data-act=closeShift]')
    p.fill('#csCash','12350,01')
    assert 'излишек' in p.inner_text('#csDiff')
    p.fill('#csCash','12 350,00')
    assert 'сходится' in p.inner_text('#csDiff'),p.inner_text('#modal')
    click('[data-act=closeShiftOk]')
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('writes.map(x=>[x.p_kind,x.p_amount])')==[['open',12345.67],['in',4.33],['close',12350]]
    assert p.evaluate('!App.openShift()')
    # A successful close precedes the server snapshot. Never print a synthetic zero.
    p.evaluate("App.ACT.openShift('new')")
    assert not p.locator('#modal .srep').count()
    assert 'Обновите данные' in p.inner_text('#modal')
    click('#modal [data-act=close]')
    p.evaluate('''()=>{App.S.shifts=[{id:'new',num:'42',status:'closed',pointId:App.point().id,openCash:12345.67,closedAt:new Date().toISOString(),
      countedCash:12350,expectedCash:12350,diff:0,hasCount:true}];App.ACT.openShift('new')}''')
    assert 'Z-отчёт' in p.inner_text('#modal') and '12350' in ''.join(p.inner_text('#modal').split())
    assert p.evaluate('writes.length')==3
    click('#modal .acts [data-act=close]')
    if role=='owner' and ws=='crm':
        p.evaluate("location.hash='settings'")
        p.wait_for_selector('.settings-grid')
        if p.locator('#settingsSection').is_visible():
            p.select_option('#settingsSection','log')
        else:
            click('[data-act=settingsTab][data-id=log]')
        click('#view [data-act=cashierHistory]')
        p.fill('#chFrom','2026-12-18')
        p.fill('#chTo','2026-12-17')
        click('#cashFilters button')
        assert 'Проверьте даты' in p.inner_text('#chStatus')
        p.fill('#chFrom','2026-12-17')
        click('#cashFilters button')
        assert p.evaluate('''()=>{const r=historyReads.at(-1);return !r.p_shift &&
          r.p_from===new Date(2026,11,17).toISOString()&&r.p_until===new Date(2026,11,18).toISOString()}''')
    if ws=='pos':assert p.evaluate('App.pos.cart.length===1')
    p.close()
    print(width,height,role,ws,'shift actions OK',flush=True)


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for w,h in [(390,844),(320,568),(810,390),(1440,900)]:
            for role,ws,route in [('owner','crm','dashboard'),('seller','pos','pos'),('owner','service','repairs')]:
                check(b,w,h,role,ws,route,errors)
        b.close()
    assert not errors,errors

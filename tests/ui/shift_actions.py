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
    def rail():
        click('.top .menu-btn')
        p.wait_for_selector('#rail.open')
        assert p.locator('#who .shift').bounding_box()['height']>=44
        shot('menu' if not p.evaluate('App.openShift()') else 'open')
        click('#who .shift small')
        p.wait_for_selector('#railDim',state='hidden')
        assert p.evaluate('[App.ws,App.ui.view]')==[ws,route]
    if ws=='crm':
        click('.dash-hero [data-act=tShift]')
        p.wait_for_selector('#shCash')
        click('.shift-acts [data-act=close]')
    if ws=='pos':
        click('.t-product[data-id=product]')
        p.wait_for_function('App.pos.cart.length===1')
        for selector in ['.t-shift','#pos-rail-actions [data-act=tShift]','.t-menu [data-act=tShift]']:
            if selector.startswith('#'):click('.menu-btn')
            if selector.startswith('.t-menu'):click('[data-act=tMenu]')
            click(selector)
            p.wait_for_selector('#shCash')
            click('.shift-acts [data-act=close]')
        if width<961:click('#pos-step-cart')
        click('#tPay')
        p.wait_for_selector('#shCash')
        click('.shift-acts [data-act=close]')
        if width<961:click('#tBack')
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
